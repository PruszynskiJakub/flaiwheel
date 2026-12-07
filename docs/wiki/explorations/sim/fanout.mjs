#!/usr/bin/env bun
/* Fan-out in the v1 goal grammar: `epic` and `slice` as plain policies, run through a
   multi-subject kernel that follows docs/SPEC.md §7 (goal states, one step, fixed behaviour).
   No fan-out branch exists in the kernel below: everything epic- or slice-specific lives in
   vocabulary modules (the `split` and `merge-into-parent` doors, the `deps-merged`,
   `children-merged` and `integrated-tree` observations, the `child-of` trigger, the
   `writer/slice` end check, written in the old capability words; the `slices` reader now).
   The explanation is in ../fanout.md.

   Run: bun docs/wiki/explorations/sim/fanout.mjs            (all scenarios)
        bun docs/wiki/explorations/sim/fanout.mjs replace    (one, by name)  */

// ---------------------------------------------------------------- policy files (v1 grammar)
const POLICIES = {
  'pr-delivery': {
    goals: {
      code: { by: 'builder' },
      tests: { run: 'tests', on: ['code'], rework: 'builder' },
      review: { by: 'judge', on: ['code'], needs: ['tests'], rework: 'builder' },
      pr: { door: 'open-pr', needs: ['review'], rework: 'builder' },
      'up-to-date': { door: 'update-branch', on: ['base'], needs: ['pr'], rework: 'builder' },
      comments: { observe: 'pr-comments-resolved', needs: ['pr'], rework: 'builder' },
      'ready-approved': { approve: 'owner', on: ['code'], needs: ['pr'] },
      ready: { door: 'mark-ready', needs: ['ready-approved', 'up-to-date', 'comments'] },
      merged: { observe: 'pr-merged', needs: ['ready'] },
    },
    done: ['merged'], limits: { rework: 2, time: '60m', wait: '3d' },
  },
  story: {
    extends: 'pr-delivery', starts: { issue: { labels: ['flaiwheel'], assignee: 'owner' } },
    goals: {
      spec: { by: 'writer' },
      'spec-approved': { approve: 'owner', on: ['spec'] },
      code: { by: 'builder', on: ['spec-approved'] },
    },
  },
  epic: {
    extends: 'story', starts: { issue: { labels: ['flaiwheel', 'epic'], assignee: 'owner' } },
    goals: {
      spec: { by: 'writer/slice' },                                                  // spec.md + slices.json, one text hash
      split: { door: 'split', on: ['spec-approved'], with: { child: 'slice' } },
      children: { observe: 'children-merged', needs: ['split'], rework: 'writer/slice' },
      code: { observe: 'integrated-tree', needs: ['children'] },                     // story/<epic>, moved by slice merges
    },
  },
  slice: {
    extends: 'pr-delivery', starts: { 'child-of': 'epic' },
    without: ['ready-approved', 'ready', 'merged'],
    goals: {
      deps: { observe: 'deps-merged' },
      code: { by: 'builder', needs: ['deps'] },
      landed: { door: 'merge-into-parent', needs: ['review', 'up-to-date', 'comments'], rework: 'builder' },
    },
    done: ['landed'],
  },
};
const OVERLAYS = [
  { id: 'migrations', if: 'paths(migrations/**)', goals: { 'migration-approved': { approve: 'owner', on: ['code'] }, ready: { needs: ['migration-approved'] } } },
  { id: 'auth', if: 'paths(src/auth/**)', goals: { 'security-review': { by: 'judge/security', on: ['code'], needs: ['tests'], rework: 'builder' }, pr: { needs: ['security-review'] } } },
];

// ---------------------------------------------------------------- loader (SPEC §4.2)
const PRODUCERS = ['by', 'run', 'approve', 'door', 'observe'];
const producerOf = g => PRODUCERS.find(p => g[p] !== undefined);
const uniq = a => [...new Set(a)];
const deps = g => uniq([...(g.needs || []), ...(g.on || []).filter(t => t !== 'base')]);
const IMPLIED_TREE = new Set(['open-pr', 'update-branch', 'merge-into-parent']); // doors that record the branch tree they pushed (SPEC §5)
const TOUCHES_WORKTREE = new Set(['update-branch']);

function kindOf(g) {
  const p = producerOf(g), v = g[p];
  if (p === 'by') return { builder: 'code', writer: 'text', judge: 'decision', decider: 'decision' }[v.split('/')[0]];
  if (p === 'run' || p === 'approve') return 'decision';
  if (p === 'door') return 'receipt';
  return v === 'integrated-tree' ? 'code' : 'fact';   // an observation module declares its product kind
}
function viewOf(goals, g, t) {
  if (t === 'base') return 'base';
  const k = kindOf(goals[t]);
  if (k !== 'code') return k;
  return producerOf(g) === 'run' || g.door === 'update-branch' ? 'tree' : 'diff';
}

