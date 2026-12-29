// Says how well laps fit the segments of a race from their times alone. Used by
// laps.ts, which tries every line-up, and adds the distance when there is one.
//
// Method, in plain words:
// - The 8 runs of one athlete take similar times, a little slower as the race
//   goes on. Stations can take almost any time. So the runs are the pattern to
//   look for: every second piece lasts about as long as the others like it.
// - The typical run time is not known, so each value on a grid is tried, and
//   the value whose best line-up fits best wins.
// - Each guess has a probability: how likely a run is to be that much off the
//   typical time, how often a press is missed, how often there is an extra one.
//   The cost of a guess is minus its logarithm, so costs add up and the
//   cheapest line-up is the most likely one.
//
// The probabilities below are assumptions, not measurements of real athletes.

import { raceOrder, type Lap, type SegmentKind } from "../types";

/** How well laps fit segments. Lower is better. */
export interface LineUpCosts {
  /** Laps [k, k + q) covering segments [s, s + m), penalties included. */
  group: (k: number, q: number, s: number, m: number) => number;
  /** Lap k left out, before or after the race. */
  skipped: (k: number) => number;
}

/** No one has run 1 km in two minutes, so a shorter run means a wrong line-up. */
export const IMPOSSIBLE_RUN_SECONDS = 120;

/** No segment is shorter than this, so laps never cover more segments than they have seconds. */
export const SHORTEST_SEGMENT_SECONDS = 1;

const ASSUMED = {
  /** Each run is this share slower than the one before. */
  fatiguePerRun: 0.02,
  /** Spread of the runs around the typical time, as a share. */
  runSpread: 0.07,
  /** Share of runs that are far off, such as a walk or a stop to tie a shoe. */
  oddRuns: 0.02,
  oddRunSpread: 0.25,
  /** Middle and spread of station times. Wide on purpose. */
  stationSeconds: 240,
  stationSpread: 0.5,
  /** Middle and spread of warm-up and cool-down laps. */
  otherSeconds: 300,
  otherSpread: 1,
  /** Chance that a lap before or after the race exists. */
  skippedLap: 0.15,
  /** Chance that a press between two segments is missed. */
  missedPress: 0.05,
  /** Extra presses per second of race: about one race in five has one. */
  extraPressPerSecond: 0.2 / 5000,
  /** Chance that a press is doubled, and how close the second one comes. */
  doublePress: 0.02,
  doublePressSeconds: 15,
} as const;

/** Added to the cost of a run no one can do. Any line-up without one is cheaper. */
const IMPOSSIBLE = 50;

/** Typical run times to try, in seconds, 5% apart: about 2 to 15 minutes. */
const RUN_SECONDS_GRID: readonly number[] = Array.from({ length: 41 }, (_, i) => 125 * 1.05 ** i);

/** Expected time of run `index` (1 to 8) when a run in the middle of the race takes `typical`. */
export function expectedRunSeconds(typical: number, index: number): number {
  return typical * (1 + ASSUMED.fatiguePerRun * (index - 4.5));
}

const ROOT_2_PI = Math.sqrt(2 * Math.PI);

/** Density of a log-normal distribution: `middle` is its median and `spread` its spread as a share. */
function logNormal(x: number, middle: number, spread: number): number {
  if (x <= 0) return 0;
  const z = Math.log(x / middle) / spread;
  return Math.exp(-0.5 * z * z) / (x * spread * ROOT_2_PI);
}

function runDensity(seconds: number, expected: number): number {
  return (
    (1 - ASSUMED.oddRuns) * logNormal(seconds, expected, ASSUMED.runSpread) +
    ASSUMED.oddRuns * logNormal(seconds, expected, ASSUMED.oddRunSpread)
  );
}

/** Three-point average over a normal distribution (Gauss-Hermite). */
const SPREAD_POINTS = [
  { z: -Math.sqrt(3), weight: 1 / 6 },
  { z: 0, weight: 2 / 3 },
  { z: Math.sqrt(3), weight: 1 / 6 },
];

/** Density of the total time of neighbouring segments: `running` is the expected time of the runs together. */
function togetherDensity(seconds: number, runs: number, running: number, stations: number): number {
  if (stations === 0) return runDensity(seconds, running);
  // The sum of two stations is taken as one wider station.
  const middle = ASSUMED.stationSeconds * stations;
  const spread = ASSUMED.stationSpread / Math.sqrt(stations);
  if (runs === 0) return logNormal(seconds, middle, spread);
  const runSpread = ASSUMED.runSpread / Math.sqrt(runs);
  let density = 0;
  for (const { z, weight } of SPREAD_POINTS) density += weight * logNormal(seconds - running * (1 + runSpread * z), middle, spread);
  return density;
}

