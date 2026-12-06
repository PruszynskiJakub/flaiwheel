#!/usr/bin/env bun
/* Capabilities taken apart: the paper model, written before the experiment (../capabilities-decomposed.md §6).

   1. Derives each of today's four capabilities from a goal's product contract (`makes:`) plus the grants a
      policy adds, compiles the grants to the claude harness's tool policy, and compares the result with the
      real modules in src/vocab/capabilities (SPEC §10.3's table). A mismatch fails the run.
   2. Runs candidate configurations through the invariants (I1-I10 in the doc): which load, which are refused, why.

   Pure: no IO besides importing the real modules. Nothing here is built into src/.

   Run: bun docs/wiki/explorations/sim/grants.mjs           (everything)
        bun docs/wiki/explorations/sim/grants.mjs slicer    (the candidates whose name contains "slicer") */

import { CAPABILITY_MODULES } from '../../../../src/vocab/capabilities/index.ts';
import { CAPABILITY_ONLY } from '../../../../src/schema/entries.ts';

// ---------------------------------------------------------------- product kinds (closed vocabulary, params open)
// What a goal's agent must leave behind, and how its evidence is decided. The rule stays code (the kernel must
// stay pure, SPEC §7); a policy picks a kind and fills its params. A new kind is a vocabulary entry.
const PRODUCTS = {
  code: {
    product: 'code', ids: ['diff', 'tree'], params: [],
    needs: { write: 'worktree' },
    commands: [],
    evidence: 'ok iff the branch has a diff against the base',
  },
  files: {
    product: 'text', ids: ['text'], params: ['files', 'check'],
    defaults: { files: ['spec.md'] },
    needs: { write: 'subject' },
    commands: [],
    evidence: 'ok iff every file is written (and its check passes); the id is one sha256 over the files',
  },
  findings: {
    product: 'decision', ids: ['evidence'], params: ['blocking'],
    needs: { read: 'repo@head' },
    vouchesFor: 'code', // it is a decision about code: I5 and I6 apply
    commands: ['finding', 'resolve'],
    kinds: ['finding.raised', 'finding.resolved'],
    evidence: 'ok iff no blocking finding is open at the diff it read',
  },
  choice: {
    product: 'decision', ids: ['outcome'], params: ['of'],
    defaults: { of: ['accept', 'needs-info', 'duplicate', 'wont-fix'] },
    needs: {},
    commands: ['outcome'],
    kinds: ['outcome.recorded'],
    evidence: 'ok iff one value of `of` is recorded',
  },
};

// ---------------------------------------------------------------- grants (harness-neutral)
// write:  none | subject (the subject folder) | worktree (the subject's branch), optionally path-limited
// read:   repo@base | repo@head | subject   (inputs and the skills plugin: every run, not a grant)
// exec:   inspect (read-only commands) | checks (+ the repo's check commands) | any
// config: isolated (no repo CLAUDE.md, settings, hooks, skills) | repo
// There is no word for an outward effect: I1 is a missing word, not a rule.
const GRANT_WORDS = new Set(['write', 'paths', 'read', 'exec', 'config', 'credentials']);
const WRITE = ['none', 'subject', 'worktree'];
const EXEC = ['inspect', 'checks', 'any'];

/** The least grants a product needs, then what the goal adds. */
function deriveGrants(makes, may = {}) {
  const p = PRODUCTS[makes.kind];
  const g = { write: 'none', read: [], exec: 'inspect', config: 'isolated', credentials: false, paths: undefined };
  if (p.needs.write) g.write = p.needs.write;
  if (p.needs.read) g.read.push(p.needs.read);
  // code needs a commit and the repo's own setup: today's builder (SPEC §10.3) runs in bypass with the repo's config
  if (makes.kind === 'code') Object.assign(g, { exec: 'any', config: 'repo', read: ['subject'] });
  if (makes.kind === 'files') g.read.push('repo@base');
  if (makes.kind === 'findings') Object.assign(g, { exec: 'checks', read: ['repo@head', 'subject'] });
  for (const [k, v] of Object.entries(may)) {
    // a goal's repo view replaces the product's default one (an analyst reads the head, not the base)
    if (k === 'read') g.read = [...new Set([...(v.some((r) => r.startsWith('repo@')) ? g.read.filter((r) => !r.startsWith('repo@')) : g.read), ...v])];
    else g[k] = v;
  }
  // credentials follow from exec any in the run's own worktree unless a policy says otherwise (today: launch.ts runEnv)
  if (may.credentials === undefined) g.credentials = g.exec === 'any' && g.write === 'worktree';
  return g;
}