function load(name, overlayIds = []) {
  const errors = [], warnings = [], skipped = [];
  const chain = []; for (let n = name; n; n = POLICIES[n].extends) chain.unshift(n);
  const goals = {}, src = {}; let done = [], limits = {};
  for (const n of chain) {
    const f = POLICIES[n];
    if (f.without) {
      const total = Object.keys(goals).length;
      if (f.without.length * 3 > total) warnings.push(`${n}: without removes ${f.without.length} of ${total} goals`);
      for (const w of f.without) { if (!goals[w]) errors.push(`${n}: without names unknown goal ${w}`); delete goals[w]; delete src[w]; }
    }
    for (const [k, g] of Object.entries(f.goals || {})) {
      if (goals[k] && kindOf(goals[k]) !== kindOf(g)) errors.push(`${n}: ${k} changes kind ${kindOf(goals[k])} → ${kindOf(g)} through extends`);
      goals[k] = structuredClone(g); src[k] = n;
    }
    if (f.done) done = f.done.slice();
    Object.assign(limits, f.limits || {});
  }
  for (const id of overlayIds) {
    const o = OVERLAYS.find(x => x.id === id);
    const miss = Object.keys(o.goals).filter(k => !producerOf(o.goals[k]) && !goals[k]);
    if (miss.length) { skipped.push(`${id} (no goal “${miss[0]}” to hook into)`); continue; }
    for (const [k, frag] of Object.entries(o.goals)) {
      if (goals[k]) { for (const key of ['needs', 'on']) if (frag[key]) goals[k][key] = uniq([...(goals[k][key] || []), ...frag[key]]); src[k] += ` + team.yaml#${id}`; }
      else { goals[k] = { ...structuredClone(frag), if: o.if }; src[k] = `team.yaml#${id}`; }
    }
  }
  const names = Object.keys(goals);
  for (const n of names) {
    const g = goals[n], c = PRODUCERS.filter(p => g[p] !== undefined).length;
    if (c !== 1) errors.push(`${n} has ${c} producers`);
    for (const d of deps(g)) if (!goals[d]) errors.push(`${n} names unknown goal ${d}`);
  }
  // graph order: topological, ties by declaration order
  const idx = Object.fromEntries(names.map((n, i) => [n, i])), indeg = {}, kids = {};
  names.forEach(n => { indeg[n] = 0; kids[n] = []; });
  names.forEach(n => deps(goals[n]).forEach(d => { if (goals[d]) { indeg[n]++; kids[d].push(n); } }));
  const ready = names.filter(n => !indeg[n]), order = [];
  while (ready.length) { ready.sort((a, b) => idx[a] - idx[b]); const n = ready.shift(); order.push(n); for (const k of kids[n]) if (--indeg[k] === 0) ready.push(k); }
  if (order.length < names.length) errors.push('cycle among ' + names.filter(n => !order.includes(n)).join(', '));
  // dangling
  const reach = new Set(), stack = done.filter(d => goals[d]);
  while (stack.length) { const n = stack.pop(); if (reach.has(n)) continue; reach.add(n); stack.push(...deps(goals[n]).filter(d => goals[d])); }
  for (const n of names) if (!reach.has(n)) errors.push(`nothing needs ${n} and no done reaches it`);
  // a rework capability must make the product kind of something upstream of the goal it reacts to.
  // By kind, not by goal: in epic, `code` is observed (integrated-tree), and a builder still moves that branch.
  const upstream = n => { const seen = new Set(), st = [...deps(goals[n])]; while (st.length) { const d = st.pop(); if (seen.has(d) || !goals[d]) continue; seen.add(d); st.push(...deps(goals[d])); } return seen; };
  for (const n of names) if (goals[n].rework) {
    const k = kindOf({ by: goals[n].rework }), skill = goals[n].rework.includes('/');
    const hit = [...upstream(n), n].some(u => skill ? goals[u].by === goals[n].rework : kindOf(goals[u]) === k);
    if (!hit) errors.push(`${n}: rework ${goals[n].rework} makes ${k}, and nothing ${n} depends on is ${k}`);
  }
  return { name, goals, src, done, limits, order, errors, warnings, skipped };
}

function explain(G) {
  const out = [`${G.name} (${G.order.length} goals)  done: ${G.done.join(', ')} · limits: ${Object.entries(G.limits).map(([k, v]) => k + ' ' + v).join(', ')}`];
  G.order.forEach((n, i) => {
    const g = G.goals[n], p = producerOf(g);
    const on = (g.on || []).map(t => `on ${t} (${viewOf(G.goals, g, t)})`);
    const nd = g.needs ? [`needs ${g.needs.join(', ')}`] : [];
    const imp = IMPLIED_TREE.has(g.door) ? ['implied: tree'] : [];
    out.push(`  ${String(i + 1).padStart(2)}  ${n.padEnd(18)} ${(p + ' ' + g[p]).padEnd(30)} ${[...on, ...nd, ...imp].join(', ').padEnd(44)} ${kindOf(g).padEnd(8)} ${g.rework ? 'rework ' + g.rework + '  ' : ''}[${G.src[n]}]`);
  });
  for (const e of G.errors) out.push('  ERROR ' + e);
  for (const w of G.warnings) out.push('  warning ' + w);
  for (const s of G.skipped) out.push('  overlay skipped: ' + s);
  return out.join('\n');
}

// ---------------------------------------------------------------- world: git, forge
let W, SC;
const nt = () => 'T' + (++W.T), nd = () => 'D' + (++W.D), nh = () => 'H' + (++W.H);
const epicOf = s => s.parent ? W.subjects[s.parent] : s;
const branchOf = s => W.branches['story/' + s.id];
const epicBranch = s => W.branches['story/' + epicOf(s).id];
const baseVer = s => s.parent ? 'e' + epicBranch(s).ver : 'm' + W.mainVer;      // the child-of trigger gives a slice its base: story/<epic>
const prOf = s => W.prs.find(p => p.subject === s.id);

function log(s, sym, text) { W.lines++; console.log(`t${String(W.tick).padStart(2, '0')} ${(s ? s.id : '').padEnd(12)} ${sym} ${text}`); }
function out(text) { console.log('    ' + text); }

