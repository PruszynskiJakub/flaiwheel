#!/usr/bin/env bun
/* How an issue picks its policy: the matcher, the load-time ambiguity check, and the
   start rule (one open subject per issue, each policy once per issue). See ../policy-selection.md.
   Run: bun docs/wiki/explorations/sim/match.mjs */

// A matcher is a set of constraints, all of which must hold (AND):
//   labels: [..]      the issue has every one of these labels
//   assignee: owner   the issue is assigned to the repo's owner
//   unlabelled: true  the issue has no labels at all
// Represented as a set of atoms: 'label:x', 'assignee:owner', 'unlabelled'.
const atoms = m => new Set([...(m.labels || []).map(l => 'label:' + l), ...(m.assignee ? ['assignee:' + m.assignee] : []), ...(m.unlabelled ? ['unlabelled'] : [])]);
const sat = (A, issue) => [...A].every(a =>
  a === 'unlabelled' ? issue.labels.length === 0 :
  a.startsWith('label:') ? issue.labels.includes(a.slice(6)) :
  a === 'assignee:owner' ? issue.assignee === OWNER : false);
const OWNER = 'you';
// A implies B (A is at least as specific) iff A's atoms include B's. Atoms are independent, except that
// 'unlabelled' contradicts every 'label:*', so such a set matches nothing.
const satisfiable = A => !(A.has('unlabelled') && [...A].some(a => a.startsWith('label:')));
const implies = (A, B) => [...B].every(b => A.has(b));
const eq = (A, B) => implies(A, B) && implies(B, A);
const show = A => '{' + [...A].sort().join(', ') + '}';

function loadCheck(policies) {
  const P = policies.filter(p => p.starts?.issue).map(p => ({ name: p.policy, A: atoms(p.starts.issue) }));
  const errors = [];
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const a = P[i], b = P[j];
    if (eq(a.A, b.A)) { errors.push(`${a.name} and ${b.name} match exactly the same issues`); continue; }
    if (implies(a.A, b.A) || implies(b.A, a.A)) continue;                 // one refines the other: fine
    const meet = new Set([...a.A, ...b.A]);
    if (!satisfiable(meet)) continue;                                       // no issue can match both
    if (P.some(c => eq(c.A, meet))) continue;                               // a policy decides the overlap
    errors.push(`${a.name} and ${b.name} both match an issue with ${show(meet)} and neither is more specific: write a policy for ${show(meet)}, or narrow one of them`);
  }
  return errors;
}

function pick(policies, issue) {
  const P = policies.filter(p => p.starts?.issue).map(p => ({ name: p.policy, A: atoms(p.starts.issue) }));
  const M = P.filter(p => sat(p.A, issue));
  if (!M.length) return { winner: null, why: 'matches no policy' };
  const min = M.filter(p => M.every(q => implies(p.A, q.A)));             // implies every other match
  if (min.length !== 1) return { winner: null, why: `ambiguous: ${M.map(p => p.name).join(', ')}` };
  return { winner: min[0].name, why: `matches ${M.map(p => p.name).join(', ')}; ${min[0].name} implies the others` };
}

// One open subject per issue; each policy at most once per issue unless the owner restarts it.
function start(issue, subjects, policies) {
  if (issue.state !== 'open') return { start: null, why: 'issue is closed' };
  const mine = subjects.filter(s => s.issue === issue.n);
  if (mine.some(s => !s.closed)) return { start: null, why: `${mine.find(s => !s.closed).id} is open` };
  const { winner, why } = pick(policies, issue);
  if (!winner) return { start: null, why };
  const runs = mine.filter(s => s.policy === winner);
  const restarts = issue.restarts?.[winner] || 0;
  if (runs.length > restarts) return { start: null, why: `${winner} already ran for #${issue.n} (${runs.at(-1).id} ${runs.at(-1).closed}); flaiwheel restart to run it again` };
  return { start: `${winner}-${issue.n}${runs.length ? '.' + (runs.length + 1) : ''}`, why };
}

