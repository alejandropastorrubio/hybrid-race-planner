// Finds the 8 runs and 8 stations of a race from pace alone, for files
// without laps (or whose laps are not usable).
//
// Method, in plain words:
// - When the file's distance is only the sum of raw GPS steps (a GPX file),
//   positions are first averaged over 15 seconds. Otherwise GPS noise while
//   standing at a station looks like slow movement. A watch's own distance
//   is used as it is.
// - The distance is read every 5 seconds, which gives a speed for each
//   5-second step. A step is "fast" above a threshold set at half the
//   athlete's own high speed (the 90th percentile of all steps), so slow and
//   fast athletes both work.
// - The race is cut into 16 pieces in race order, with free time allowed
//   before the first run (warm-up, waiting at the start) and after the last
//   station (cool-down). Each cut has a cost:
//   - a run pays for every metre it falls short of the threshold speed, and
//     for how far its distance is from the typical run distance;
//   - a station pays for every metre it goes faster than the threshold;
//   - time after the race pays for slow steps, like a run, so standing time
//     after the finish stays in the last station instead of being dropped.
//   All costs are in metres, so they add up. Dynamic programming finds the
//   cheapest cut.
// - The typical run distance starts at 1000 m. After the first pass it is
//   set to the median distance the watch measured for the 8 runs, and the cut
//   is made again, so a watch that measures 950 m per run still works.
// - It is not sure, and says so, when a run's distance is far from the
//   typical one, or when a boundary has no clear change of pace around it.
//
// It returns null when the file has no distance or is too short for a race.
// Errors against the synthetic files: npx vitest run tests/splits-pace.test.ts

import { raceOrder, type Activity, type Segment, type SegmentKind } from "../types";

/** Something the user may want to check, as a code the interface can translate. */
export type PaceWarning =
  /** The run's distance is far from the typical run distance. */
  | { code: "run-distance"; segment: { kind: SegmentKind; index: number }; metres: number }
  /**
   * No clear change of pace at this boundary. 0 is the race start, 16 the
   * race end, and i is the boundary between the i-th and (i+1)-th segment.
   */
  | { code: "unclear-boundary"; boundary: number };

export interface PaceSplits {
  /** The 16 segments in race order. */
  segments: Segment[];
  /** The distance the run costs were measured against, in metres. */
  runMetres: number;
  warnings: PaceWarning[];
  /** True when there are no warnings. */
  confident: boolean;
}

/** Seconds between the distance readings the method uses. */
export const STEP_SECONDS = 5;
const NOMINAL_RUN_METRES = 1000;
/** The fast/slow threshold as a share of the 90th percentile speed. */
const THRESHOLD_SHARE = 0.5;
/** Steps on each side averaged when positions are smoothed. */
const SMOOTHING_STEPS = 1;
/** Recorded distance within this share of the raw position sum is taken as computed from raw GPS. */
const RAW_GPS_SHARE = 0.01;
/** Shortest and longest allowed pieces, in seconds. */
const RUN_SECONDS = { min: 90, max: 1200 };
const STATION_SECONDS = { min: 20, max: 1800 };
/** A run further than this share from the typical distance gets a warning. */
const RUN_DISTANCE_TOLERANCE = 0.15;
/** Seconds of each side looked at to judge a boundary. */
const CONTRAST_SECONDS = 30;
/** A boundary is clear when the run side is this many times faster than the station side. */
const CONTRAST_RATIO = 1.5;
/** Longest activity handled, in seconds (10 hours). */
const MAX_SECONDS = 10 * 3600;