// ---------------------------------------------------------------- subjects
function startSubject(id, policy, extra = {}) {
  const graph = load(policy, SC.overlays || []);
  if (graph.errors.length) throw new Error(policy + ': ' + graph.errors.join('; '));
  const s = { id, policy, graph, ev: [], seq: 0, runs: [], live: null, planned: null, waits: {}, observed: {}, waitLogged: {},
    escalation: null, closed: null, reworkSince: 0, lapsed: new Set(), ...extra };
  W.subjects[id] = s;
  log(s, '●', `subject.started ${policy}${extra.slice ? ` (slice ${extra.slice.id} of ${extra.parent}, depends on: ${extra.slice.deps.join(', ') || 'none'})` : ''} · graph pinned (${graph.order.length} goals)`);
  return s;
}
const addEv = (s, goal, ok, note, product) => { const e = { seq: ++s.seq, goal, ok, note, product, versions: versionsFor(s, goal) }; s.ev.push(e); return e; };
const latestOk = (s, n) => [...s.ev].reverse().find(e => e.goal === n && e.ok);

function product(s, t, view) {
  if (t === 'base') return baseVer(s);
  const g = s.graph.goals[t], k = kindOf(g);
  if (k === 'code') { const b = branchOf(s); return !b ? 'none' : view === 'tree' ? b.tree : b.diff; }
  if (k === 'fact') return s.observed[t]?.value ?? 'none';
  const e = latestOk(s, t);
  return !e ? 'none' : k === 'text' ? e.product : '#' + e.seq;
}
function versionsFor(s, n) {
  const g = s.graph.goals[n], v = {};
  for (const t of g.on || []) v[t] = product(s, t, viewOf(s.graph.goals, g, t));
  if (IMPLIED_TREE.has(g.door)) v.tree = branchOf(s)?.tree ?? 'none';
  return v;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const currentEv = (s, n) => { const now = versionsFor(s, n); return [...s.ev].reverse().find(e => e.goal === n && same(e.versions, now)); };

// ---------------------------------------------------------------- observation modules
function covered(s, d) { return epicBranch(s).landed.some(l => l.slice === d || l.standsFor.includes(d)); }
function sliceTable(epic) { const e = [...epic.ev].reverse().find(x => x.goal === 'split' && x.ok); return e ? e.product.table : []; }
function childStatus(epic) {
  const table = sliceTable(epic), replaced = new Set(table.map(x => x.replaces).filter(Boolean));
  const st = { merged: [], open: [], abandoned: [] };
  for (const sl of table) {
    if (replaced.has(sl.id)) continue;
    const c = W.subjects[`${epic.id}-${sl.id}`];
    (c?.closed === 'landed' ? st.merged : c?.closed ? st.abandoned : st.open).push(sl.id);
  }
  return st;
}
function observe(s, n) {
  const g = s.graph.goals[n];
  switch (g.observe) {
    case 'deps-merged': {
      const need = s.slice.deps, cov = need.filter(d => covered(s, d));
      return { value: need.length ? `${cov.length}/${need.length} merged (${need.map(d => d + (cov.includes(d) ? ' ✓' : ' …')).join(', ')})` : 'no dependencies', status: cov.length === need.length ? 'holds' : 'pending' };
    }
    case 'children-merged': {
      const st = childStatus(s), parts = [];
      for (const k of ['merged', 'open', 'abandoned']) if (st[k].length) parts.push(`${k} ${st[k].join(' ')}`);
      return { value: parts.join(' · ') || 'none', status: st.abandoned.length ? 'failed' : st.open.length ? 'pending' : 'holds' };
    }
    case 'integrated-tree': { const b = branchOf(s); return b ? { value: `${b.diff} ${b.tree}`, status: 'holds' } : { value: 'none', status: 'pending' }; }
    case 'pr-comments-resolved': { const c = W.comments[prOf(s)?.n] || 0; return { value: `${c} open`, status: c ? 'failed' : 'holds' }; }
    case 'pr-merged': return prOf(s)?.merged ? { value: 'merged', status: 'holds' } : { value: 'open', status: 'pending' };
  }
}
function refresh(s, D) {
  for (const n of s.graph.order) {
    const g = s.graph.goals[n];
    if (!g.observe || (D && (D[n].state === 'blocked' || D[n].state === 'off'))) continue;
    const o = observe(s, n);
    if (s.observed[n]?.value !== o.value) { s.observed[n] = { ...o, seq: ++s.seq }; log(s, '👁', `observed ${g.observe} · ${o.value}`); }
  }
}

// ---------------------------------------------------------------- kernel: goal states (SPEC §7.1)
const reworkOf = (s, n) => { const g = s.graph.goals[n]; if (g.rework) return g.rework; if (g.approve) { const t = (g.on || [])[0]; return s.graph.goals[t]?.by; } };
const failureId = (s, n) => s.graph.goals[n].observe ? s.observed[n]?.seq : currentEv(s, n)?.seq;
const reworkRunFor = (s, n, fid) => s.runs.find(r => r.for === n && r.failure === fid);

function derive(s) {
  const G = s.graph.goals, memo = {}, ok = x => x.state === 'holds' || x.state === 'off';
  const st = n => memo[n] || (memo[n] = compute(n));
  function compute(n) {
    const g = G[n], p = producerOf(g);
    if (g.if && !evalIf(s, g.if)) return { state: 'off', why: `if ${g.if} is false` };
    for (const d of deps(g)) if (!ok(st(d))) return { state: 'blocked', why: `${(g.needs || []).includes(d) ? 'needs' : 'on'} ${d}` };
    if (p === 'approve') for (const h of s.graph.order) {
      const hp = producerOf(G[h]);
      if (h !== n && (hp === 'run' || hp === 'by') && (G[h].on || []).some(t => (g.on || []).includes(t)) && !ok(st(h))) return { state: 'blocked', why: `people last: ${h} first` };
    }
    const run = [s.live, s.planned].find(r => r && r.for === n);
    if (run) return { state: 'producing', why: `${run.cap} ${run.id}` };
    if (p === 'observe') {
      const o = s.observed[n] || observe(s, n);
      if (o.status === 'holds') return { state: 'holds', why: o.value };
      if (o.status === 'failed') { const r = reworkRunFor(s, n, o.seq); return r?.ended ? { state: 'producing', why: `waiting: ${o.value} (rework ${r.id} done)` } : { state: 'failed', why: o.value }; }
      return { state: 'producing', why: `waiting: ${o.value}` };
    }
    if (p === 'approve' && s.waits[n] != null) return { state: 'producing', why: 'owner asked' };
    const e = currentEv(s, n);
    if (!e) return { state: 'due', why: s.ev.some(x => x.goal === n) ? 'stale' : 'never produced' };
    if (e.ok) return { state: 'holds', why: e.note };
    if (reworkRunFor(s, n, e.seq)?.ended || s.lapsed.has(e.seq)) return { state: 'due', why: 'failure lapsed: try again' };
    return { state: 'failed', why: e.note };
  }
  return Object.fromEntries(s.graph.order.map(n => [n, st(n)]));
}
function evalIf(s, expr) { const m = expr.match(/^paths\((.+)\/\*\*\)$/); return m ? (branchOf(s)?.files || []).some(f => f.startsWith(m[1] + '/')) : true; }

// ---------------------------------------------------------------- kernel: one step (SPEC §7.3, §7.4)
function settle(s) {
  for (let round = 0; round < 20 && !s.closed; round++) {
    refresh(s, derive(s));
    const D = derive(s);
    // proposed rule: a done goal closes the subject on its own evidence. Transitive holding would let the effect
    // of the done goal itself (a merge moves the base) un-hold it through up-to-date, and the subject never closes.
    const own = d => s.graph.goals[d].observe ? (s.observed[d] || observe(s, d)).status === 'holds' : !!currentEv(s, d)?.ok;
    const fin = s.graph.done.find(d => SC.literal ? D[d].state === 'holds' : D[d].state !== 'off' && own(d));
    if (fin) return close(s, fin);
    if (s.escalation) return;
    // fixed behaviour: a failed goal with no rework escalates
    const bare = s.graph.order.find(n => D[n].state === 'failed' && !reworkOf(s, n));
    if (bare) { escalate(s, `${bare} failed: ${D[bare].why}`, bare); return; }
    let acted = false;
    for (const n of s.graph.order) {
      if (D[n].state !== 'due') continue;
      const g = s.graph.goals[n], p = producerOf(g);
      if (p === 'run') { runCheck(s, n); acted = true; break; }
      if (p === 'door') { if (TOUCHES_WORKTREE.has(g.door) && s.live) continue; crossDoor(s, n); acted = true; break; }
      if (p === 'approve') { s.waits[n] = s.seq; log(s, '⏸', `waiting ${n} for owner · ${Object.entries(versionsFor(s, n)).map(([k, v]) => k + ' ' + v).join(', ')}`); acted = true; break; }
    }
    if (acted) continue;
    for (const n of s.graph.order) if (D[n].state === 'producing' && D[n].why.startsWith('waiting') && s.waitLogged[n] !== s.observed[n]?.seq) {
      s.waitLogged[n] = s.observed[n]?.seq; log(s, '⌛', `waiting ${n} for world · ${D[n].why.slice(9)}`);
    }
    if (s.live || s.planned) return;
    if (planRun(s, D)) continue;
    return;
  }
}
function planRun(s, D) {
  const limit = s.graph.limits.rework ?? 2;
  for (const n of s.graph.order) {
    const g = s.graph.goals[n], st = D[n];
    if (st.state === 'due' && g.by) return plan(s, { cap: g.by, for: n, rework: false, reason: `${n}: ${st.why}` });
    if (st.state !== 'failed') continue;
    const cap = reworkOf(s, n), rejection = !!g.approve, fid = failureId(s, n);
    if (reworkRunFor(s, n, fid)) continue;
    const count = s.runs.filter(r => r.rework && !r.rejection && r.seq > s.reworkSince).length;
    if (!rejection && count >= limit) { escalate(s, `rework limit ${limit} reached at ${n}`); return false; }
    return plan(s, { cap, for: n, rework: true, rejection, failure: fid, reason: `${n} failed (${st.why})${rejection ? '' : `, rework ${count + 1} of ${limit}`}` });
  }
  return false;
}
function plan(s, r) {
  const k = s.runs.length + 1;
  s.planned = { ...r, id: `${s.id}-r${k}`, seq: ++s.seq, k: s.runs.filter(x => x.cap === r.cap).length };
  s.runs.push(s.planned);
  log(s, '▶', `run.planned ${s.planned.id} ${r.cap} for ${r.reason}`);
  return true;
}
function escalate(s, why, goal) { s.escalation = { why, goal, fid: goal ? failureId(s, goal) : null }; s.seq++; log(s, '⚠', `escalated: ${why} · waiting escalation for owner`); }
function close(s, reason, note) {
  if (s.live) { log(s, '■', `run.stopped ${s.live.id}${note ? ' (' + note + ')' : ''}`); s.live = null; }
  s.planned = null; s.closed = reason; log(s, '■', `subject.closed ${reason}${note ? ' · ' + note : ''}`);
}

// ---------------------------------------------------------------- checks and doors
function runCheck(s, n) {
  const fail = SC.failTests?.[s.id]?.shift?.();
  const e = addEv(s, n, !fail, `${fail ? 'failed' : 'passed'} at ${branchOf(s).tree}`);
  log(s, '⚙', `evidence ${n} ${e.ok ? 'ok' : 'FAILED'} · tree ${branchOf(s).tree}`);
}
function conflicts(s) {
  const b = branchOf(s), eb = epicBranch(s);
  return uniq(eb.landed.filter(l => l.ver > b.baseVer).flatMap(l => l.files.filter(f => b.files.includes(f))));
}
function crossDoor(s, n) {
  const g = s.graph.goals[n]; let ok = true, note, prod;
  const key = `${s.id}/${n}/${s.ev.filter(e => e.goal === n).length + 1}`;
  log(s, '🚪', `door.requested ${g.door} ${key}`);
  if (g.door === 'split') {
    const fail = SC.splitFails?.shift?.();
    if (fail) { ok = false; note = fail; }
    else {
      const approved = latestOk(s, 'spec-approved'), table = s.tables[approved.versions.spec];
      if (!W.branches['story/' + s.id]) W.branches['story/' + s.id] = { tree: W.mainTree, diff: nd(), baseVer: W.mainVer, files: [], ver: 1, landed: [] };
      const made = [];
      for (const sl of table) { const id = `${s.id}-${sl.id}`; if (!W.subjects[id]) { made.push(sl.id); W.newborn.push(startSubject(id, g.with.child, { parent: s.id, slice: sl, table })); } }
      prod = { table, made }; note = `children: ${made.join(', ') || 'none new'}`;
    }
  } else if (g.door === 'open-pr') {
    const pr = prOf(s);
    if (pr) note = `PR #${pr.n} exists: pushed ${branchOf(s).tree}`;
    else { const p = { n: W.prs.length + 1, subject: s.id, base: s.parent ? 'story/' + s.parent : 'main', merged: false, ready: false }; W.prs.push(p); note = `PR #${p.n} (draft) into ${p.base} at ${branchOf(s).tree}`; }
  } else if (g.door === 'update-branch') {
    const b = branchOf(s), cur = s.parent ? epicBranch(s).ver : W.mainVer;
    if (b.baseVer === cur) note = `already contains ${s.parent ? 'story/' + s.parent : 'main'}`;
    else { const c = s.parent ? conflicts(s) : []; if (c.length) { ok = false; note = `conflict with story/${s.parent}: ${c.join(', ')}`; } else { b.baseVer = cur; b.tree = nt(); note = `merged base: tree ${b.tree}, diff ${b.diff} unchanged`; } }
  } else if (g.door === 'merge-into-parent') {
    const c = conflicts(s), eb = epicBranch(s), pr = prOf(s);
    if (c.length) { ok = false; note = `merge conflict in story/${s.parent}: ${c.join(', ')}`; }
    else {
      const standsFor = []; for (let r = s.slice.replaces; r; r = s.table.find(x => x.id === r)?.replaces) standsFor.push(r);
      eb.ver++; eb.tree = nt(); eb.diff = nd(); eb.landed.push({ ver: eb.ver, slice: s.slice.id, standsFor, files: branchOf(s).files.slice() });
      pr.merged = true; note = `PR #${pr.n} merged into story/${s.parent} → ${eb.tree}${standsFor.length ? ` (stands for ${standsFor.join(', ')})` : ''}`;
    }
  } else if (g.door === 'mark-ready') { prOf(s).ready = true; note = `PR #${prOf(s).n} ready`; }
  const e = addEv(s, n, ok, note, prod);
  log(s, '🚪', `door.finished ${g.door} ${ok ? 'ok' : 'FAILED'} · ${note}`);
  return e;
}

// ---------------------------------------------------------------- runs (the scripted harness)
function launch(s) {
  const r = s.planned; s.planned = null; s.live = r;
  if (r.cap === 'builder' && !branchOf(s)) { const eb = epicBranch(s); W.branches['story/' + s.id] = { tree: eb.tree, diff: null, baseVer: eb.ver, files: [] }; }
  const at = r.cap === 'builder' ? `worktree at ${branchOf(s).tree}` : r.cap === 'judge' ? `snapshot at ${branchOf(s).tree}` : 'subject folder';
  log(s, '▶', `run.started ${r.id} ${r.cap} (${at})`);
}
function script(s, r) { return SC.agents?.[`${r.cap}@${s.id}`]?.[r.k] ?? {}; }
function endRun(s) {
  const r = s.live, a = script(s, r), cap = r.cap.split('/')[0];
  if (a.stuck) { out(`| $ flaiwheel end stuck --note "${a.stuck}"`); s.live = null; r.ended = true; log(s, '▶', `run.ended ${r.id} stuck`); escalate(s, `run ${r.id} is stuck: ${a.stuck}`); return; }
  if (cap === 'writer') {
    for (const [i, table] of a.tables.entries()) {
      const problems = validateSlices(s, table);
      out(`| writes spec.md + slices.json (${table.map(x => x.id + (x.deps.length ? '←' + x.deps.join('+') : '') + (x.replaces ? ' replaces ' + x.replaces : '')).join(', ')})`);
      if (problems.length) { out(`| $ flaiwheel end ok → refused (exit 3): slices.json has ${problems.length} problem(s)`); problems.forEach(p => out(`|     problem: ${p}`)); if (i === a.tables.length - 1) { s.live = null; r.ended = true; escalate(s, `run ${r.id} is stuck: no valid slices.json`); return; } continue; }
      const h = nh(); s.tables[h] = table; out('| $ flaiwheel end ok');
      s.live = null; r.ended = true; log(s, '▶', `run.ended ${r.id} ok`);
      const goal = s.graph.order.find(n => s.graph.goals[n].by === r.cap);
      addEv(s, goal, true, `text ${h}`, h); log(s, '✎', `evidence ${goal} ok · text ${h} (${table.length} slices)`); return;
    }
  }
  if (cap === 'builder') {
    const b = branchOf(s);
    if (r.for === 'up-to-date' || r.for === 'landed') { b.baseVer = s.parent ? epicBranch(s).ver : W.mainVer; out(`| $ git merge story/${s.parent} · resolve ${conflictFilesNote(a)} · commit`); }
    b.files = uniq([...b.files, ...(a.files || (b.files.length ? [] : s.slice ? [s.slice.id + '.txt'] : ['x.txt']))]); b.tree = nt(); b.diff = nd();
    out(`| commit ${b.files.join(', ')} → ${b.diff} ${b.tree}`);
  }
  s.live = null; r.ended = true; log(s, '▶', `run.ended ${r.id} ok`);
  const goal = s.graph.order.find(n => s.graph.goals[n].by === r.cap);
  if (cap === 'builder' && goal) { addEv(s, goal, true, `${branchOf(s).diff} ${branchOf(s).tree}`); log(s, '✎', `evidence ${goal} ok · ${branchOf(s).diff} ${branchOf(s).tree}`); }
  if (cap === 'judge') { const ok = !a.finding; addEv(s, r.for, ok, ok ? `no open findings at ${branchOf(s).diff}` : `blocking finding at ${branchOf(s).diff}: ${a.finding}`); log(s, '✎', `evidence ${r.for} ${ok ? 'ok' : 'FAILED'} · diff ${branchOf(s).diff}${ok ? '' : ' · ' + a.finding}`); }
}
const conflictFilesNote = a => a.resolve || 'conflicts';

// The writer/slice capability's end check: what FANOUT §3 validated in the kernel is now the module's "ends with".
function validateSlices(epic, table) {
  const P = [], ids = table.map(x => x.id), byId = Object.fromEntries(table.map(x => [x.id, x]));
  if (!table.length) P.push('no slices');
  ids.forEach((id, i) => { if (ids.indexOf(id) !== i) P.push(`slice ${id}: duplicate id`); });
  for (const x of table) for (const d of x.deps) if (!byId[d]) P.push(`slice ${x.id} depends on ${d}, which does not exist`);
  const sealed = sliceTable(epic), st = childStatus(epic), abandoned = new Set(st.abandoned);
  for (const old of sealed) {
    const now = byId[old.id];
    if (!now) P.push(`slice ${old.id} was removed: sealed slices stay${abandoned.has(old.id) ? `; add a new slice with replaces: ${old.id}` : ''}`);
    else if (!same(now, old)) P.push(`slice ${old.id} was changed: sealed slices are never edited`);
  }
  for (const x of table) if (x.replaces && !sealed.some(o => o.id === x.id)) {
    if (!abandoned.has(x.replaces)) P.push(`slice ${x.id} replaces ${x.replaces}, which is not abandoned`);
    if (table.some(y => y !== x && y.replaces === x.replaces)) P.push(`slice ${x.replaces} is already replaced`);
  }
  // cycles, as written and after resolving replaced dependencies
  const standFor = d => { let cur = d; for (;;) { const r = table.find(y => y.replaces === cur); if (!r) return cur; cur = r.id; } };
  for (const resolved of [false, true]) {
    const edges = id => byId[id].deps.map(d => resolved ? standFor(d) : d).filter(d => byId[d]);
    const color = {}, cyc = id => { color[id] = 1; for (const d of edges(id)) { if (color[d] === 1 || (!color[d] && cyc(d))) return true; } color[id] = 2; return false; };
    if (ids.some(id => !color[id] && cyc(id))) { P.push(resolved ? 'cycle after replacement' : 'cycle in depends_on'); break; }
  }
  return P;
}

// ---------------------------------------------------------------- runtime: one tick (SPEC §12)
function tick() {
  W.tick++; const before = W.lines;
  W.newborn = [];
  for (const id of Object.keys(W.subjects).sort()) {
    const s = W.subjects[id];
    if (s.closed) continue;
    if (s.parent && W.subjects[s.parent].closed && W.subjects[s.parent].closed !== 'merged') { close(s, 'abandoned', `epic ${s.parent} ${W.subjects[s.parent].closed}`); continue; } // the child-of trigger's end rule
    settle(s);
    if (s.planned && !s.live) { launch(s); endRun(s); settle(s); }   // a synchronous harness returns inside the tick (SPEC §12.4)
  }
  if (W.lines === before) log(null, '·', 'nothing to do');
}
function ticksUntilQuiet(max = 40) { for (let i = 0; i < max; i++) { const before = W.lines; tick(); if (W.lines === before + 1) return; } throw new Error('never went quiet'); }

function owner(cmd, id, goal, note) {
  const s = W.subjects[id];
  console.log(`\n$ flaiwheel ${cmd} ${id}${goal ? ' ' + goal : ''}${note ? ` --note "${note}"` : ''}`);
  if (cmd === 'approve' || cmd === 'reject') {
    if (goal === 'escalation') {
      if (!s.escalation) return out('refused (exit 3): no escalation waits');
      const esc = s.escalation; s.escalation = null; s.seq++;
      log(s, '✔', `decided escalation ${cmd}`);
      if (cmd === 'reject') return close(s, 'abandoned');
      s.reworkSince = s.seq;
      if (!SC.literal && esc.fid) s.lapsed.add(esc.fid);       // proposed rule: approving an escalation lapses the failure that raised it
      return;
    }
    if (s.waits[goal] == null) return out(`refused (exit 3): ${goal} is not waiting`);
    delete s.waits[goal];
    const e = addEv(s, goal, cmd === 'approve', cmd === 'approve' ? 'approved' : 'rejected: ' + note);
    log(s, '✔', `decided ${goal} ${cmd} · ${Object.entries(e.versions).map(([k, v]) => k + ' ' + v).join(', ')}`);
  }
}
function world(what, n) {
  console.log(`\n$ flaiwheel world ${what} ${n ?? ''}`);
  if (what === 'merge') W.prs.find(p => p.n === n).merged = true;
}

// ---------------------------------------------------------------- scenarios (FANOUT §12, rewritten)
const S = (id, deps = [], extra = {}) => ({ id, deps, ...extra });
const SCENARIOS = {
  chain: {
    about: 's1 → s2 → s3, each extending chain.txt: each slice must start on its dependency\'s merge.',
    agents: {
      'writer/slice@issue-1': [{ tables: [[S('s1'), S('s2', ['s1']), S('s3', ['s2'])]] }],
      'builder@issue-1-s1': [{ files: ['chain.txt'] }], 'builder@issue-1-s2': [{ files: ['chain.txt'] }], 'builder@issue-1-s3': [{ files: ['chain.txt'] }],
    },
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet(); owner('approve', 'issue-1', 'ready-approved'); tick(); world('merge', 4); ticksUntilQuiet(); },
    facts: () => [
      ['4 PRs: 1–3 into story/issue-1 and merged, 4 into main', W.prs.length === 4 && W.prs.slice(0, 3).every(p => p.base === 'story/issue-1' && p.merged) && W.prs[3].base === 'main'],
      ['every subject closed merged/landed', Object.values(W.subjects).every(s => s.closed === 'merged' || s.closed === 'landed')],
      ['no merge conflict anywhere (deps serialised chain.txt)', Object.values(W.subjects).every(s => s.ev.every(e => e.ok || !/conflict/.test(e.note)))],
    ],
  },
  diamond: {
    about: 's1; s2 and s3 both on s1 (different files); s4 on s2 and s3.',
    agents: { 'writer/slice@issue-1': [{ tables: [[S('s1'), S('s2', ['s1']), S('s3', ['s1']), S('s4', ['s2', 's3'])]] }] },
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet(); owner('approve', 'issue-1', 'ready-approved'); tick(); world('merge', 5); ticksUntilQuiet(); },
    facts: () => [
      ['5 PRs', W.prs.length === 5],
      ['s4 built on a base with s2 and s3 landed', W.branches['story/issue-1-s4'] && epicBranch(W.subjects['issue-1-s4']).landed.filter(l => ['s2', 's3'].includes(l.slice)).every(l => l.ver <= W.branches['story/issue-1-s4'].baseVer)],
      ['epic merged', W.subjects['issue-1'].closed === 'merged'],
    ],
  },
  conflict: {
    about: 's2 and s3 (both on s1) rewrite shared.txt. s2 lands; s3\'s up-to-date goes stale (on: base), update-branch conflicts, builder reworks.',
    agents: {
      'writer/slice@issue-1': [{ tables: [[S('s1'), S('s2', ['s1']), S('s3', ['s1'])]] }],
      'builder@issue-1-s1': [{ files: ['shared.txt'] }], 'builder@issue-1-s2': [{ files: ['shared.txt'] }],
      'builder@issue-1-s3': [{ files: ['shared.txt'] }, { files: ['shared.txt'], resolve: 'shared.txt keeping s2 and s3' }],
    },
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet(); owner('approve', 'issue-1', 'ready-approved'); tick(); world('merge', 4); ticksUntilQuiet(); },
    facts: () => [
      ['s3: one rework, raised by update-branch (not by the merge door)', W.subjects['issue-1-s3'].runs.filter(r => r.rework).length === 1 && W.subjects['issue-1-s3'].runs.find(r => r.rework).for === 'up-to-date'],
      ['merge-into-parent never failed', Object.values(W.subjects).every(s => s.ev.every(e => e.goal !== 'landed' || e.ok))],
      ['s3 re-reviewed after the resolution (diff changed)', W.subjects['issue-1-s3'].runs.filter(r => r.cap === 'judge').length === 2],
      ['epic merged', W.subjects['issue-1'].closed === 'merged'],
    ],
  },
  replace: {
    about: 's1; s2 on s1; s3 on s2. s2\'s builder is stuck; the owner drops s2; the epic re-plans with s2b replaces s2.',
    agents: {
      'writer/slice@issue-1': [
        { tables: [[S('s1'), S('s2', ['s1']), S('s3', ['s2'])]] },
        { tables: [[S('s1'), S('s2b', ['s1']), S('s3', ['s2b'])], [S('s1'), S('s2', ['s1']), S('s3', ['s2']), S('s2b', ['s1'], { replaces: 's2' })]] },
      ],
      'builder@issue-1-s2': [{ stuck: 'the b step needs a library we do not have' }],
    },
    play() {
      tick(); owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet();
      owner('reject', 'issue-1-s2', 'escalation'); ticksUntilQuiet();
      owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet();
      owner('approve', 'issue-1', 'ready-approved'); tick(); world('merge', 4); ticksUntilQuiet();
    },
    facts: () => [
      ['second split made only s2b', [...W.subjects['issue-1'].ev].filter(e => e.goal === 'split').at(-1).product.made.join() === 's2b'],
      ['s3 started without s2 ever merging (s2b stands for it)', W.subjects['issue-1-s2'].closed === 'abandoned' && W.subjects['issue-1-s3'].closed === 'landed'],
      ['re-plan went through the owner (spec-approved asked twice)', W.subjects['issue-1'].ev.filter(e => e.goal === 'spec-approved' && e.ok).length === 2],
      ['4 PRs, s2 has none', W.prs.length === 4 && !W.prs.some(p => p.subject === 'issue-1-s2')],
      ['epic merged', W.subjects['issue-1'].closed === 'merged'],
    ],
  },
  abandon: {
    about: 's1 and s2 independent; s3 on both. s1 is stuck and dropped; the re-plan finds nothing to replace it with and ends stuck; the owner abandons the epic; s3 closes with it.',
    agents: {
      'writer/slice@issue-1': [{ tables: [[S('s1'), S('s2'), S('s3', ['s1', 's2'])]] }, { stuck: 's1 has no smaller form; the epic needs a new design' }],
      'builder@issue-1-s1': [{ stuck: 'the API it needs does not exist' }],
    },
    play() {
      tick(); owner('approve', 'issue-1', 'spec-approved'); ticksUntilQuiet();
      owner('reject', 'issue-1-s1', 'escalation'); ticksUntilQuiet();
      owner('reject', 'issue-1', 'escalation'); ticksUntilQuiet();
    },
    facts: () => [
      ['no PR into main', !W.prs.some(p => p.base === 'main')],
      ['every subject closed; s3 abandoned with the epic', Object.values(W.subjects).every(s => s.closed) && W.subjects['issue-1-s3'].closed === 'abandoned'],
      ['s2 landed in story/issue-1 before the end', W.subjects['issue-1-s2'].closed === 'landed'],
    ],
  },
  'landed-v1-literal': {
    about: 'One slice, v1 SPEC §7.1 as written: done needs landed to hold transitively; the merge moves story/<epic>, up-to-date goes stale, landed stops holding, the slice merges again.',
    literal: true,
    agents: { 'writer/slice@issue-1': [{ tables: [[S('s1'), S('s2')]] }] },
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); tick(); tick(); tick(); },
    facts: () => [['s1 merged but never closed', W.subjects['issue-1-s1'].ev.some(e => e.goal === 'landed' && e.ok) && W.subjects['issue-1-s1'].closed !== 'landed']],
  },
  'split-fails': {
    about: 'The split door fails once (a git error). split has no rework, so it escalates; the owner approves to retry.',
    agents: { 'writer/slice@issue-1': [{ tables: [[S('s1')]] }] },
    splitFails: ['git push rejected: remote unreachable'],
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); tick(); owner('approve', 'issue-1', 'escalation'); tick(); tick(); },
    facts: () => [['split retried after the approval and made s1', !!W.subjects['issue-1-s1']]],
  },
  'split-fails-v1-literal': {
    about: 'The same, with v1 SPEC §7.4 as written: approving the escalation resets counters only, the failure stays current, the goal escalates again.',
    literal: true,
    agents: { 'writer/slice@issue-1': [{ tables: [[S('s1')]] }] },
    splitFails: ['git push rejected: remote unreachable'],
    play() { tick(); owner('approve', 'issue-1', 'spec-approved'); tick(); owner('approve', 'issue-1', 'escalation'); tick(); tick(); },
    facts: () => [['split never retried: escalated again instead', !W.subjects['issue-1-s1'] && !!W.subjects['issue-1'].escalation]],
  },
};

