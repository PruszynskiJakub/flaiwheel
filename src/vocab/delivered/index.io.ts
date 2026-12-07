/**
 * What an agent goal delivers, IO half (SPEC §5, §10.1): the named files read from `$FLAIWHEEL_OUT`
 * (`<state>/runs/<run>/out/`), each file's sha256, and a goal's one text version over its files in order (one file:
 * its bytes' sha256; several: the sha256 of `<name>\n<length>\n<bytes>` for each).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../../util/hash.ts";

/** Each named file's bytes; undefined when it is missing (or not a regular file). */
export function readDelivered(outDir: string, names: readonly string[]): Record<string, Uint8Array | undefined> {
  const out: Record<string, Uint8Array | undefined> = {};
  for (const name of names) {
    const p = join(outDir, name);
    out[name] = existsSync(p) && statSync(p).isFile() ? new Uint8Array(readFileSync(p)) : undefined;
  }
  return out;
}

/** Lower-case hex sha256 of bytes. */
export function sha256Hex(b: Uint8Array): string {
  return sha256(b);
}

/** A goal's text version (SPEC §5): one sha256 over its files in order. */
export function textHash(files: ReadonlyArray<readonly [name: string, bytes: Uint8Array]>): string {
  if (files.length === 1) return sha256(files[0]![1]);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, bytes] of files) parts.push(enc.encode(`${name}\n${bytes.length}\n`), bytes);
  return sha256(Buffer.concat(parts));
}
