/** The interfaces of vocabulary IO halves (`*.io.ts`): door effects, sensors. */
import type { Json, Versions } from "../schema/index.ts";
import type { SubjectContext } from "./context.ts";

/** A door crossing as the kernel asked for it (`cross_door`), or as a `door.requested` replays it. */
export interface DoorRequest {
  door: string;
  goal: string;
  key: string;
  params: Record<string, Json>;
  /** The goal's versions before the effect. */
  versions: Versions;
}

/** What `door.finished` records. `result.summary` is the one-line receipt; a failure has `result.error`. */
export interface DoorOutcome {
  ok: boolean;
  result: { summary?: string; error?: string; [k: string]: Json | undefined };
  versions: Versions;
}

export interface DoorEffect {
  /** Whether the effect already happened (SPEC §8 replay): what is there, as an outcome; undefined if not. */
  lookup(ctx: SubjectContext, req: DoorRequest): DoorOutcome | undefined;
  /** Do it. Throwing fails the door with the message. */
  effect(ctx: SubjectContext, req: DoorRequest): DoorOutcome;
}

/** The value a sensor reports, written as an `observed` entry when it changed. */
export interface Observation {
  sensor: string;
  key: string;
  value: Json;
}

/** A sensor reads the world for one subject; undefined when there is nothing to observe yet (no PR, no branch). */
export type Sensor = (ctx: SubjectContext) => Observation | undefined;