function runScenario(name) {
  const sc = SCENARIOS[name];
  SC = { ...sc, agents: structuredClone(sc.agents || {}), splitFails: sc.splitFails?.slice(), failTests: structuredClone(sc.failTests || {}) };
  W = { T: 0, D: 0, H: 0, tick: 0, lines: 0, mainVer: 1, mainTree: 'T0', branches: {}, prs: [], comments: {}, subjects: {}, newborn: [] };
  console.log(`\n=== ${name}: ${sc.about}\n`);
  console.log('$ flaiwheel tick   (issue #1 "Refund ledger", labels flaiwheel, epic)');
  startSubject('issue-1', 'epic', { tables: {} });
  sc.play();
  const facts = sc.facts();
  console.log('\nfacts:');
  for (const [text, ok] of facts) console.log(`  ${ok ? '✓' : '✗'} ${text}`);
  return facts.every(([, ok]) => ok);
}

// ---------------------------------------------------------------- main
const only = process.argv[2];
if (!only || only === 'explain') {
  console.log('$ flaiwheel policy explain epic\n' + explain(load('epic')));
  console.log('\n$ flaiwheel policy explain slice\n' + explain(load('slice')));
  console.log('\n$ flaiwheel policy explain slice   (team.yaml: migrations, auth)\n' + explain(load('slice', ['migrations', 'auth'])));
  console.log('\n$ flaiwheel policy explain epic    (team.yaml: migrations, auth)\n' + explain(load('epic', ['migrations', 'auth'])));
}
if (only === 'explain') process.exit(0);
let allOk = true;
for (const name of only ? [only] : Object.keys(SCENARIOS)) allOk = runScenario(name) && allOk;
console.log(allOk ? '\nall facts hold' : '\nSOME FACTS FAILED');
process.exit(allOk ? 0 : 1);
