/**
 * What every capability's tool policy shares (SPEC §10.3; NOTES, Rulings 2026-12-05, D9). Pure data.
 *
 * The doors list is denied to every capability, the builder's too, whatever its module says: outward effects are
 * doors' (SPEC §8), made by flaiwheel under a receipt. A deny rule matches only a command that starts with its
 * prefix, so this is a best-effort guard (SPEC §10.5): what holds is the runner (a snapshot without a remote, the
 * writer's subject folder, no credentials in a non-builder's env).
 */

/** The commands that would make an outward effect; the brief's Rules name them (SPEC §10.2). */
export const DOOR_COMMANDS = ["git push", "git remote", "gh", "curl", "wget", "ssh", "scp", "rsync", "nc"] as const;

/** Built-in tools that reach the network: in no capability's tools, and denied where the default set applies. */
export const WEB_TOOLS = ["WebFetch", "WebSearch"] as const;

/** The doors list as permission rules, denied to every run. */
export const DOORS_DENIED: readonly string[] = [...DOOR_COMMANDS.map((c) => `Bash(${c}:*)`), ...WEB_TOOLS];

/** The tools that write files: denied by path on the folders a run with them reads. */
export const WRITE_TOOLS = ["Edit", "Write", "NotebookEdit"] as const;

/** `flaiwheel`, called bare: every run's agent commands. */
export const FLAIWHEEL_BASH = "Bash(flaiwheel:*)";