/** Where the run happens: derived from the grants and the product, never staffed (I6). */
function workspaceOf(makes, g) {
  if (g.write === 'worktree') return { cwd: 'worktree', at: 'branch head', readOnly: false };
  if (g.write === 'none' && g.read.includes('repo@head')) return { cwd: 'snapshot', at: 'code head', readOnly: true };
  return { cwd: 'subject', at: null, readOnly: g.write === 'none', snapshotAt: g.read.includes('repo@base') ? 'base' : g.read.includes('repo@head') ? 'head' : null };
}

// ---------------------------------------------------------------- the claude harness: grants -> tool policy
const FW = 'Bash(flaiwheel:*)';
const quirks = [];

function compileClaude(g, ws) {
  const writes = g.write !== 'none';
  const bypass = g.exec === 'any';
  const tools = bypass && g.config === 'repo' ? undefined : ['Read', 'Glob', 'Grep', ...(writes ? ['Edit', 'Write'] : []), 'Bash', 'Skill'];
  // a path-limited write is an allow rule per path; a commit outside bypass needs git add and git commit allowed
  const edits = g.paths ? g.paths.flatMap((p) => [`Edit(//<worktree>/${p})`, `Write(//<worktree>/${p})`]) : ['Edit', 'Write'];
  const commit = g.write === 'worktree' ? ['Bash(git add:*)', 'Bash(git commit:*)'] : [];
  const allow = bypass ? [] : ['Read', 'Glob', 'Grep', ...(writes ? edits : []), ...commit, FW];
  const deny = !writes && !bypass ? ['Edit', 'Write', 'NotebookEdit'] : [];
  const reads = [];
  if (ws.snapshotAt) reads.push('snapshot');
  if (g.read.includes('subject') && ws.cwd !== 'subject') reads.push('subject');
  // the run folder (shim, pid) never goes to a run that can write: only inputs/ and plugin/ (SPEC §10.3)
  if (bypass) reads.push('plugin');
  else if (writes) reads.push('inputs', 'plugin');
  else if (ws.cwd === 'snapshot') reads.push('run');
  else reads.push('inputs', 'plugin');
  return { restricted: g.config === 'isolated', mode: bypass ? 'bypass' : 'default', ...(tools ? { tools } : {}), allow, deny, reads, checks: g.exec === 'checks' };
}
quirks.push(
  'bypass runs add only `plugin` (the builder): under --dangerously-skip-permissions an --add-dir grants nothing a tool call needs, so the list is vestigial there',
  'a read-only run reads `run` in a snapshot (judge) but `inputs` and `plugin` in the subject folder (decider): one grant, written two ways in SPEC §10.3',
);

/** Agent commands beyond the shared ones (SPEC §10.5, §11). */
function commandsOf(makes, g, ws) {
  const readsRepo = ws.cwd !== 'subject' || ws.snapshotAt !== null;
  return { check: readsRepo, own: PRODUCTS[makes.kind].commands };
}

// ---------------------------------------------------------------- harnesses: what each can compile (I8)
const HARNESSES = {
  claude: { compiles: () => null },
  scripted: { compiles: () => null }, // plays scripts; grants are the runner's alone
  pi: { compiles: (g) => (g.write === 'subject' || g.paths ? 'pi has no path-scoped write rule (hypothetical)' : null) },
};
const SANDBOX_GUARANTEES = { local: [], container: ['read-only-fs', 'no-network'] };

