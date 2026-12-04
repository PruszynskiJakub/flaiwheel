/**
 * World commands (SPEC §11), for tests and the local forge only: they change the forge or the remote, never a
 * journal. The runtime's sensors see the change on the next tick and write it as `world`.
 */
import { forge, remote, type RepoContext } from "./context.ts";
import { failed, ok, type CommandResult } from "./owner.ts";

export const WORLD_USAGE = "usage: flaiwheel world merge <pr> | comment <pr> <text> | resolve <pr> <comment> | push-base <file> <content>";

function prNumber(arg: string | undefined): number | undefined {
  return arg && /^[1-9][0-9]*$/.test(arg) ? Number(arg) : undefined;
}

export function worldCommand(ctx: RepoContext, args: string[]): CommandResult {
  const [sub, a, ...rest] = args;
  try {
    switch (sub) {
      case "merge": {
        const n = prNumber(a);
        if (n === undefined || rest.length > 0) break;
        forge(ctx).merge(n);
        return ok(`merged PR #${n}`);
      }
      case "comment": {
        const n = prNumber(a);
        const text = rest.join(" ");
        if (n === undefined || !text) break;
        const c = forge(ctx).comment(n, text);
        return ok(`commented ${c.id} on PR #${n}`);
      }
      case "resolve": {
        const n = prNumber(a);
        if (n === undefined || rest.length !== 1) break;
        forge(ctx).resolve(n, rest[0]!);
        return ok(`resolved ${rest[0]} on PR #${n}`);
      }
      case "push-base": {
        if (!a || rest.length !== 1) break;
        const content = rest[0]!.endsWith("\n") ? rest[0]! : `${rest[0]}\n`;
        const sha = remote(ctx).commitOnBase(ctx.config.base, { [a]: content }, `push ${a}`);
        return ok(`pushed ${sha} to ${ctx.config.base}`);
      }
    }
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
  return failed(WORLD_USAGE, 2);
}
