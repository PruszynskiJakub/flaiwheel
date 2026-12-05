/**
 * The Bash guard of a non-builder claude run (live run 1, B2): a Claude Code `PreToolUse` hook, passed with
 * `--settings` (which `--restricted` still reads), that refuses every Bash command that is not `flaiwheel …`.
 *
 * `--allowedTools Bash(flaiwheel:*)` alone is not a boundary: in the default permission mode Claude Code also runs,
 * unasked, commands it classifies as read-only (`git log`, `git diff`, `cat`), and `git diff --output=<file>` writes
 * a file. The hook sees every Bash call before it runs and refuses (exit 2, the reason on stderr, which Claude reads)
 * anything but one or more plain `flaiwheel` commands: no other program, no redirection (but `2>&1` and `>&2`,
 * which only join the command's own output streams), no command substitution, no subshell, no variable assignment
 * in front.
 *
 * `flaiwheelOnly` is pure and unit-tested; run as a script (`bun bash-guard.ts`) it reads the hook's JSON on stdin.
 * Any error while deciding refuses: a hook that exits 1 would let the command through.
 */

export type Verdict = { ok: true } | { ok: false; reason: string };

/** Whether a Bash command line is only `flaiwheel` commands, by a small POSIX-shell lexer. */
export function flaiwheelOnly(command: string): Verdict {
  const segments: string[][] = [[]];
  let word: string | undefined;
  let wordQuoted = false; // the word has a quoted or escaped part (`"2">&1` is not the fd 2)
  const endWord = () => {
    if (word !== undefined) segments[segments.length - 1]!.push(word);
    word = undefined;
    wordQuoted = false;
  };
  const add = (c: string, quoted = false) => {
    word = (word ?? "") + c;
    if (quoted) wordQuoted = true;
  };
  let i = 0;
  const n = command.length;
  while (i < n) {
    const c = command[i]!;
    if (c === "\\") {
      if (i + 1 < n && command[i + 1] !== "\n") add(command[i + 1]!, true);
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return { ok: false, reason: "an unclosed quote" };
      add(command.slice(i + 1, end), true);
      i = end + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let text = "";
      for (; j < n && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === "`" || (d === "$" && command[j + 1] === "(")) return { ok: false, reason: "command substitution" };
        if (d === "\\" && j + 1 < n && '$`"\\\n'.includes(command[j + 1]!)) {
          j++;
          if (command[j] !== "\n") text += command[j];
          continue;
        }
        text += d;
      }
      if (j >= n) return { ok: false, reason: "an unclosed quote" };
      add(text, true);
      i = j + 1;
      continue;
    }
    if (c === "`" || (c === "$" && command[i + 1] === "(")) return { ok: false, reason: "command substitution" };
    if (c === ">" || c === "<") {
      // `2>&1` and `>&2` only join or swap the command's own output streams (live run 2: agents add them by habit)
      const delimited = (at: number) => at >= n || " \t\r\n;&|".includes(command[at]!);
      if (word === "2" && !wordQuoted && command.startsWith(">&1", i) && delimited(i + 3)) {
        word = undefined;
        i += 3;
        continue;
      }
      if (word === undefined && command.startsWith(">&2", i) && delimited(i + 3)) {
        i += 3;
        continue;
      }
      return { ok: false, reason: "a redirection" };
    }
    if (c === "(" || c === ")") return { ok: false, reason: "a subshell" };
    if (c === ";" || c === "&" || c === "|" || c === "\n") {
      endWord();
      if (segments[segments.length - 1]!.length > 0) segments.push([]);
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      endWord();
      i++;
      continue;
    }
    add(c);
    i++;
  }
  endWord();
  const commands = segments.filter((s) => s.length > 0);
  if (commands.length === 0) return { ok: false, reason: "an empty command" };
  for (const s of commands) if (s[0] !== "flaiwheel") return { ok: false, reason: `\`${s[0]}\` is not flaiwheel` };
  return { ok: true };
}

/** The hook's decision for its stdin JSON (`{ tool_name, tool_input: { command } }`); exit code and stderr. */
export function guardHook(input: string): { code: 0 | 2; stderr: string } {
  try {
    const event = JSON.parse(input) as { tool_name?: unknown; tool_input?: { command?: unknown } };
    if (event.tool_name !== "Bash") return { code: 0, stderr: "" };
    const command = event.tool_input?.command;
    if (typeof command !== "string") return refuse("no command");
    const v = flaiwheelOnly(command);
    return v.ok ? { code: 0, stderr: "" } : refuse(v.reason);
  } catch (err) {
    return refuse(`the hook could not read its input (${err instanceof Error ? err.message : String(err)})`);
  }
}

function refuse(reason: string): { code: 2; stderr: string } {
  return {
    code: 2,
    stderr: `refused: ${reason}.${reason === "command substitution" ? " Put text with backticks in single quotes: flaiwheel finding 'the \`x\` flag is unchecked'." : ""} Bash runs \`flaiwheel\` commands only in this run (no git, cat, cd or other programs, no redirection but 2>&1 and >&2); read files with the Read, Glob and Grep tools.\n`,
  };
}

if (import.meta.main) {
  let code: 0 | 2 = 2;
  try {
    const r = guardHook(await Bun.stdin.text());
    if (r.stderr) process.stderr.write(r.stderr);
    code = r.code;
  } catch {
    process.stderr.write("refused: the Bash guard failed\n");
  }
  process.exit(code);
}