// ---------------------------------------------------------------- invariants
function refusals(goalName, goal, crewLine) {
  const out = [];
  const warn = [];
  const makes = goal.makes;
  const p = PRODUCTS[makes.kind];
  if (!p) return { out: [`unknown product kind ${makes.kind}`], warn };
  for (const k of Object.keys(makes)) if (k !== 'kind' && !p.params.includes(k)) out.push(`makes.${k}: ${makes.kind} takes ${p.params.join(', ') || 'no params'}`);
  for (const k of Object.keys(goal.may ?? {})) if (!GRANT_WORDS.has(k)) out.push(`I1 no grant word '${k}': outward effects are doors' (SPEC §8), never a run's`);
  if (out.length) return { out, warn };
  const g = deriveGrants(makes, goal.may);
  if (!WRITE.includes(g.write)) out.push(`write: ${g.write}`);
  if (!EXEC.includes(g.exec)) out.push(`exec: ${g.exec}`);
  const ws = workspaceOf(makes, g);

  // I2: a run that writes a file a check runs, runs anything (SPEC §10.3, probe X2)
  if (g.write !== 'none' && g.exec === 'checks') out.push('I2 write + checks: a check would run what the run wrote; take exec: any in its own worktree, or neither');
  // I3: bypass promises nothing about where it writes, so only a run that already owns a worktree gets it
  if (g.exec === 'any' && g.write !== 'worktree') out.push('I3 exec: any outside its own worktree: bypass can write anywhere the user can, so no read-only promise holds');
  // I4: credentials only where the run may already reach the remote's machine state
  if (g.credentials && !(g.exec === 'any' && g.write === 'worktree')) out.push('I4 credentials for a run without its own worktree in bypass');
  // I5: no producer vouches for a version it can change
  if (p.vouchesFor === 'code' && g.write === 'worktree') out.push('I5 a decision about code from a run that can change the code: it would vouch for its own edit');
  // I6: the workspace is at the version the evidence will be keyed on
  if (goal.workspace && goal.workspace !== ws.cwd) out.push(`I6 workspace is derived (${ws.cwd} at ${ws.at ?? 'none'}), not configured: evidence is keyed on the version the run read`);
  // I7: the product's minimum grants hold after the goal's additions
  if (p.needs.write && g.write !== p.needs.write) out.push(`I7 ${makes.kind} needs write: ${p.needs.write}, the goal gives ${g.write}`);
  if (p.needs.read && !g.read.includes(p.needs.read)) out.push(`I7 ${makes.kind} needs read: ${p.needs.read}`);
  // I8: the executor's harness compiles every grant, its sandbox gives at least the workspace's guarantees
  const h = HARNESSES[crewLine.harness];
  if (!h) out.push(`I8 unknown harness ${crewLine.harness}`);
  else { const why = h.compiles(g); if (why) out.push(`I8 ${crewLine.harness} can't staff ${goalName}: ${why}`); }
  if (crewLine.sandbox && !SANDBOX_GUARANTEES[crewLine.sandbox]) out.push(`I8 unknown sandbox ${crewLine.sandbox}`);

  // warnings: loosening past the product's least grants, shown by explain
  const least = deriveGrants(makes);
  const rank = { write: WRITE, exec: EXEC, config: ['isolated', 'repo'] };
  for (const k of ['write', 'exec', 'config']) {
    if (g[k] === least[k]) continue;
    const looser = rank[k].indexOf(g[k]) > rank[k].indexOf(least[k]);
    warn.push(`${k}: ${least[k]} -> ${g[k]} (${looser ? 'looser than' : 'tighter than'} what ${makes.kind} needs; explain shows it)`);
  }
  if (g.paths && g.exec === 'inspect' && g.write === 'worktree') warn.push('a commit runs the repo\'s git hooks: allow `git add`/`git commit` only where the hooks read no path the run may write');
  return { out, warn, g, ws };
}

function family(model) { const m = /(opus|sonnet|haiku)/.exec(model ?? ''); return m ? m[1] : model; }
function apartRefusals(apart, crewOf) {
  const out = [];
  for (const [a, b] of apart ?? []) {
    const fa = family(crewOf(a).model), fb = family(crewOf(b).model);
    if (fa && fa === fb) out.push(`I9 apart [${a}, ${b}]: both ${fa}; provenance would show the same family on the code and its review`);
  }
  return out;
}

// ---------------------------------------------------------------- part 1: today's four, derived
const PRESETS = {
  writer: { makes: { kind: 'files' } },
  builder: { makes: { kind: 'code' } },
  judge: { makes: { kind: 'findings' } },
  decider: { makes: { kind: 'choice' } },
};