export function splitsFromPace(activity: Activity): PaceSplits | null {
  const source = distanceSource(activity);
  if (!source) return null;
  const { start, duration } = source;
  if (duration > MAX_SECONDS) return null;
  const steps = Math.floor(duration / STEP_SECONDS);
  const minimumSeconds = 8 * (RUN_SECONDS.min + STATION_SECONDS.min);
  if (steps * STEP_SECONDS < minimumSeconds) return null;

  const distance = source.grid(steps);
  const speed = new Float64Array(steps);
  for (let k = 0; k < steps; k++) speed[k] = ((distance[k + 1] as number) - (distance[k] as number)) / STEP_SECONDS;

  const high = percentile(speed, 0.9);
  if (!(high > 0)) return null;
  const threshold = THRESHOLD_SHARE * high;

  const slowMetres = new Float64Array(steps + 1);
  const fastMetres = new Float64Array(steps + 1);
  for (let k = 0; k < steps; k++) {
    const v = speed[k] as number;
    slowMetres[k + 1] = (slowMetres[k] as number) + Math.max(0, threshold - v) * STEP_SECONDS;
    fastMetres[k + 1] = (fastMetres[k] as number) + Math.max(0, v - threshold) * STEP_SECONDS;
  }
  const grid = { steps, distance, slowMetres, fastMetres };

  let runMetres = NOMINAL_RUN_METRES;
  let cuts = bestCuts(grid, runMetres);
  if (!cuts) return null;
  const measured = runDistances(cuts, distance);
  const median = percentile(Float64Array.from(measured), 0.5);
  if (median > 0.7 * NOMINAL_RUN_METRES && median < 1.3 * NOMINAL_RUN_METRES) {
    runMetres = median;
    cuts = bestCuts(grid, runMetres) ?? cuts;
  }

  const order = raceOrder();
  const segments: Segment[] = order.map((segment, i) => ({
    ...segment,
    start: start + (cuts[i] as number) * STEP_SECONDS,
    end: start + (cuts[i + 1] as number) * STEP_SECONDS,
  }));

  const warnings: PaceWarning[] = [];
  runDistances(cuts, distance).forEach((metres, i) => {
    if (Math.abs(metres - runMetres) > RUN_DISTANCE_TOLERANCE * runMetres) {
      warnings.push({ code: "run-distance", segment: { kind: "run", index: i + 1 }, metres: Math.round(metres) });
    }
  });
  for (let b = 0; b <= order.length; b++) {
    if (!clearBoundary(cuts, b, speed, threshold)) warnings.push({ code: "unclear-boundary", boundary: b });
  }
  warnings.sort((a, b) => boundaryOf(a) - boundaryOf(b));

  return { segments, runMetres: Math.round(runMetres), warnings, confident: warnings.length === 0 };
}

interface Grid {
  steps: number;
  /** Distance at each grid time, steps + 1 values. */
  distance: Float64Array;
  /** Prefix sums of metres below and above the threshold speed. */
  slowMetres: Float64Array;
  fastMetres: Float64Array;
}

interface DistanceSource {
  start: number;
  duration: number;
  /** Distance at start + k * STEP_SECONDS for k = 0..steps, never decreasing. */
  grid: (steps: number) => Float64Array;
}

/**
 * Where the distance comes from. A watch's recorded distance is already
 * filtered, so it is used as it is. When the distance is only the sum of raw
 * GPS steps (as a GPX file gives), GPS noise while standing at a station adds
 * up to metres that were never covered, so the positions are smoothed first
 * and the distance is measured along the smoothed path.
 */