/** The cost of something with this probability: the less likely, the higher. */
export const cost = (probability: number) => -Math.log(Math.max(probability, 1e-30));

/** The costs of every line-up, one set for each typical run time worth trying. */
export function* timeCosts(laps: readonly Lap[]): Generator<LineUpCosts & { typicalRun: number }> {
  const order = raceOrder();
  const skipped = laps.map((lap) => cost(ASSUMED.skippedLap * logNormal(lap.end - lap.start, ASSUMED.otherSeconds, ASSUMED.otherSpread)));
  const missed = cost(ASSUMED.missedPress);

  // An extra press is anywhere in a segment, or right next to a real one.
  const doubled = cost(ASSUMED.extraPressPerSecond + ASSUMED.doublePress / ASSUMED.doublePressSeconds);
  const single = cost(ASSUMED.extraPressPerSecond);
  const extra = (k: number, q: number): number => {
    let total = 0;
    for (let i = k; i < k + q - 1; i++) {
      const gap = Math.min(laps[i]!.end - laps[k]!.start, laps[k + q - 1]!.end - laps[i]!.end);
      total += gap <= ASSUMED.doublePressSeconds ? doubled : single;
    }
    return total;
  };

  // The likeliest values go first, so that laps.ts can give up early on the rest.
  const seconds = laps.map((lap) => lap.end - lap.start).sort((a, b) => a - b);
  const middle = seconds[seconds.length >> 1]!;
  const far = (typicalRun: number) => Math.abs(Math.log(typicalRun / middle));
  for (const typicalRun of [...RUN_SECONDS_GRID].sort((a, b) => far(a) - far(b))) {
    const expected = order.map(({ kind, index }) => (kind === "run" ? expectedRunSeconds(typicalRun, index) : 0));
    yield {
      typicalRun,
      skipped: (k) => skipped[k]!,
      group: (k, q, s, m) => {
        const seconds = laps[k + q - 1]!.end - laps[k]!.start;
        if (seconds < m * SHORTEST_SEGMENT_SECONDS) return Infinity;
        let runs = 0;
        let running = 0;
        for (let i = s; i < s + m; i++) {
          if (expected[i] === 0) continue;
          runs++;
          running += expected[i]!;
        }
        const impossible = m === 1 && runs === 1 && seconds < IMPOSSIBLE_RUN_SECONDS ? IMPOSSIBLE : 0;
        return cost(togetherDensity(seconds, runs, running, m - runs)) + impossible + (m - 1) * missed + extra(k, q);
      },
    };
  }
}

/** Extra cost of a run whose time, once its boundaries are placed, is far from what was expected. */
export function unlikelyRunCost(seconds: number, index: number, typicalRun: number): number {
  const expected = expectedRunSeconds(typicalRun, index);
  const unlikely = cost(runDensity(seconds, expected)) - cost(runDensity(expected, expected));
  return Math.max(0, unlikely) + (seconds < IMPOSSIBLE_RUN_SECONDS ? IMPOSSIBLE : 0);
}

/** The typical run time of a race from the runs that have a time of their own. Null without any. */
export function typicalRunFrom(runs: ReadonlyArray<{ index: number; seconds: number }>): number | null {
  if (runs.length === 0) return null;
  const typical = runs.map(({ index, seconds }) => seconds / expectedRunSeconds(1, index)).sort((a, b) => a - b);
  const middle = typical.length >> 1;
  return typical.length % 2 ? typical[middle]! : (typical[middle - 1]! + typical[middle]!) / 2;
}

/**
 * Boundaries inside [start, end] from times alone: each run gets its expected
 * time and the stations share the rest.
 */
export function splitByTime(
  start: number,
  end: number,
  segments: ReadonlyArray<{ kind: SegmentKind; index: number }>,
  typicalRun: number,
): number[] {
  const runs = segments.map((s) => (s.kind === "run" ? expectedRunSeconds(typicalRun, s.index) : 0));
  const running = runs.reduce((a, b) => a + b, 0);
  const stations = segments.filter((s) => s.kind === "station").length;
  const rest = end - start - running;
  // When the runs alone would fill the piece, share it out in equal parts.
  const seconds = segments.map((s, i) => (rest <= 0 ? (end - start) / segments.length : s.kind === "run" ? runs[i]! : rest / stations));
  const times: number[] = [];
  let time = start;
  for (const s of seconds.slice(0, -1)) times.push((time += s));
  return times;
}
