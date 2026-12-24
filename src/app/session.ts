// The page's logic without the page: which parser to use, which splits to
// show, and how edited times become segments again. No DOM here, so all of
// it runs in the tests.

import type { MessageKey } from "../i18n";
import { parseFit } from "../parsers/fit";
import { parseGpx } from "../parsers/gpx";
import { parseTcx } from "../parsers/tcx";
import { splitsFromLaps } from "../splits/laps";
import { splitsFromPace } from "../splits/pace";
import { PlanError, makePlan } from "../plan";
import { raceOrder, type Activity, type Plan, type Segment } from "../types";

export type FileFormat = "fit" | "tcx" | "gpx";

/**
 * The format of a file, from its content first and its name second, so a
 * file renamed by a phone or a mail app is still read. Null when unknown.
 */
export function detectFormat(name: string, file: ArrayBuffer): FileFormat | null {
  const bytes = new Uint8Array(file);
  // A FIT file has ".FIT" at bytes 8 to 11 of its header.
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(8, 12)) === ".FIT") return "fit";
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 4096));
  if (/<(\w+:)?TrainingCenterDatabase[\s>]/.test(head)) return "tcx";
  if (/<(\w+:)?gpx[\s>]/.test(head)) return "gpx";
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension === "fit" || extension === "tcx" || extension === "gpx" ? extension : null;
}

const PARSERS = { fit: parseFit, tcx: parseTcx, gpx: parseGpx } as const;

/** Reads a file in a known format. Throws the parser's ParseError. */
export function readActivity(format: FileFormat, file: ArrayBuffer): Activity {
  return PARSERS[format](file);
}

export interface FoundSplits {
  segments: Segment[];
  /** "laps" when the lap presses were used, "pace" when the speed was. */
  method: "laps" | "pace";
  /** False when the method itself says the splits may be wrong. */
  confident: boolean;
}

/**
 * The 16 segments of the race. Laps are tried first, because a lap press is
 * the athlete's own mark. Pace is used when there are no usable laps, or when
 * the laps are doubtful and pace is not. Null when neither finds a race.
 */
export function findSplits(activity: Activity): FoundSplits | null {
  const laps = splitsFromLaps(activity);
  if (laps?.confident) return { segments: laps.segments, method: "laps", confident: true };
  const pace = splitsFromPace(activity);
  if (pace?.confident || (pace && !laps)) return { segments: pace.segments, method: "pace", confident: pace.confident };
  if (laps) return { segments: laps.segments, method: "laps", confident: false };
  return null;
}

/** Each segment's duration in whole seconds. */
export function durations(segments: readonly Segment[]): number[] {
  return segments.map((segment) => Math.round(segment.end - segment.start));
}

/** Segments in race order, one after another from `start`, with these durations. */
export function segmentsFromDurations(start: number, seconds: readonly number[]): Segment[] {
  let time = start;
  return raceOrder().map(({ kind, index }, i) => {
    const segment = { kind, index, start: time, end: time + (seconds[i] ?? 0) };
    time = segment.end;
    return segment;
  });
}

/** The longest time one segment may have. The card's columns are sized for under an hour. */
export const MAX_SEGMENT_SECONDS = 3599;

/**
 * Reads "m:ss" or "h:mm:ss" (or whole minutes, "85") into seconds.
 * Null when the text is not a time.
 */
export function parseDuration(text: string): number | null {
  const parts = text.trim().replace(/[.,]/g, ":").split(":");
  if (parts.length < 1 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const numbers = parts.map(Number);
  if (numbers.length === 1) return (numbers[0] as number) * 60;
  const [last, middle] = [numbers[numbers.length - 1] as number, numbers[numbers.length - 2] as number];
  if (last >= 60) return null;
  if (numbers.length === 2) return middle * 60 + last;
  if (middle >= 60) return null;
  return (numbers[0] as number) * 3600 + middle * 60 + last;
}

/** Indexes of the durations a card cannot show: missing, negative or an hour or more. */
export function invalidDurations(seconds: ReadonlyArray<number | null>): number[] {
  const bad: number[] = [];
  seconds.forEach((value, i) => {
    if (value === null || !Number.isFinite(value) || value < 0 || value > MAX_SEGMENT_SECONDS) bad.push(i);
  });
  return bad;
}

/** A target finish time from a real one: rounded down to the minute. */
export function suggestedTarget(finishSeconds: number): number {
  return Math.max(60, Math.floor(finishSeconds / 60) * 60);
}

/** What the user typed for the plan. Percentages are numbers such as 50 for 50%. */
export interface PlanInputs {
  target: string;
  runSharePercent: number;
  runFadePercent: number;
  stationWeights: number[];
}

/** The longest target finish time accepted: 4 hours. */
export const MAX_TARGET_SECONDS = 4 * 3600;

/** A plan from the user's inputs, or the key of the text that says what to fix. */
export function planFromInputs(inputs: PlanInputs): { plan: Plan } | { error: MessageKey } {
  const target = parseDuration(inputs.target);
  if (target === null || target <= 0 || target > MAX_TARGET_SECONDS) return { error: "errorTarget" };
  const { runSharePercent, runFadePercent, stationWeights } = inputs;
  if (
    !(runSharePercent >= 1 && runSharePercent <= 99) ||
    !(runFadePercent >= -20 && runFadePercent <= 20) ||
    stationWeights.length !== 8 ||
    !stationWeights.every((weight) => Number.isFinite(weight) && weight > 0)
  ) {
    return { error: "errorPlan" };
  }
  try {
    const plan = makePlan(target, {
      runShare: runSharePercent / 100,
      runFade: runFadePercent / 100,
      stationWeights,
    });
    // The card cannot show a target of an hour or more in one segment.
    if (plan.targets.some((segment) => segment.seconds > MAX_SEGMENT_SECONDS)) return { error: "errorPlan" };
    return { plan };
  } catch (error) {
    if (error instanceof PlanError) return { error: "errorPlan" };
    throw error;
  }
}
