export type Clock = () => Date;

/** The runtime's clock: `FLAIWHEEL_NOW` (an ISO time) when set, else the system clock (SPEC §15). */
export function envClock(env: Record<string, string | undefined> = process.env): Clock {
  return () => {
    const fixed = env.FLAIWHEEL_NOW;
    if (fixed === undefined || fixed === "") return new Date();
    const d = new Date(fixed);
    if (Number.isNaN(d.getTime())) throw new Error(`FLAIWHEEL_NOW is not an ISO time: ${JSON.stringify(fixed)}`);
    return d;
  };
}

/** A clock fixed at one time, for tests. */
export function fixedClock(iso: string): Clock {
  const d = new Date(iso);
  return () => new Date(d.getTime());
}
