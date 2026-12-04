/** The head seq was not the one the writer decided on: re-read and decide again. */
export class JournalConflict extends Error {
  constructor(
    readonly subject: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`journal ${subject}: expected head ${expected}, found ${actual}`);
    this.name = "JournalConflict";
  }
}

/** A line on disk fails validation. */
export class JournalCorrupt extends Error {
  constructor(
    readonly subject: string,
    readonly seq: number,
    readonly reason: string,
  ) {
    super(`journal ${subject} is corrupt at seq ${seq}: ${reason}`);
    this.name = "JournalCorrupt";
  }
}

/** The lock stayed taken through every retry. A left-behind lock is never removed automatically. */
export class JournalLocked extends Error {
  constructor(
    readonly subject: string,
    readonly lockPath: string,
  ) {
    super(`journal ${subject} is locked (${lockPath}); if no flaiwheel process is running, remove the lock file`);
    this.name = "JournalLocked";
  }
}

/** An entry failed validation on write; nothing was written. */
export class JournalInvalid extends Error {
  constructor(
    readonly subject: string,
    readonly reason: string,
  ) {
    super(`journal ${subject}: refused an invalid entry: ${reason}`);
    this.name = "JournalInvalid";
  }
}
