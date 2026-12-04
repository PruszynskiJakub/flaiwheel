#!/usr/bin/env bun
/** flaiwheel CLI. Chunk 1: a stub that prints usage. A check's code is refused every command (SPEC §10.5). */
import { callerOf, checkRefusal } from "./runtime/authority.ts";

export const USAGE = `usage: flaiwheel <command> [args]

owner:  tick | watch | status [<subject>] | journal <subject>
        approve <subject> <goal> [--note] | reject <subject> <goal> --note | answer <subject> <text>
        policy explain|match|check|migrate ...
agent:  brief | status | news | why <goal> | check <name> | finding <title> [--blocking]
        resolve <fid> | outcome <outcome> --note | ask <question> | end ok|waiting|stuck
world:  world merge|comment|resolve|push-base ...
`;

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "help" || args[0] === "--help") {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  if (callerOf(process.env).kind === "check") {
    process.stderr.write(`${checkRefusal(args[0]!)}\n`);
    process.exit(3);
  }
  process.stderr.write(`unknown command: ${args[0]}\n${USAGE}`);
  process.exit(2);
}
