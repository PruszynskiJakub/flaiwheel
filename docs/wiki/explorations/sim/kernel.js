/* Goal-policy kernel, as built in flaiwheel v1 (docs/SPEC.md §4, §5, §7, with the rulings of 2026-12-04).
   Pure JS, no DOM: load-time flattening, goal states (§7.1), rework (§7.2), one tick, fixed behaviour (§7.4).
   The browser simulator mutates one plain-JSON state object. Agent runs, checks and doors are simulated. */
(function (root) {
  'use strict';

  const PRODUCERS = ['by', 'run', 'approve', 'door', 'observe'];
  const producerOf = g => PRODUCERS.find(p => g[p] !== undefined);
  const uniq = a => [...new Set(a)];
  const clone = o => JSON.parse(JSON.stringify(o));
  const asList = v => v === undefined ? [] : Array.isArray(v) ? v : [v];
  const deps = g => uniq([...(g.needs || []), ...(g.on || []).filter(t => t !== 'base')]);

  // ---- files: the v1 built-ins (§4.3), one repo policy, team overlays ----
  const FILES = {
    'pr-delivery': {
      file: 'built-in/pr-delivery.yaml',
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
      file: 'built-in/story.yaml', extends: 'pr-delivery', starts: 'issue labelled flaiwheel, assigned to the owner',
      goals: {
        spec: { by: 'writer' },
        'spec-approved': { approve: 'owner', on: ['spec'] },
        code: { by: 'builder', on: ['spec-approved'] },
      },
    },
    hotfix: {
      file: 'built-in/hotfix.yaml', extends: 'pr-delivery', starts: 'issue labelled flaiwheel + hotfix',
      limits: { rework: 1, time: '30m' },
    },
    docs: {
      file: '.flaiwheel/policies/docs.yaml (repo example)', extends: 'pr-delivery', starts: 'issue labelled flaiwheel + docs',
      goals: { review: { by: 'judge', on: ['code'], needs: ['tests'], rework: 'builder', if: 'not only-paths(docs/**)' } },
    },
    triage: {
      file: 'built-in/triage.yaml', starts: 'issue with no labels',
      goals: { outcome: { by: 'decider' }, labelled: { door: 'label', on: ['outcome'] } },
      done: ['labelled'], limits: { rework: 0, time: '30m' },
    },
  };
  const POLICIES = ['story', 'hotfix', 'docs', 'triage'];
  const OVERLAYS = [
    { id: 'floor', label: 'Wall scan on every PR', goals: { pr: { with: { wall: ['INTERNAL-ONLY'] } } } },
    { id: 'migrations', label: 'Migrations need their own approval', if: 'paths(migrations/**)',
      goals: { 'migration-approved': { approve: 'owner', on: ['code'] }, ready: { needs: ['migration-approved'] } } },
    { id: 'auth', label: 'Auth code gets a security review', if: 'paths(src/auth/**)',
      goals: { 'security-review': { by: 'judge/security', on: ['code'], needs: ['tests'], rework: 'builder' }, pr: { needs: ['security-review'] } } },
    { id: 'size', label: 'Big diffs need a spec first', if: 'size > 400',
      goals: { spec: { by: 'writer' }, 'spec-approved': { approve: 'owner', on: ['spec'] }, code: { on: ['spec-approved'] } } },
  ];
  const LIMIT_MS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };

  // ---- expressions: atom | atom <cmp> n | not expr | [expr...] (§4.1) ----
  function parseExpr(s) {
    s = s.trim();
    if (s.startsWith('not ')) return { not: parseExpr(s.slice(4)) };
    const m = s.match(/^([\w-]+)(?:\(([^)]*)\))?(?:\s*(>=|<=|>|<|==)\s*(\d+))?$/);
    if (!m) throw new Error('bad expression: ' + s);
    return { name: m[1], arg: m[2] ?? null, cmp: m[3] ?? null, num: m[4] != null ? +m[4] : null };
  }
  const glob = g => p => g.endsWith('/**') ? p.startsWith(g.slice(0, -2)) : p === g;
  const PREDICATES = {
    paths: (a, c) => c.paths.some(glob(a)),
    'only-paths': (a, c) => c.paths.length > 0 && c.paths.every(glob(a)),
    size: (a, c) => c.lines,                       // changed lines in the diff
    labels: (a, c) => a.split(',').every(l => c.labels.includes(l.trim())),
    policy: (a, c) => a.split(',').map(s => s.trim()).includes(c.policy),
    extends: (a, c) => c.lineage.includes(a.trim()),
  };
  function evalExpr(e, ctx) {
    if (Array.isArray(e)) return e.every(x => evalExpr(x, ctx));
    if (typeof e === 'string') e = parseExpr(e);
    if (e.not) return !evalExpr(e.not, ctx);
    const f = PREDICATES[e.name];
    if (!f) throw new Error('unknown predicate: ' + e.name);
    const v = f(e.arg, ctx);
    if (e.cmp == null) return !!v;
    return { '>': v > e.num, '<': v < e.num, '>=': v >= e.num, '<=': v <= e.num, '==': v === e.num }[e.cmp];
  }
  const exprText = e => Array.isArray(e) ? '[' + e.join(', ') + ']' : String(e);

  // ---- load-time flattening (§4.2) ----
  function lineage(name) { const out = []; for (let n = name; n; n = FILES[n].extends) out.push(n); return out; }

  function flatten(policy, overlayIds) {
    const errors = [], warnings = [], skipped = [];
    const lin = lineage(policy);
    const goals = {}, sources = {};
    let done = [], limits = {};
    for (const n of lin.slice().reverse()) {
      const f = FILES[n];
      for (const w of f.without || []) { delete goals[w]; delete sources[w]; }
      for (const [k, g] of Object.entries(f.goals || {})) { goals[k] = clone(g); sources[k] = [f.file]; } // extends: replace whole, keep position
      if (f.done) done = f.done.slice();
      Object.assign(limits, f.limits || {});
    }
    for (const id of overlayIds) {
      const o = OVERLAYS.find(x => x.id === id), file = `team.yaml · ${o.id}`;
      const hooks = Object.keys(o.goals).filter(k => !producerOf(o.goals[k]));
      const named = Object.values(o.goals).flatMap(g => [...(g.needs || []), ...(g.on || [])]).filter(t => t !== 'base');
      const miss = [...hooks.filter(h => !goals[h]), ...named.filter(h => !goals[h] && !o.goals[h])];
      if (miss.length) { skipped.push({ id, label: o.label, why: `no goal “${miss[0]}” to hook into` }); continue; } // call E: skip whole
      const ifs = asList(o.if), loadIfs = ifs.filter(x => ['policy', 'extends'].includes(parseExpr(x.replace(/^not /, '')).name));
      const runIfs = ifs.filter(x => !loadIfs.includes(x));
      if (loadIfs.length && !evalExpr(loadIfs, { policy, lineage: lin })) { skipped.push({ id, label: o.label, why: 'if: ' + exprText(loadIfs) }); continue; }
      for (const [k, frag] of Object.entries(o.goals)) {
        const g = goals[k];
        if (g) {
          const pf = producerOf(frag), pg = producerOf(g);
          if (pf && (pf !== pg || frag[pf] !== g[pg])) { errors.push(`${file}: “${k}” brings ${pf}: ${frag[pf]}, the policy has ${pg}: ${g[pg]}`); continue; }
          for (const key of ['needs', 'on']) if (frag[key]) g[key] = uniq([...(g[key] || []), ...frag[key]]); // only tighten
          if (frag.with) { g.with = g.with || {}; for (const [wk, wv] of Object.entries(frag.with)) g.with[wk] = Array.isArray(wv) ? uniq([...(g.with[wk] || []), ...wv]) : wv; }
          sources[k].push(file);
        } else {
          goals[k] = clone(frag);
          if (runIfs.length) goals[k].if = runIfs.length === 1 ? runIfs[0] : runIfs;
          sources[k] = [file];
        }
      }
    }
    // policy check
    const names = Object.keys(goals);
    for (const n of names) {
      const g = goals[n], c = PRODUCERS.filter(p => g[p] !== undefined).length;
      if (c !== 1) errors.push(`“${n}” has ${c} producers`);
      for (const d of deps(g)) if (!goals[d]) errors.push(`“${n}” names unknown goal “${d}”`);
      for (const t of g.on || []) if ((g.needs || []).includes(t)) warnings.push(`“${n}” has both on: ${t} and needs: [${t}]`);
      for (const t of g.on || []) if (goals[t] && goals[t].if && exprText(goals[t].if) !== exprText(g.if || '')) warnings.push(`“${n}” is on: ${t}, which has an if: it doesn't carry (it stays blocked while ${t} is off)`);
    }
    const idx = Object.fromEntries(names.map((n, i) => [n, i]));
    const indeg = {}, kids = {};
    names.forEach(n => { indeg[n] = 0; kids[n] = []; });
    names.forEach(n => deps(goals[n]).forEach(d => { if (goals[d]) { indeg[n]++; kids[d].push(n); } }));
    const ready = names.filter(n => !indeg[n]), order = [];
    while (ready.length) {
      ready.sort((a, b) => idx[a] - idx[b]); // graph order, ties by declaration order
      const n = ready.shift(); order.push(n);
      for (const k of kids[n]) if (--indeg[k] === 0) ready.push(k);
    }
    if (order.length < names.length) { const rest = names.filter(n => !order.includes(n)); errors.push('cycle among ' + rest.join(', ')); order.push(...rest); }
    const reach = new Set(), stack = done.filter(d => goals[d]);
    while (stack.length) { const n = stack.pop(); if (reach.has(n)) continue; reach.add(n); stack.push(...deps(goals[n]).filter(d => goals[d])); }
    for (const n of names) if (!reach.has(n)) errors.push(`dangling: no done goal reaches “${n}”`);
    const graph = { policy, overlays: overlayIds.slice(), goals, sources, done, limits, order, skipped, errors, warnings };
    graph.hash = hash(JSON.stringify({ goals, done, limits }));
    return graph;
  }
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(16).padStart(8, '0').slice(0, 7); }

  // ---- products and views (§5) ----
  function kindOf(g) {
    const p = producerOf(g), v = g[p];
    if (p === 'by') return { builder: 'code', writer: 'text', judge: 'decision', decider: 'decision' }[v.split('/')[0]];
    if (p === 'run' || p === 'approve') return 'decision';
    if (p === 'door') return 'receipt';
    return 'fact';
  }
  // the producer sets the view (call B): checks and update-branch read the tree, judges and approvals the diff
  function viewFor(graph, g, target) {
    if (target === 'base') return 'sha';
    const tk = kindOf(graph.goals[target]);
    if (tk !== 'code') return { text: 'hash', decision: 'decision', receipt: 'receipt', fact: 'value' }[tk];
    return producerOf(g) === 'run' || g.door === 'update-branch' ? 'tree' : 'diff';
  }
  // implied versions (Appendix B): open-pr vouches for the head it pushed (ruling R1), update-branch for the tree
  const IMPLIED = { 'open-pr': 'head', 'update-branch': 'tree' };

  // ---- runtime state ----
  const AREA_PATH = { 'src/app': 'src/app/ledger.ts', migrations: 'migrations/0042_refunds.sql', 'src/auth': 'src/auth/session.ts', docs: 'docs/refunds.md' };
  const KNOBS = { tests: 'pass', review: 'pass', conflict: false, leak: false, areas: ['src/app'], lines: 120, decider: 'bug' };

  function start(policy, overlayIds, knobs) {
    const graph = flatten(policy, overlayIds);
    const S = {
      policy, graph, pinned: graph.hash, tick: 0, seq: 0, runId: 0, journal: [], ev: [], runs: [],
      live: null, rework: 0, waits: {}, escalation: null, handled: [], closed: null,
      world: { base: 1, branchBase: 1, head: 0, diff: 0, tree: 0, paths: [], lines: 0, leak: false, specHash: 0, pr: null, ready: false, merged: false, comments: 0, label: null },
      knobs: Object.assign({}, KNOBS, knobs || {}),
    };
    log(S, 'world', `observed issue #7 (labels ${policy === 'triage' ? 'none' : policy === 'story' ? 'flaiwheel' : 'flaiwheel, ' + policy})`);
    log(S, 'runtime', `subject.started ${policy}${overlayIds.length ? ' + ' + overlayIds.join(', ') : ''} (graph ${graph.hash} pinned whole)`);
    settle(S);
    return S;
  }
  function log(S, who, text) { S.journal.push({ tick: S.tick, who, text }); }

  function factOf(S, n) {
    const g = S.graph.goals[n], w = S.world;
    if (g.observe === 'pr-merged') return w.merged ? 'merged' : 'open';
    if (g.observe === 'pr-comments-resolved') return w.comments;
    return null;
  }
  function latestOk(S, n) { for (let i = S.ev.length - 1; i >= 0; i--) if (S.ev[i].goal === n && S.ev[i].ok) return S.ev[i]; return null; }
  function product(S, t, view) {
    const w = S.world;
    if (t === 'base') return 'b' + w.base;
    const k = kindOf(S.graph.goals[t]);
    if (k === 'code') return view === 'tree' ? 'T' + w.tree : view === 'diff' ? 'D' + w.diff : 'D' + w.diff + '/T' + w.tree;
    if (k === 'text') return 'H' + w.specHash;
    if (k === 'fact') return String(factOf(S, t));
    const e = latestOk(S, t);
    return e ? '#' + e.seq : 'none';
  }
  function versionsFor(S, n) {
    const g = S.graph.goals[n], v = {};
    for (const t of g.on || []) v[t] = product(S, t, viewFor(S.graph, g, t));
    const imp = IMPLIED[g.door];
    if (imp === 'head') v.head = 'C' + S.world.head;
    if (imp === 'tree') v.tree = 'T' + S.world.tree;
    if (g.observe === 'pr-comments-resolved') v.value = String(factOf(S, n));
    return v;
  }
  const sameVersions = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function currentEv(S, n) {
    const now = versionsFor(S, n);
    for (let i = S.ev.length - 1; i >= 0; i--) { const e = S.ev[i]; if (e.goal === n && sameVersions(e.versions, now)) return e; }
    return null;
  }
  function staleWhy(S, n) {
    const last = [...S.ev].reverse().find(e => e.goal === n);
    if (!last) return 'due, never produced';
    const now = versionsFor(S, n);
    const changed = Object.keys({ ...now, ...last.versions }).filter(k => now[k] !== last.versions[k]);
    return 'due, stale (' + changed.map(k => `${k} changed: ${last.versions[k] ?? '–'} → ${now[k] ?? '–'}`).join(', ') + ')';
  }
  const reworkDone = (S, e) => S.runs.some(r => r.cause === e.seq && r.ended);
  const handled = (S, e, kind) => S.handled.some(h => h.seq === e.seq && (!kind || h.kind === kind));

  // ---- §7.1 goal states: off, blocked, producing, holds, failed, due ----
  function derive(S) {
    const G = S.graph.goals, memo = {};
    const ctx = { paths: S.world.paths, lines: S.world.lines, labels: [], policy: S.policy, lineage: lineage(S.policy) };
    const holds = s => s.state === 'holds', off = s => s.state === 'off';
    const st = n => memo[n] || (memo[n] = { state: 'blocked', why: 'cycle' }, memo[n] = compute(n));
    function compute(n) {
      const g = G[n], p = producerOf(g);
      if (g.if !== undefined && !evalExpr(g.if, ctx)) return { state: 'off', why: `if ${exprText(g.if)} is false` };
      for (const d of g.on || []) if (d !== 'base' && !holds(st(d))) return { state: 'blocked', why: off(st(d)) ? `on ${d}, which is off: nothing to read` : `on ${d}` };
      for (const d of g.needs || []) if (!holds(st(d)) && !off(st(d))) return { state: 'blocked', why: `needs ${d}` }; // off counts as holding for needs
      if (p === 'approve') for (const h of S.graph.order) { // people last (call M)
        const hg = G[h], hp = producerOf(hg);
        if (h === n || (hp !== 'run' && hp !== 'by') || !(hg.on || []).some(t => (g.on || []).includes(t))) continue;
        if (!holds(st(h)) && !off(st(h))) return { state: 'blocked', why: `people last: after ${h}` };
      }
      if (S.live && S.live.for === n) return { state: 'producing', why: `${S.live.cap} r${S.live.id} running` };
      if (p === 'observe') {
        const v = factOf(S, n), e = currentEv(S, n);
        if (g.observe === 'pr-merged') return v === 'merged' ? { state: 'holds', why: `PR #${S.world.pr} merged` } : { state: 'producing', why: `waiting for the world: PR #${S.world.pr} not merged` };
        if (v === 0) return { state: 'holds', why: '0 open comments' };
        if (e && !e.ok && reworkDone(S, e)) return { state: 'producing', why: `rework ended; waiting for the world: ${v} still open` };
        return { state: 'failed', why: `${v} open comment(s)` };
      }
      if (p === 'approve' && S.waits[n]) return { state: 'producing', why: `waiting for you since tick ${S.waits[n].tick}` };
      const e = currentEv(S, n);
      if (!e) return { state: 'due', why: staleWhy(S, n) };
      if (e.ok) return { state: 'holds', why: e.note };
      if (reworkDone(S, e)) return { state: 'due', why: `due again after rework r${S.runs.find(r => r.cause === e.seq).id}` };
      if (handled(S, e, 'retry')) return { state: 'due', why: 'due again after escalation' };
      return { state: 'failed', why: e.note };
    }
    const out = {};
    for (const n of S.graph.order) out[n] = st(n);
    return out;
  }

  // ---- evidence and effects ----
  function addEv(S, goal, ok, note, author) {
    const e = { seq: ++S.seq, tick: S.tick, goal, ok, note, author, versions: versionsFor(S, goal) };
    S.ev.push(e); return e;
  }
  function runCheck(S, n) {
    const pass = S.knobs.tests === 'pass';
    if (!pass) S.knobs.tests = 'pass';
    addEv(S, n, pass, `${pass ? 'passes' : 'fails'} at T${S.world.tree}`, 'check');
    log(S, 'runtime', `evidence ${n} ${pass ? 'ok' : 'failed'} · tree T${S.world.tree}`);
  }
  function crossDoor(S, n) {
    const g = S.graph.goals, w = S.world, goal = g[n];
    let ok = true, note;
    if (goal.door === 'open-pr') {
      if (goal.with?.wall && w.leak) { ok = false; note = `wall: INTERNAL-ONLY in the diff, nothing pushed`; }
      else if (!w.pr) { w.pr = 12; note = `PR #12 (draft) at C${w.head}`; }
      else note = `pushed C${w.head} to PR #12`;
    } else if (goal.door === 'update-branch') {
      if (w.branchBase === w.base) note = `already contains b${w.base}`;
      else if (S.knobs.conflict) { ok = false; note = `merge conflict with b${w.base}`; }
      else { w.branchBase = w.base; w.head++; w.tree++; note = `merged b${w.base}: C${w.head}, tree T${w.tree}, diff D${w.diff} kept`; }
    } else if (goal.door === 'mark-ready') { w.ready = true; note = `PR #${w.pr} ready`; }
    else if (goal.door === 'label') { const o = latestOk(S, (goal.on || [])[0]); w.label = 'triage:' + (o ? o.note : '?'); note = `${w.label}, 1 comment`; }
    log(S, 'runtime', `door.requested ${goal.door} issue-7/${n}/${S.ev.filter(e => e.goal === n).length + 1}`);
    addEv(S, n, ok, note, 'door');
    log(S, 'runtime', `door.finished ${goal.door} ${ok ? 'ok' : 'failed'} · ${note}`);
  }
  function producedGoal(S, r) { // a run's evidence is for the goal its capability produces
    const G = S.graph.goals, g = G[r.for];
    if (g && g.by === r.cap) return r.for;
    return S.graph.order.find(n => G[n].by === r.cap) || r.for;
  }
  function endRun(S, how) {
    const r = S.live, w = S.world, k = S.knobs, cap = r.cap.split('/')[0], limit = S.graph.limits;
    S.live = null;
    if (how === 'crash') {
      const inRow = S.runs.filter(x => x.for === r.for && x.crashed && x.id > (S.lastEscalationRun || 0)).length;
      r.crashed = true;
      log(S, 'runtime', `run.crashed r${r.id}`);
      if (inRow >= 1) return escalate(S, `run r${r.id} crashed twice in a row for ${r.for}`, null);
      return launch(S, { cap: r.cap, for: r.for, cause: r.cause, retry: true, reason: `retry after crash of r${r.id}` });
    }
    if (how === 'stuck') { r.ended = true; log(S, 'agent', `run.ended r${r.id} stuck "needs a decision on the refund currency"`); return escalate(S, `run r${r.id} stuck: needs a decision on the refund currency`, null); }
    if (how === 'time') { r.ended = true; log(S, 'runtime', `run.stopped r${r.id} at the time limit (${limit.time})`); return escalate(S, `run r${r.id} stopped at the time limit (${limit.time})`, null); }
    const target = producedGoal(S, r);
    let what;
    if (cap === 'writer') { w.specHash++; addEv(S, target, true, `spec.md H${w.specHash}`, 'agent'); what = `spec.md written (H${w.specHash})`; }
    else if (cap === 'builder') {
      w.head++; w.diff++; w.tree++;
      w.paths = k.areas.map(a => AREA_PATH[a]); w.lines = k.lines; w.leak = k.leak;
      if (r.for === 'up-to-date') { w.branchBase = w.base; k.conflict = false; }
      if (r.for === 'pr') { w.leak = false; k.leak = false; }
      addEv(S, target, true, `C${w.head} · D${w.diff} T${w.tree}`, 'agent');
      what = `committed C${w.head} (D${w.diff} T${w.tree})` + (r.for === 'up-to-date' ? ', conflict resolved' : r.for === 'comments' ? ', comments addressed in code' : r.for === 'pr' ? ', leak removed' : '');
    } else if (cap === 'judge') {
      const pass = k.review === 'pass';
      if (!pass) k.review = 'pass';
      addEv(S, target, pass, pass ? `0 open findings at D${w.diff}` : `F1 open at D${w.diff}`, 'agent');
      what = pass ? '0 findings' : 'finding F1 (blocking)';
    } else { addEv(S, target, true, k.decider, 'agent'); what = `outcome ${k.decider}`; }
    r.ended = true;
    log(S, 'agent', `run.ended r${r.id} ok: ${what}`);
  }
  function launch(S, run) {
    S.live = Object.assign({ id: ++S.runId, ended: false }, run);
    S.runs.push(S.live);
    log(S, 'runtime', `run.planned r${S.live.id} ${run.cap} for ${run.for}: ${run.reason}`);
  }
  function escalate(S, why, cause, kind) { S.escalation = { why, cause, kind }; log(S, 'runtime', `escalated: ${why}`); log(S, 'runtime', 'waiting escalation for owner'); }

  // §7.2: one rework per failure; a rejection reworks the producer of what it rejected and isn't counted
  function planAgent(S, D) {
    const G = S.graph.goals, limit = S.graph.limits.rework ?? 2;
    for (const n of S.graph.order) {
      const g = G[n], p = producerOf(g), s = D[n];
      if (s.state === 'due' && p === 'by') return launch(S, { cap: g.by, for: n, reason: s.why });
      if (s.state !== 'failed') continue;
      const e = currentEv(S, n) || [...S.ev].reverse().find(x => x.goal === n);
      const rejection = p === 'approve';
      let cap = g.rework;
      if (!cap && rejection) { const t = (g.on || [])[0]; cap = t && G[t] && G[t].by; }
      if (!cap) return escalate(S, `${n} failed (${s.why}), no rework`, e.seq, 'retry');
      if (!rejection && S.rework >= limit && !handled(S, e)) return escalate(S, `rework limit ${limit} reached: ${n} failed (${s.why})`, e.seq, 'limit');
      if (!rejection) S.rework++;
      return launch(S, { cap, for: n, cause: e.seq, reason: rejection ? `rejected ("${e.note.replace(/^rejected: /, '')}"), rework not counted` : `failed (${s.why}), rework ${S.rework} of ${limit}` });
    }
  }

  // observations are read before each step (§12): a new value is new evidence, a failure while comments are open
  function observe(S, D) {
    let wrote = false;
    for (const n of S.graph.order) {
      const g = S.graph.goals[n];
      if (g.observe !== 'pr-comments-resolved' || D[n].state === 'off' || D[n].state === 'blocked' || currentEv(S, n)) continue;
      const v = factOf(S, n);
      addEv(S, n, v === 0, v === 0 ? '0 open' : `${v} open: c1`, 'world'); wrote = true;
    }
    return wrote;
  }

  // one tick's settle: checks and doors one at a time, owner waits, at most one agent run
  function settle(S) {
    for (let guard = 0; guard < 60 && !S.closed; guard++) {
      let D = derive(S);
      if (observe(S, D)) D = derive(S);
      const fin = S.graph.done.find(d => D[d] && D[d].state === 'holds');
      if (fin) { S.closed = fin; log(S, 'runtime', `subject.closed ${fin}`); return D; }
      if (S.escalation) return D; // nothing else is planned or crossed while an escalation is open
      for (const n of Object.keys(S.waits)) if (!D[n] || D[n].state !== 'producing') delete S.waits[n];
      let acted = false;
      for (const n of S.graph.order) {
        if (D[n].state !== 'due') continue;
        const p = producerOf(S.graph.goals[n]);
        if (p === 'run') { runCheck(S, n); acted = true; break; }
        if (p === 'door') { if (S.live && n === 'up-to-date') continue; crossDoor(S, n); acted = true; break; } // worktree doors wait for a live run
        if (p === 'approve') { S.waits[n] = { tick: S.tick, who: 'owner' }; log(S, 'runtime', `waiting ${n} for owner · ${Object.entries(versionsFor(S, n)).map(([k, v]) => `${k} ${v}`).join(', ')}`); acted = true; break; }
      }
      if (acted) continue;
      if (!S.live) { const before = S.runId; planAgent(S, D); if (S.runId !== before || S.escalation) continue; }
      return D;
    }
    return derive(S);
  }

  function tick(S, how) { if (S.closed) return; S.tick++; if (S.live) endRun(S, how || 'ok'); settle(S); }
  function decide(S, n, approve, note) {
    delete S.waits[n];
    addEv(S, n, approve, approve ? 'approved' : 'rejected: ' + (note || 'not convinced'), 'owner');
    log(S, 'owner', `decided ${approve ? 'approve' : 'reject'} ${n}${approve ? '' : ` "${note || 'not convinced'}"`}`);
    settle(S);
  }
  function decideEscalation(S, approve) {
    log(S, 'owner', `decided ${approve ? 'approve' : 'reject'} escalation`);
    const esc = S.escalation; if (!esc) return; S.escalation = null;
    if (!approve) { S.closed = 'abandoned'; log(S, 'runtime', 'subject.closed abandoned'); return; }
    S.rework = 0; S.lastEscalationRun = S.runId; // approval resets rework and wait clocks
    if (esc.cause != null) S.handled.push({ seq: esc.cause, kind: esc.kind });
    for (const n of Object.keys(S.waits)) S.waits[n].tick = S.tick;
    settle(S);
  }
  function world(S, what) {
    const w = S.world;
    if (what === 'main') { w.base++; log(S, 'world', `observed base main b${w.base}`); }
    if (what === 'comment' && w.pr) { w.comments++; log(S, 'world', `observed pr-comments #${w.pr} · ${w.comments} open`); }
    if (what === 'resolve' && w.comments) { w.comments = 0; log(S, 'world', `observed pr-comments #${w.pr} · 0 open`); }
    if (what === 'merge' && w.pr) { w.merged = true; log(S, 'world', `observed pr-merged #${w.pr} · merged`); }
    if (what === 'wait') {
      const lim = S.graph.limits.wait;
      if (!lim) log(S, 'world', '3 days pass; this policy has no wait limit');
      else if (S.escalation) log(S, 'world', '3 days pass; the escalation itself has no wait limit');
      else {
        log(S, 'world', '3 days pass');
        const D = derive(S), n = S.graph.order.find(x => D[x].state === 'producing' && !(S.live && S.live.for === x));
        if (n) { const who = producerOf(S.graph.goals[n]) === 'approve' ? 'the owner' : 'the world'; escalate(S, `${n} waited ${lim} for ${who} (${D[n].why})`, null); }
      }
    }
    settle(S);
  }
  function migrate(S, overlayIds) {
    S.graph = flatten(S.policy, overlayIds);
    S.pinned = S.graph.hash;
    log(S, 'owner', `policy.migrated: graph ${S.graph.hash}; evidence kept, states derived again, crossed doors stay crossed`);
    settle(S);
  }

  const K = { FILES, POLICIES, OVERLAYS, LIMIT_MS, producerOf, deps, kindOf, viewFor, exprText, flatten, lineage, start, derive, settle, tick, decide, decideEscalation, world, migrate, versionsFor, product, currentEv, IMPLIED };
  if (typeof module !== 'undefined' && module.exports) module.exports = K; else root.GoalKernel = K;
})(typeof globalThis !== 'undefined' ? globalThis : this);