function distanceSource(activity: Activity): DistanceSource | null {
  const timed = activity.points.filter((p) => Number.isFinite(p.time)).sort((a, b) => a.time - b.time);
  const withDistance = timed
    .filter((p) => p.distance !== undefined && Number.isFinite(p.distance))
    .map((p) => ({ time: p.time, value: p.distance as number }));
  const latitude = timed.find((p) => p.latitude !== undefined)?.latitude ?? 0;
  const metresPerDegree = 111_320;
  const xScale = metresPerDegree * Math.cos((latitude * Math.PI) / 180);
  const withPosition = timed
    .filter((p) => p.latitude !== undefined && p.longitude !== undefined)
    .map((p) => ({ time: p.time, x: (p.longitude as number) * xScale, y: (p.latitude as number) * metresPerDegree }));

  const usePositions =
    withPosition.length >= 2 &&
    withPosition.length >= 0.9 * timed.length &&
    (withDistance.length < 2 || looksLikeRawGps(withDistance, withPosition));
  const used: Array<{ time: number }> = usePositions ? withPosition : withDistance;
  if (used.length < 2) return null;
  const start = (used[0] as { time: number }).time;
  const duration = (used[used.length - 1] as { time: number }).time - start;

  const grid = (steps: number): Float64Array => {
    if (!usePositions) return monotone(onGrid(withDistance, "value", start, steps));
    const x = smooth(onGrid(withPosition, "x", start, steps), SMOOTHING_STEPS);
    const y = smooth(onGrid(withPosition, "y", start, steps), SMOOTHING_STEPS);
    const result = new Float64Array(steps + 1);
    for (let k = 1; k <= steps; k++) {
      const dx = (x[k] as number) - (x[k - 1] as number);
      const dy = (y[k] as number) - (y[k - 1] as number);
      result[k] = (result[k - 1] as number) + Math.hypot(dx, dy);
    }
    return result;
  };
  return { start, duration, grid };
}

