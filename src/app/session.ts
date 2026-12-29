// The page's logic without the page: which parser to use, which splits to
// show, and how edited times become segments again. No DOM here, so all of
// it runs in the tests.

import type { MessageKey } from "../i18n";
import { parseFit } from "../parsers/fit";
import { parseGpx } from "../parsers/gpx";
import { parseTcx } from "../parsers/tcx";
import { splitsFromLaps, type LapSplits } from "../splits/laps";
import { splitsFromPace, type PaceSplits } from "../splits/pace";
import { DEFAULT_ASSUMPTIONS, PlanError, assumptionsFromTimes, makePlan } from "../plan";
import type { HeartRateSample } from "../timeline";
import { SEGMENTS_PER_KIND, raceOrder, type Activity, type Lap, type Plan, type Segment, type SegmentKind } from "../types";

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
  /**
   * "laps" when the lap presses were used, "sets" when the presses came from
   * the watch's interval (HIIT) mode, "pace" when the speed was used.
   */
  method: "laps" | "sets" | "pace";
  /** False when the method itself says the splits may be wrong. */
  confident: boolean;
  /** Texts that say what looks wrong with the presses. */
  reasons: MessageKey[];
  /** Positions in race order (0 to 15) of the times to check first. */
  check: number[];
}

/**
 * The 16 segments of the race. Laps are tried first, because a lap press is
 * the athlete's own mark. Pace is used when there are no usable laps, or when
 * the laps are doubtful and pace is not. Null when neither finds a race.
 */
export function findSplits(activity: Activity): FoundSplits | null {
  const laps = splitsFromLaps(activity);
  const fromLaps = laps && {
    segments: laps.segments,
    method: activity.lapSource === "sets" ? ("sets" as const) : ("laps" as const),
    confident: laps.confident,
    ...lapDoubts(laps),
  };
  if (fromLaps?.confident) return fromLaps;
  const pace = splitsFromPace(activity);
  if (pace && (pace.confident || !fromLaps)) {
    return { segments: pace.segments, method: "pace", confident: pace.confident, reasons: [], check: paceDoubts(pace) };
  }
  return fromLaps;
}

function position({ kind, index }: { kind: SegmentKind; index: number }): number {
  return 2 * (index - 1) + (kind === "run" ? 0 : 1);
}

/** Positions sorted, without repeats and inside the race. */
function positions(list: number[]): number[] {
  const last = raceOrder().length - 1;
  return [...new Set(list)].filter((i) => i >= 0 && i <= last).sort((a, b) => a - b);
}

function lapDoubts(laps: LapSplits): Pick<FoundSplits, "reasons" | "check"> {
  const reasons = new Set<MessageKey>();
  const check: number[] = [];
  for (const warning of laps.warnings) {
    if (warning.code === "missed-lap-press") {
      reasons.add("reasonMissedPress");
      // The boundary after this segment was estimated, so both sides are in doubt.
      check.push(position(warning.segment), position(warning.segment) + 1);
    } else if (warning.code === "extra-lap-press") {
      reasons.add("reasonExtraPress");
      check.push(position(warning.segment));
    } else if (warning.code === "impossible-time") {
      reasons.add("reasonImpossibleTime");
      check.push(position(warning.segment));
    } else if (warning.code === "odd-run") {
      reasons.add("reasonOddRun");
      // The time that is wrong came from a station next to the run, or went to it.
      check.push(position(warning.segment) - 1, position(warning.segment), position(warning.segment) + 1);
    } else if (warning.code === "long-station") {
      reasons.add("reasonLongStation");
      check.push(position(warning.segment));
    } else if (warning.code === "doubtful-end") {
      reasons.add("reasonDoubtfulEnd");
      check.push(raceOrder().length - 1);
    }
  }
  return { reasons: [...reasons], check: positions(check) };
}

function paceDoubts(pace: PaceSplits): number[] {
  return positions(
    pace.warnings.flatMap((warning) =>
      warning.code === "run-distance" ? [position(warning.segment)] : [warning.boundary - 1, warning.boundary],
    ),
  );
}

/** What the page shows after reading a file, whether or not it holds a race it can find. */
export interface RaceReading {
  /** Where the race starts, in seconds from the start of the activity. */
  start: number;
  /** 16 times in race order. All null when no race was found: the user types them. */
  seconds: Array<number | null>;
  /** "hand" when no race was found. */
  method: FoundSplits["method"] | "hand";
  confident: boolean;
  /** Texts that say what was missing or looks wrong. Empty when confident. */
  reasons: MessageKey[];
  /** Positions in race order of the times to check first. Empty when confident. */
  check: number[];
  /** The pieces between presses, to copy from. Empty when confident or when there is only one. */
  marks: Lap[];
  /** What to do next time, when a better file was possible. */
  tip: MessageKey | null;
  /** The heart rate of the whole file. Empty without one, or when no race was found: then nobody knows where it starts. */
  heartRate: HeartRateSample[];
}