// ---------------------------------------------------------------- cases
const BUILTINS = [
  { policy: 'story', starts: { issue: { labels: ['flaiwheel'], assignee: 'owner' } } },
  { policy: 'hotfix', starts: { issue: { labels: ['flaiwheel', 'hotfix'], assignee: 'owner' } } },
  { policy: 'triage', starts: { issue: { unlabelled: true } } },
];
const EPIC = { policy: 'epic', starts: { issue: { labels: ['flaiwheel', 'epic'], assignee: 'owner' } } };
const DOCS = { policy: 'docs', starts: { issue: { labels: ['flaiwheel', 'docs'] } } };
const BOTH = { policy: 'epic-hotfix', starts: { issue: { labels: ['flaiwheel', 'epic', 'hotfix'], assignee: 'owner' } } };

let fails = 0;
const expect = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`); };

console.log('load check');
expect('built-ins load', loadCheck(BUILTINS), []);
expect('built-ins + epic: epic and hotfix overlap', loadCheck([...BUILTINS, EPIC]).length, 1);
console.log('    ' + loadCheck([...BUILTINS, EPIC])[0]);
expect('built-ins + epic + epic-hotfix: the overlap has a policy', loadCheck([...BUILTINS, EPIC, BOTH]), []);
expect('a repo docs policy without assignee overlaps story', loadCheck([...BUILTINS, DOCS]).length, 2);
console.log('    ' + loadCheck([...BUILTINS, DOCS]).join('\n    '));
expect('same matcher twice', loadCheck([...BUILTINS, { policy: 'mine', starts: { issue: { assignee: 'owner', labels: ['flaiwheel'] } } }]), ['story and mine match exactly the same issues']);
expect('count-based rule would call story and docs a tie; implication finds it', pick([...BUILTINS, DOCS, { policy: 'docs-mine', starts: { issue: { labels: ['flaiwheel', 'docs'], assignee: 'owner' } } }], { labels: ['flaiwheel', 'docs'], assignee: 'you' }).winner, 'docs-mine');

console.log('\npick');
const I = (labels, assignee = 'you', extra = {}) => ({ n: 7, state: 'open', labels, assignee, ...extra });
expect('flaiwheel, assigned → story', pick(BUILTINS, I(['flaiwheel'])).winner, 'story');
expect('flaiwheel, hotfix, bug, assigned → hotfix', pick(BUILTINS, I(['flaiwheel', 'hotfix', 'bug'])).winner, 'hotfix');
expect('flaiwheel, assigned to someone else → none', pick(BUILTINS, I(['flaiwheel'], 'someone')).winner, null);
expect('no labels → triage', pick(BUILTINS, I([], null)).winner, 'triage');
expect('bug only → none', pick(BUILTINS, I(['bug'])).winner, null);
expect('every issue picks a unique winner once the load check passes',
  [[], ['flaiwheel'], ['flaiwheel', 'epic'], ['flaiwheel', 'hotfix'], ['flaiwheel', 'epic', 'hotfix'], ['epic', 'hotfix']]
    .flatMap(l => [I(l), I(l, 'x')]).every(i => !pick([...BUILTINS, EPIC, BOTH], i).why.startsWith('ambiguous')), true);

console.log('\nstart');
const story = { policy: 'story' };
expect('first match starts story-7', start(I(['flaiwheel']), [], BUILTINS).start, 'story-7');
expect('triage closed, owner then labels flaiwheel → story-7 starts (the triage → story handoff)',
  start(I(['flaiwheel', 'triage:accept']), [{ id: 'triage-7', issue: 7, policy: 'triage', closed: 'labelled' }], BUILTINS).start, 'story-7');
expect('story merged, issue still open and labelled → nothing (no loop)',
  start(I(['flaiwheel']), [{ id: 'story-7', issue: 7, policy: 'story', closed: 'merged' }], BUILTINS).start, null);
expect('story abandoned, owner restarts → story-7.2',
  start(I(['flaiwheel'], 'you', { restarts: { story: 1 } }), [{ id: 'story-7', issue: 7, policy: 'story', closed: 'abandoned' }], BUILTINS).start, 'story-7.2');
expect('hotfix label added while story-7 is open → nothing starts',
  start(I(['flaiwheel', 'hotfix']), [{ id: 'story-7', issue: 7, policy: 'story', closed: null }], BUILTINS).why, 'story-7 is open');
expect('closed issue → nothing', start(I(['flaiwheel'], 'you', { state: 'closed' }), [], BUILTINS).start, null);

console.log(fails ? `\n${fails} FAILED` : '\nall cases hold');
process.exit(fails ? 1 : 0);