function looksLikeRawGps(
  withDistance: Array<{ value: number }>,
  withPosition: Array<{ x: number; y: number }>,
): boolean {
  let raw = 0;
  for (let i = 1; i < withPosition.length; i++) {
    const a = withPosition[i - 1] as { x: number; y: number };
    const b = withPosition[i] as { x: number; y: number };
    raw += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const recorded =
    (withDistance[withDistance.length - 1] as { value: number }).value - (withDistance[0] as { value: number }).value;
  return raw > 0 && Math.abs(recorded - raw) <= RAW_GPS_SHARE * raw;
}

/** Linear interpolation of one field at start + k * STEP_SECONDS for k = 0..steps. */
function onGrid<K extends string>(
  samples: Array<{ time: number } & Record<K, number>>,
  field: K,
  start: number,
  steps: number,
): Float64Array {
  const result = new Float64Array(steps + 1);
  let j = 0;
  for (let k = 0; k <= steps; k++) {
    const t = start + k * STEP_SECONDS;
    while (j + 1 < samples.length && (samples[j + 1] as { time: number }).time <= t) j++;
    const a = samples[j] as { time: number } & Record<K, number>;
    const b = samples[j + 1];
    const from: number = a[field];
    let value = from;
    if (b && b.time > a.time && t > a.time) value += (((b[field] as number) - from) * (t - a.time)) / (b.time - a.time);
    result[k] = value;
  }
  return result;
}

function monotone(values: Float64Array): Float64Array {
  for (let k = 1; k < values.length; k++) values[k] = Math.max(values[k] as number, values[k - 1] as number);
  return values;
}

/** Centred moving average over 2 * half + 1 values, narrower at the ends. */
function smooth(values: Float64Array, half: number): Float64Array {
  if (half <= 0) return values;
  const prefix = new Float64Array(values.length + 1);
  for (let k = 0; k < values.length; k++) prefix[k + 1] = (prefix[k] as number) + (values[k] as number);
  const result = new Float64Array(values.length);
  for (let k = 0; k < values.length; k++) {
    const a = Math.max(0, k - half);
    const b = Math.min(values.length, k + half + 1);
    result[k] = ((prefix[b] as number) - (prefix[a] as number)) / (b - a);
  }
  return result;
}

/**
 * The 17 grid indices that cut the race into 16 pieces at the lowest cost,
 * or null if the pieces cannot fit.
 */
function bestCuts(grid: Grid, runMetres: number): number[] | null {
  const { steps, distance, slowMetres, fastMetres } = grid;
  const order = raceOrder();
  const pieces = order.length;
  const cost: Float64Array[] = [];
  const from: Int32Array[] = [];
  // Before the race costs nothing: any grid index can be the race start.
  cost.push(new Float64Array(steps + 1));
  from.push(new Int32Array(steps + 1).fill(-1));

  for (let p = 0; p < pieces; p++) {
    const run = (order[p] as { kind: SegmentKind }).kind === "run";
    const limits = run ? RUN_SECONDS : STATION_SECONDS;
    const minSteps = Math.ceil(limits.min / STEP_SECONDS);
    const maxSteps = Math.floor(limits.max / STEP_SECONDS);
    const previous = cost[p] as Float64Array;
    const next = new Float64Array(steps + 1).fill(Infinity);
    const back = new Int32Array(steps + 1).fill(-1);
    for (let e = minSteps; e <= steps; e++) {
      const first = Math.max(0, e - maxSteps);
      for (let s = e - minSteps; s >= first; s--) {
        const before = previous[s] as number;
        if (before === Infinity) continue;
        const piece = run
          ? (slowMetres[e] as number) - (slowMetres[s] as number) +
            Math.abs((distance[e] as number) - (distance[s] as number) - runMetres)
          : (fastMetres[e] as number) - (fastMetres[s] as number);
        const total = before + piece;
        if (total < (next[e] as number)) {
          next[e] = total;
          back[e] = s;
        }
      }
    }
    cost.push(next);
    from.push(back);
  }

  // After the race, slow steps cost as they do in a run, so standing still
  // after the finish stays in the last station.
  const last = cost[pieces] as Float64Array;
  let end = -1;
  let best = Infinity;
  for (let e = 0; e <= steps; e++) {
    const total = (last[e] as number) + (slowMetres[steps] as number) - (slowMetres[e] as number);
    if (total < best) {
      best = total;
      end = e;
    }
  }
  if (end < 0) return null;

  const cuts = new Array<number>(pieces + 1);
  cuts[pieces] = end;
  for (let p = pieces; p > 0; p--) cuts[p - 1] = (from[p] as Int32Array)[cuts[p] as number] as number;
  return cuts;
}

function runDistances(cuts: number[], distance: Float64Array): number[] {
  const result: number[] = [];
  for (let p = 0; p < 16; p += 2) {
    result.push((distance[cuts[p + 1] as number] as number) - (distance[cuts[p] as number] as number));
  }
  return result;
}

/** Mean speed over grid steps [from, to), clipped to the grid. */
function meanSpeed(speed: Float64Array, from: number, to: number): number | undefined {
  const a = Math.max(0, from);
  const b = Math.min(speed.length, to);
  if (b <= a) return undefined;
  let sum = 0;
  for (let k = a; k < b; k++) sum += speed[k] as number;
  return sum / (b - a);
}

/**
 * Whether boundary b has a clear change of pace: between a run and a station
 * the run side must be clearly faster. Before the race start the athlete
 * should be clearly slower; a warm-up that leads straight into the first run
 * leaves the start to the run distance alone, which is worth checking. When
 * the file starts or stops at the race, only the race side is judged. After
 * the race end, a cool-down must be clearly faster than the last station.
 */
function clearBoundary(cuts: number[], b: number, speed: Float64Array, threshold: number): boolean {
  const k = cuts[b] as number;
  const w = Math.round(CONTRAST_SECONDS / STEP_SECONDS);
  const before = meanSpeed(speed, k - w, k);
  const after = meanSpeed(speed, k, k + w);
  if (b === 0 && before === undefined) return after !== undefined && after >= threshold;
  if (b === 16 && after === undefined) return before !== undefined && before < threshold;
  if (before === undefined || after === undefined) return false;
  // Boundary b starts piece b; even pieces are runs, and 16 is what follows the race.
  const [runSide, stationSide] = b % 2 === 0 ? [after, before] : [before, after];
  return runSide > 0 && runSide >= CONTRAST_RATIO * stationSide;
}

function boundaryOf(warning: PaceWarning): number {
  return warning.code === "unclear-boundary" ? warning.boundary : 2 * (warning.segment.index - 1) + 0.5;
}

function percentile(values: Float64Array, share: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] as number;
}