/**
 * Reads the race from an activity. When no race is found, or the result is a
 * guess, it says what the file lacked, so the user can finish by hand.
 */
export function readRace(activity: Activity, format: FileFormat): RaceReading {
  const found = findSplits(activity);
  const base = found
    ? {
        start: found.segments[0]?.start ?? 0,
        seconds: durations(found.segments),
        method: found.method,
        heartRate: activity.points.flatMap(({ time, heartRate }) => (heartRate === undefined ? [] : [{ time, bpm: heartRate }])),
      }
    : { start: 0, seconds: raceOrder().map(() => null), method: "hand" as const, heartRate: [] };
  if (found?.confident) {
    return { ...base, confident: true, reasons: [], check: [], marks: [], tip: null };
  }
  // One lap is only the whole recording: nobody pressed the button.
  const noLaps = activity.lapSource === "sets" || activity.laps.length <= 1;
  const noDistance = !hasDistance(activity);
  const reasons: MessageKey[] = [];
  // GPX has no place for laps, so their absence says nothing about the watch.
  if (noLaps) reasons.push(format === "gpx" ? "reasonGpxNoLaps" : "reasonNoLaps");
  if (noDistance) reasons.push("reasonNoDistance");
  if (!found && !noLaps) reasons.push("reasonFewLaps");
  return {
    ...base,
    confident: false,
    reasons: [...reasons, ...(found?.reasons ?? [])],
    check: found?.check ?? [],
    marks: activity.laps.length > 1 ? activity.laps : [],
    tip: format === "gpx" ? "tipOtherFormat" : noLaps || noDistance ? "tipLapMode" : null,
  };
}

/** True when the distance grows at some point. Some modes write zero in every sample. */
function hasDistance(activity: Activity): boolean {
  let first: number | undefined;
  for (const { distance } of activity.points) {
    if (distance === undefined) continue;
    first ??= distance;
    if (distance > first) return true;
  }
  return false;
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

/** The settings that say how the plan shares out the target time. */
export type PlanSettings = Omit<PlanInputs, "target">;

/** Everything equal: what the plan uses until it knows the 16 times of a race. */
export const EQUAL_SETTINGS: Readonly<PlanSettings> = Object.freeze({
  runSharePercent: DEFAULT_ASSUMPTIONS.runShare * 100,
  runFadePercent: DEFAULT_ASSUMPTIONS.runFade * 100,
  stationWeights: DEFAULT_ASSUMPTIONS.stationWeights,
});

/**
 * The settings that keep the proportions of a race, from its 16 times in race
 * order. Null while a time is missing or cannot be used. They are exact: the
 * page shows them rounded, but a plan made from the rounded ones would move
 * each station by a second or two.
 */
export function settingsFromTimes(seconds: ReadonlyArray<number | null>): PlanSettings | null {
  if (seconds.length !== raceOrder().length || invalidDurations(seconds).length > 0) return null;
  const { runShare, runFade, stationWeights } = assumptionsFromTimes(seconds as number[]);
  // The limits of planFromInputs. Only times that no race has go past them.
  const runSharePercent = Math.min(99, Math.max(1, runShare * 100));
  return { runSharePercent, runFadePercent: runFade * 100, stationWeights };
}

/** The longest target finish time accepted: 4 hours. */
export const MAX_TARGET_SECONDS = 4 * 3600;

/** A field of the plan: one of the inputs, or the weight of a station from 1 to 8. */
export type PlanField = "target" | "runShare" | "runFade" | number;

/**
 * A plan from the user's inputs, or the key of the text that says what to fix
 * and the field to fix it in.
 */
export function planFromInputs(inputs: PlanInputs): { plan: Plan } | { error: MessageKey; field: PlanField } {
  const target = parseDuration(inputs.target);
  if (target === null || target <= 0 || target > MAX_TARGET_SECONDS) return { error: "errorTarget", field: "target" };
  const { runSharePercent, runFadePercent, stationWeights } = inputs;
  if (!(runSharePercent >= 1 && runSharePercent <= 99)) return { error: "errorPlan", field: "runShare" };
  if (!(runFadePercent >= -20 && runFadePercent <= 20)) return { error: "errorPlan", field: "runFade" };
  for (let station = 1; station <= SEGMENTS_PER_KIND; station++) {
    const weight = stationWeights[station - 1];
    if (weight === undefined || !Number.isFinite(weight) || weight <= 0) return { error: "errorPlan", field: station };
  }
  try {
    const plan = makePlan(target, {
      runShare: runSharePercent / 100,
      runFade: runFadePercent / 100,
      stationWeights,
    });
    // The card cannot show a target of an hour or more in one segment.
    const long = plan.targets.find((segment) => segment.seconds > MAX_SEGMENT_SECONDS);
    if (long) return { error: "errorPlanTooLong", field: long.kind === "run" ? "runShare" : long.index };
    return { plan };
  } catch (error) {
    if (error instanceof PlanError) return { error: "errorPlan", field: "runShare" };
    throw error;
  }
}
