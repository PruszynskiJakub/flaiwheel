#!/usr/bin/env bun
/* Are a capability's parts independent? Enumerate every combination of the axes a capability bundles today and keep
   those the v1 invariants allow. See ../capability-axes.md.
   Run: bun docs/wiki/explorations/sim/capabilities.mjs */

// The axes, with the values the runtime and the kernel understand today (SPEC §5, §10.1, §10.3).
const AXES = {
  writes: ["none", "own-files", "worktree"], // what the run may change: nothing, its declared files in the subject folder, the branch
  sees: ["none", "snapshot", "worktree"], // its view of the repo: none (the issue only), a read-only clone, the subject's worktree
  shell: ["none", "read-only", "any"], // Bash: absent, read-only inspection plus `flaiwheel`, anything (bypass)
  product: ["code", "text", "findings", "outcome"], // the product kind its evidence carries (decision is split in two)
};

// The invariants. Each is a sentence the spec already says; none is new.
const RULES = [
  // SPEC §5: the code product is read from the branch, whoever moved it. A run that can move the branch makes code.
  ["writes worktree ⇔ product code", (c) => (c.writes === "worktree") === (c.product === "code")],
  // SPEC §5: a text product is the sha256 of its files; files nothing hashes are writes no evidence covers.
  ["writes own-files ⇔ product text", (c) => (c.writes === "own-files") === (c.product === "text")],
  // SPEC §10.1: two runs never share a runner; a run that does not write the branch reads a snapshot.
  ["sees worktree ⇔ writes worktree", (c) => (c.sees === "worktree") === (c.writes === "worktree")],
  // SPEC §5 views: a judge vouches for the diff, so it must read the code at the diff's head.
  ["product findings ⇒ sees snapshot", (c) => c.product !== "findings" || c.sees === "snapshot"],
  // SPEC §10.3: an allowed interpreter runs anything past every deny; only a run whose every write is accepted
  // (the builder, in its own worktree) may have it. A run that can write a file and run it writes anything.
  ["shell any ⇒ writes worktree", (c) => c.shell !== "any" || c.writes === "worktree"],
];

const TODAY = {
  builder: { writes: "worktree", sees: "worktree", shell: "any", product: "code" },
  writer: { writes: "own-files", sees: "snapshot", shell: "read-only", product: "text" },
  judge: { writes: "none", sees: "snapshot", shell: "read-only", product: "findings" },
  decider: { writes: "none", sees: "none", shell: "read-only", product: "outcome" },
};

const all = [];
for (const writes of AXES.writes)
  for (const sees of AXES.sees)
    for (const shell of AXES.shell) for (const product of AXES.product) all.push({ writes, sees, shell, product });

const broken = (c) => RULES.filter(([, ok]) => !ok(c)).map(([name]) => name);
const valid = all.filter((c) => broken(c).length === 0);
const key = (c) => `${c.product.padEnd(8)} writes ${c.writes.padEnd(9)} sees ${c.sees.padEnd(8)}`;
const nameOf = (c) => Object.entries(TODAY).find(([, t]) => t.product === c.product && t.writes === c.writes && t.sees === c.sees)?.[0];

console.log(`combinations: ${all.length}; valid under the ${RULES.length} rules: ${valid.length}\n`);

// Which rule kills the most: the coupling is in these sentences, not in the code.
console.log("refused by each rule (a combination can break several):");
for (const [name, ok] of RULES) console.log(`  ${String(all.filter((c) => !ok(c)).length).padStart(3)}  ${name}`);

// Group the valid ones by everything but shell: shell then reads as a knob that only narrows.
const shapes = new Map();
for (const c of valid) {
  const k = key(c);
  shapes.set(k, [...(shapes.get(k) ?? []), c.shell]);
}
console.log(`\nvalid shapes (shell aside): ${shapes.size} of ${AXES.writes.length * AXES.sees.length * AXES.product.length}`);
for (const [k, shells] of shapes) {
  const c = valid.find((v) => key(v) === k);
  const today = nameOf(c);
  console.log(`  ${k} shell ${shells.join("|").padEnd(19)} ${today ? `= ${today}` : "(no capability today)"}`);
}

// Does the product kind alone fix writes and sees? Then the grant is a function of the outcome, not an axis.
console.log("\nper product kind, the writes and sees it allows:");
for (const p of AXES.product) {
  const vs = valid.filter((c) => c.product === p);
  const w = [...new Set(vs.map((c) => c.writes))];
  const s = [...new Set(vs.map((c) => c.sees))];
  console.log(`  ${p.padEnd(8)} writes {${w.join(", ")}}  sees {${s.join(", ")}}${w.length === 1 && s.length === 1 ? "  (fixed by the product)" : ""}`);
}

// Today's four are each valid, and each sits at the widest shell its shape allows.
console.log("\ntoday's capabilities:");
for (const [n, c] of Object.entries(TODAY)) {
  const b = broken(c);
  console.log(`  ${n.padEnd(8)} ${b.length === 0 ? "valid" : `BROKEN: ${b.join("; ")}`}`);
}
