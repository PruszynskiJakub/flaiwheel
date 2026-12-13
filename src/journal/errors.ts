/** The head seq was not the one the writer decided on: re-read and decide again. */
export class JournalConflict extends Error {
  constructor(
    readonly issue: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`journal ${issue}: expected head ${expected}, found ${actual}`);
    this.name = "JournalConflict";
  }
}

/** A line on disk fails validation. */
export class JournalCorrupt extends Error {
  constructor(
    readonly issue: string,
    readonly seq: number,
    readonly reason: string,
  ) {
    super(`journal ${issue} is corrupt at seq ${seq}: ${reason}`);
    this.name = "JournalCorrupt";
  }
}

/** A journal written by flaiwheel before the goal syntax (envelope `v: 1`): refused on read (SPEC §6). */
export class JournalTooOld extends Error {
  constructor(
    readonly issue: string,
    readonly v: number,
  ) {
    super(`journal written by an older flaiwheel (v${v}): finish or abandon its issues before upgrading`);
    this.name = "JournalTooOld";
  }
}

/** The lock stayed taken through every retry. A left-behind lock is never removed automatically. */
export class JournalLocked extends Error {
  constructor(
    readonly issue: string,
    readonly lockPath: string,
  ) {
    super(`journal ${issue} is locked (${lockPath}); if no flaiwheel process is running, remove the lock file`);
    this.name = "JournalLocked";
  }
}

/** An entry failed validation on write; nothing was written. */
export class JournalInvalid extends Error {
  constructor(
    readonly issue: string,
    readonly reason: string,
  ) {
    super(`journal ${issue}: refused an invalid entry: ${reason}`);
    this.name = "JournalInvalid";
  }
}
