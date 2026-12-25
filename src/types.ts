// Shared types. Every parser, split finder and plan is built on these.
// All times are in seconds from the start of the activity.

/** One recorded sample from the watch. Only `time` is always present. */
export interface Point {
  /** Seconds from the start of the activity. */
  time: number;
  /** Cumulative distance in metres. */
  distance?: number;
  /** Heart rate in beats per minute. */
  heartRate?: number;
  /** Latitude in degrees. */
  latitude?: number;
  /** Longitude in degrees. */
  longitude?: number;
}

/** A lap pressed on the watch. */
export interface Lap {
  /** Seconds from the start of the activity. */
  start: number;
  /** Seconds from the start of the activity. */
  end: number;
}

/** What a parser returns from a watch file. */
export interface Activity {
  /** Samples sorted by time. */
  points: Point[];
  /** Laps sorted by start time. Empty when the file has none. */
  laps: Lap[];
  /**
   * "sets" when the file had no usable laps and these come from the sets and
   * splits of the watch's HIIT mode. Absent when they are the file's own laps.
   */
  lapSource?: "sets";
}

export type SegmentKind = "run" | "station";

/** One of the 16 parts of a race: 8 runs and 8 stations, alternating. */
export interface Segment {
  kind: SegmentKind;
  /** 1 to 8. */
  index: number;
  /** Seconds from the start of the activity. */
  start: number;
  /** Seconds from the start of the activity. */
  end: number;
}

/** The target for one segment of a plan. */
export interface SegmentTarget {
  kind: SegmentKind;
  /** 1 to 8. */
  index: number;
  /** Target duration in seconds. */
  seconds: number;
}

/** A pacing plan: a target for each segment, plus the assumptions behind it. */
export interface Plan {
  /** Target finish time in seconds. */
  finishSeconds: number;
  /** 16 targets in race order. */
  targets: SegmentTarget[];
  /** Named assumptions the user can change, such as a share of time per segment. */
  assumptions: Record<string, number>;
}

/** Thrown by a parser when a file cannot be read. The message is shown to the user. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}

/** Every file parser has this shape. It throws a ParseError for an invalid file. */
export type Parser = (file: ArrayBuffer) => Activity;

/** Number of runs and of stations in a race. */
export const SEGMENTS_PER_KIND = 8;

/** The 16 segments of a race in order (run 1, station 1, run 2, ...), without times. */
export function raceOrder(): Array<{ kind: SegmentKind; index: number }> {
  const order: Array<{ kind: SegmentKind; index: number }> = [];
  for (let index = 1; index <= SEGMENTS_PER_KIND; index++) {
    order.push({ kind: "run", index }, { kind: "station", index });
  }
  return order;
}