const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
function compare(name) {
  const mod = CAPABILITY_MODULES[name];
  const { makes } = PRESETS[name];
  const g = deriveGrants(makes);
  const ws = workspaceOf(makes, g);
  const tp = compileClaude(g, ws);
  const cmds = commandsOf(makes, g, ws);
  const diffs = [];
  const want = mod.toolPolicy;
  for (const k of ['restricted', 'mode', 'checks']) if (tp[k] !== want[k]) diffs.push(`${k}: ${tp[k]} vs ${want[k]}`);
  for (const k of ['tools', 'allow', 'deny', 'reads']) if (!sameSet(tp[k], want[k])) diffs.push(`${k}: [${tp[k] ?? 'default set'}] vs [${want[k] ?? 'default set'}]`);
  if (PRODUCTS[makes.kind].product !== mod.product) diffs.push(`product ${PRODUCTS[makes.kind].product} vs ${mod.product}`);
  if (!sameSet(PRODUCTS[makes.kind].ids, mod.productIds)) diffs.push(`ids ${PRODUCTS[makes.kind].ids} vs ${mod.productIds}`);
  const runner = { worktree: 'worktree', snapshot: 'snapshot', subject: 'subject-folder' }[ws.cwd];
  if (runner !== mod.runner) diffs.push(`runner ${runner} vs ${mod.runner}`);
  if (ws.readOnly !== mod.readOnly) diffs.push(`readOnly ${ws.readOnly} vs ${mod.readOnly}`);
  if ((ws.snapshotAt === 'base' ? 'base' : undefined) !== mod.readsRepoAt) diffs.push(`readsRepoAt ${ws.snapshotAt} vs ${mod.readsRepoAt}`);
  if (cmds.check !== mod.checkCommand) diffs.push(`check command ${cmds.check} vs ${mod.checkCommand}`);
  const kinds = Object.entries(CAPABILITY_ONLY).filter(([, c]) => c === name).map(([k]) => k);
  if (!sameSet(PRODUCTS[makes.kind].kinds ?? [], kinds)) diffs.push(`journal kinds [${PRODUCTS[makes.kind].kinds ?? ''}] vs [${kinds}]`);
  const creds = g.credentials;
  if (creds !== (mod.runner === 'worktree')) diffs.push(`credentials ${creds} vs ${mod.runner === 'worktree'}`);
  return { name, makes: makes.kind, g, ws, diffs };
}

// ---------------------------------------------------------------- part 2: candidates
const CREW = {
  default: { harness: 'claude', model: 'sonnet', sandbox: 'local' },
  'by-product': { code: { harness: 'claude', model: 'opus' } },
};
const crewOf = (goal, extra = {}) => extra[goal] ?? CREW['by-product'][goal] ?? CREW.default;

const CANDIDATES = [
  { name: 'slicer: spec.md and slices.json under one hash, checked at end ok (today END_CHECKS, Spec question F1)',
    goal: 'spec', def: { makes: { kind: 'files', files: ['spec.md', 'slices.json'], check: 'slices' } }, expect: 'load' },
  { name: 'triage with the repo\'s own outcomes (today hardcoded in decider.ts)',
    goal: 'triaged', def: { makes: { kind: 'choice', of: ['bug', 'feature', 'question'] } }, expect: 'load' },
  { name: 'security review on its own executor (today the crew line judge/security)',
    goal: 'review-security', def: { makes: { kind: 'findings' } }, crew: { 'review-security': { harness: 'claude', model: 'opus' } }, expect: 'load' },
  { name: 'analyst: reads the code at head, writes report.md (goal-policies.md proposed a fifth capability for this)',
    goal: 'impact', def: { makes: { kind: 'files', files: ['report.md'] }, may: { read: ['repo@head'] } }, expect: 'load' },
  { name: 'triage that reads the code at the base',
    goal: 'triaged', def: { makes: { kind: 'choice' }, may: { read: ['repo@base'] } }, expect: 'load' },
  { name: 'docs-only builder: commits under docs/** without bypass',
    goal: 'docs', def: { makes: { kind: 'code' }, may: { exec: 'inspect', config: 'isolated', paths: ['docs/**'], credentials: false } }, expect: 'load' },
  { name: 'reviewer that fixes nits itself',
    goal: 'review', def: { makes: { kind: 'findings' }, may: { write: 'worktree' } }, expect: 'refuse' },
  { name: 'writer that runs the tests',
    goal: 'spec', def: { makes: { kind: 'files' }, may: { exec: 'checks' } }, expect: 'refuse' },
  { name: 'builder without bypass but with the checks',
    goal: 'code', def: { makes: { kind: 'code' }, may: { exec: 'checks', credentials: false } }, expect: 'refuse' },
  { name: 'judge staffed in the builder\'s worktree',
    goal: 'review', def: { makes: { kind: 'findings' }, workspace: 'worktree' }, expect: 'refuse' },
  { name: 'judge in bypass',
    goal: 'review', def: { makes: { kind: 'findings' }, may: { exec: 'any' } }, expect: 'refuse' },
  { name: 'a run that pushes',
    goal: 'code', def: { makes: { kind: 'code' }, may: { push: true } }, expect: 'refuse' },
  { name: 'judge with credentials',
    goal: 'review', def: { makes: { kind: 'findings' }, may: { credentials: true } }, expect: 'refuse' },
  { name: 'spec staffed on a harness without path-scoped writes',
    goal: 'spec', def: { makes: { kind: 'files' } }, crew: { spec: { harness: 'pi', model: 'gpt-5' } }, expect: 'refuse' },
  { name: 'review and code on one model family',
    goal: 'review', def: { makes: { kind: 'findings' } }, crew: { review: { harness: 'claude', model: 'opus' } }, apart: [['code', 'review']], expect: 'refuse' },
  { name: 'decider given an unknown param',
    goal: 'triaged', def: { makes: { kind: 'choice', files: ['x.md'] } }, expect: 'refuse' },
];

