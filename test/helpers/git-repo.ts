import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../../src/util/git.ts";

/** A repo on `main` with one commit containing `files`. */
export function initRepo(dir: string, files: Record<string, string>): void {
  git(["init", "-q", "-b", "main"], { cwd: dir });
  commitFiles(dir, files, "initial");
}

export function commitFiles(dir: string, files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  git(["add", "-A"], { cwd: dir });
  git(["commit", "-q", "-m", message], { cwd: dir });
  return git(["rev-parse", "HEAD"], { cwd: dir });
}
