// Says from the heart rate whether a lap belongs to the race. Used by laps.ts,
// next to the times of lap-times.ts and the distance.
//
// Method, in plain words:
// - During a race the heart rate stays about as high from the first run to the
//   last station. In a warm-up or a cool-down it is lower, and once the
//   athlete stops it falls within a minute or two.
// - So the heart rate of each lap is compared with the middle one of the whole
//   recording. A lap as high as the rest is unlikely to be outside the race,
//   and a lap much lower is unlikely to be part of it.
// - This decides most often at the end. A press by mistake during the last
//   station and a press at the finish followed by standing still give the same
//   laps and the same distance, but not the same heart rate.
//
// Short laps say little: the heart rate takes about a minute to follow the
// effort, up or down. A file without heart rate, or with one that never moves,
// gives no cost at all.
//
// The numbers below are assumptions, not measurements of real athletes.

import type { Lap, Point } from "../types";
import { cost } from "./lap-times";

/** What the heart rate says about lap k. The costs are added to those of a line-up and are never negative. */
export interface HeartRateCosts {
  /** Lap k left out, before or after the race. */
  outside: (k: number) => number;
  /** Lap k used in the race. */
  inside: (k: number) => number;
  /** True when the heart rate of lap k says clearly that it is not part of the race. */
  resting: (k: number) => boolean;
}

const ASSUMED = {
  /** Heart rate of a lap of the race, as a share of the middle one: middle and spread. */
  race: 1,
  raceSpread: 0.06,
  /** The same for a warm-up, a cool-down or a rest, once the heart rate has come down. */
  rest: 0.72,
  restSpread: 0.09,
  /** Time to come down about two thirds of the way. */
  recoverySeconds: 60,
  /** Share of laps that do not follow this, for example because the sensor slipped, and their spread. */
  odd: 0.02,
  oddSpread: 0.2,
} as const;

/** The heart rate at the start of a lap still belongs to the lap before. Half of the lap is left out if it is shorter than two of these. */
const SETTLING_SECONDS = 60;
/** The first run starts from rest, so a low heart rate needs longer to say that a lap is no race. */
const MIN_INSIDE_SECONDS = 150;
/** Fewer readings than this in a lap say nothing. */
const MIN_READINGS = 3;
/** A lap is clearly at rest when that fits better than racing by this much: about 7 times as likely. */
const CLEARLY_RESTING = 2;
/** A sensor whose highest reading is less than this share above the lowest is stuck. */
const MIN_RANGE = 0.1;

export function heartRateCosts(laps: readonly Lap[], points: readonly Point[]): HeartRateCosts {
  const readings = points.filter((p): p is Point & { heartRate: number } => p.heartRate !== undefined && p.heartRate > 0);
  const sorted = readings.map((p) => p.heartRate).sort((a, b) => a - b);
  const stuck = sorted.length === 0 || sorted.at(-1)! < (1 + MIN_RANGE) * sorted[0]!;
  const usual = middleOf(sorted);
  const against = laps.map(({ start, end }) => {
    const seconds = end - start;
    const from = start + Math.min(SETTLING_SECONDS, seconds / 2);
    const settled = readings.filter((p) => p.time >= from && p.time <= end).map((p) => p.heartRate);
    if (stuck || settled.length < MIN_READINGS) return { outside: 0, inside: 0, resting: false };
    const share = middleOf(settled) / usual;
    // After a few seconds of rest nobody's heart rate is down yet, so a high one says little.
    const rest = 1 - (1 - ASSUMED.rest) * (1 - Math.exp(-((from + end) / 2 - start) / ASSUMED.recoverySeconds));
    // How much better one explanation fits than the other. Only the worse one gets a cost.
    const difference = cost(density(share, rest, ASSUMED.restSpread)) - cost(density(share, ASSUMED.race, ASSUMED.raceSpread));
    return {
      outside: Math.max(0, difference),
      inside: seconds < MIN_INSIDE_SECONDS ? 0 : Math.max(0, -difference),
      resting: difference <= -CLEARLY_RESTING,
    };
  });
  return { outside: (k) => against[k]!.outside, inside: (k) => against[k]!.inside, resting: (k) => against[k]!.resting };
}

function density(share: number, middle: number, spread: number): number {
  const normal = (s: number) => Math.exp(-0.5 * ((share - middle) / s) ** 2) / s;
  return (1 - ASSUMED.odd) * normal(spread) + ASSUMED.odd * normal(ASSUMED.oddSpread);
}

function middleOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? NaN;
}