// ---------------------------------------------------------------- report
const filter = process.argv[2];
let failed = 0;

if (!filter) {
  console.log('Part 1. Today\'s four capabilities, derived from `makes:` alone and compiled for claude\n');
  for (const name of Object.keys(PRESETS)) {
    const r = compare(name);
    const ok = r.diffs.length === 0;
    if (!ok) failed++;
    console.log(`  ${ok ? 'same' : 'DIFF'}  ${name.padEnd(8)} = makes: ${r.makes.padEnd(8)} -> write ${r.g.write}, read [${r.g.read}], exec ${r.g.exec}, config ${r.g.config}, credentials ${r.g.credentials}; runs in ${r.ws.cwd}`);
    for (const d of r.diffs) console.log(`        ${d}`);
  }
  console.log('\n  Rules of the derivation that exist only to match one row of SPEC §10.3:');
  for (const q of quirks) console.log(`   - ${q}`);
  console.log('');
}

console.log('Part 2. Candidate configurations\n');
for (const c of CANDIDATES) {
  if (filter && !c.name.includes(filter)) continue;
  const line = crewOf(c.goal, c.crew);
  const r = refusals(c.goal, c.def, line);
  const crewFor = (goal) => crewOf(goal, c.crew);
  r.out.push(...apartRefusals(c.apart, crewFor));
  const got = r.out.length ? 'refuse' : 'load';
  const ok = got === c.expect;
  if (!ok) failed++;
  console.log(`  ${ok ? '  ' : '!!'}${got.padEnd(7)}${c.name}`);
  console.log(`         ${c.goal}: ${JSON.stringify(c.def)}  staffed ${line.harness}/${line.model}`);
  if (r.g && !r.out.length) {
    const tp = compileClaude(r.g, r.ws);
    const p = PRODUCTS[c.def.makes.kind];
    const params = Object.fromEntries(Object.entries({ ...p.defaults, ...c.def.makes }).filter(([k]) => k !== 'kind'));
    console.log(`         -> runs in ${r.ws.cwd}${r.ws.snapshotAt ? ` (+ snapshot at ${r.ws.snapshotAt})` : ''}; product ${p.product} ${JSON.stringify(params)}; evidence: ${p.evidence}`);
    const extra = tp.allow.filter((a) => !['Read', 'Glob', 'Grep', 'Edit', 'Write', FW].includes(a));
    console.log(`         -> claude: ${tp.restricted ? '--restricted ' : ''}${tp.mode}, tools [${tp.tools ?? 'default'}], checks ${tp.checks}${extra.length ? `, allow ${extra.join(' ')}` : ''}; commands [${commandsOf(c.def.makes, r.g, r.ws).own}]`);
  }
  for (const o of r.out) console.log(`         x ${o}`);
  for (const w of r.warn) console.log(`         ~ ${w}`);
}

console.log(failed ? `\n${failed} unexpected result(s)` : '\nall as expected');
process.exit(failed ? 1 : 0);
