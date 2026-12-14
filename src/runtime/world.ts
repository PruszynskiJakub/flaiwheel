/**
 * World commands (SPEC §11), for tests and the local forge only: they change the forge or the remote, never a
 * journal. The runtime's world reads see the change on the next tick and write it as `world`. On a home whose forge
 * is github they are refused (exit 3, nothing done): there the world is GitHub (ruling R12).
 */
import { LocalForge } from "../adapters/forge-local.ts";
import type { RepoContext } from "./context.ts";
import { failed, ok, refused, type CommandResult } from "./owner.ts";

export const WORLD_ON_GITHUB = "refused: world commands are for the local forge; on GitHub the world is GitHub";

export const WORLD_USAGE = "usage: flaiwheel world merge <pr> | comment <pr> <text> | resolve <pr> <comment> | ci <pr> <name> pending|passed|failed | push-base <file> <content>";

function prNumber(arg: string | undefined): number | undefined {
  return arg && /^[1-9][0-9]*$/.test(arg) ? Number(arg) : undefined;
}

export function worldCommand(ctx: RepoContext, args: string[]): CommandResult {
  if (ctx.config.forge.kind !== "local") return refused(WORLD_ON_GITHUB);
  const [sub, a, ...rest] = args;
  try {
    switch (sub) {
      case "merge": {
        const n = prNumber(a);
        if (n === undefined || rest.length > 0) break;
        ctx.forge.merge(n);
        return ok(`merged PR #${n}`);
      }
      case "comment": {
        const n = prNumber(a);
        const text = rest.join(" ");
        if (n === undefined || !text) break;
        const c = ctx.forge.comment(n, text);
        return ok(`commented ${c.id} on PR #${n}`);
      }
      case "resolve": {
        const n = prNumber(a);
        if (n === undefined || rest.length !== 1) break;
        ctx.forge.resolve(n, rest[0]!);
        return ok(`resolved ${rest[0]} on PR #${n}`);
      }
      case "ci": {
        // a CI result at the PR branch's current head on the remote (ruling C8); a push leaves the new head with none
        const n = prNumber(a);
        const [name, state] = rest;
        if (n === undefined || rest.length !== 2 || !name || (state !== "pending" && state !== "passed" && state !== "failed")) break;
        if (!(ctx.forge instanceof LocalForge)) return refused(WORLD_ON_GITHUB);
        const pr = ctx.forge.get(n);
        const head = ctx.remote.head(pr.branch);
        if (!head) return failed(`PR #${n}'s branch ${pr.branch} is not on the remote`);
        ctx.forge.recordCi(n, { head, name, state });
        return ok(`ci ${name} ${state} on PR #${n} at ${head.slice(0, 12)}`);
      }
      case "push-base": {
        if (!a || rest.length !== 1) break;
        const content = rest[0]!.endsWith("\n") ? rest[0]! : `${rest[0]}\n`;
        const sha = ctx.remote.commitOnBase(ctx.config.base, { [a]: content }, `push ${a}`);
        return ok(`pushed ${sha} to ${ctx.config.base}`);
      }
    }
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
  return failed(WORLD_USAGE, 2);
}
