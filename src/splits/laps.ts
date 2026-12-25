// Finds the 8 runs and 8 stations of a race from the laps pressed on the watch.
//
// Method, in plain words:
// - Each lap gets a distance from the recorded points. Runs cover about 1 km;
//   stations cover a few tens of metres. The typical run distance is taken
//   from the athlete's own laps (the median of the 8 longest), so a watch that
//   measures 900 m for each run still works.
// - The laps are lined up against the 16 segments in race order with dynamic
//   programming. The line-up may skip laps before the race (warm-up) and after
//   it (cool-down), let one lap cover two or three segments (a lap press was
//   missed), let two or three laps cover one segment (an extra press), or both
//   (a press in the wrong place, whose boundary is then estimated again). Each
//   of these costs a penalty, and so does a lap whose distance does not fit
//   its segments. The cheapest line-up wins.
// - Distance alone cannot tell a run lap from a lap holding a run and a
//   station where the athlete stands still (a rowing or ski machine). Time
//   can: such a lap takes much longer than the athlete's typical run. So a
//   lap of runs only that is far slower than the typical run pace costs extra,
//   and so does a lap with stations that leaves them almost no time.
// - When one lap covers several segments, straight lines are fitted to its
//   distance over time, one per segment, with the least squared error. Runs
//   give steep lines and stations nearly flat ones, so the boundaries fall
//   where the slope changes. Those boundaries are marked "estimated";
//   boundaries from a lap press are marked "lap".
//
// It returns null when the laps cannot describe a race (fewer than 6 laps).

import { raceOrder, type Activity, type Lap, type Point, type Segment, type SegmentKind } from "../types";

/** How one boundary between segments was found. */
export type BoundarySource = "lap" | "estimated";

/** Something the user may want to check, as a code the interface can translate. */
export type LapWarning =
  | { code: "laps-before-race"; laps: number }
  | { code: "laps-after-race"; laps: number }
  | { code: "missed-lap-press"; segment: { kind: SegmentKind; index: number } }
  | { code: "extra-lap-press"; segment: { kind: SegmentKind; index: number } }
  | { code: "impossible-time"; segment: { kind: SegmentKind; index: number } }
  | { code: "no-distance" };

export interface LapSplits {
  /** The 16 segments in race order. */
  segments: Segment[];
  /** 17 boundaries: race start, the 15 between segments, race end. */
  boundaries: Array<{ time: number; source: BoundarySource }>;
  warnings: LapWarning[];
  /**
   * True when every boundary comes from a lap press, no press looks missed or
   * extra, every lap fits its segments well, and no short lap right after the
   * race could belong to the last station.
   */
  confident: boolean;
}

/** Penalties of the line-up, in the same unit as a lap that does not fit at all (1). */
export const PENALTY = {
  /** Each lap before or after the race. Small: warm-ups are common. */
  skippedLap: 0.25,
  /** Each segment beyond the first in one lap. */
  missedPress: 0.5,
  /** Each lap beyond the first in one segment. */
  extraPress: 0.5,
} as const;

/** A lap of runs only may take this many times the typical run time before it costs extra. */
const SLOW_RUN_RATIO = 1.35;
/** A station in a lap is expected to take at least this share of the athlete's typical station lap. */
const MIN_STATION_SHARE = 0.3;
/** The same minimum when there are too few station laps to know what is typical, in seconds. */
const MIN_STATION_SECONDS = 30;
/** Largest extra cost from pace, added to the distance cost. */
const PACE_WEIGHT = 0.5;
/** A station may cover up to this share of a run's distance at no cost. */
const STATION_SHARE = 0.25;
/** A lap that is off by this share of a run's distance costs the maximum, 1. */
const TOLERANCE_SHARE = 0.6;
/** Fit cost of any one group above which the result is not confident. */
const CONFIDENT_COST = 0.3;
const DEFAULT_RUN_METRES = 1000;
const MAX_GROUP = 3;

interface Group {
  firstLap: number;
  laps: number;
  firstSegment: number;
  segments: number;
}

export function splitsFromLaps(activity: Activity): LapSplits | null {
  const laps = activity.laps.filter((lap) => lap.end > lap.start);
  const order = raceOrder();
  if (laps.length < 6) return null;

  const hasDistance = activity.points.some((p) => p.distance !== undefined);
  const points = activity.points.filter((p): p is Point & { distance: number } => p.distance !== undefined);
  const lapMetres = laps.map((lap) => (hasDistance ? distanceAt(points, lap.end) - distanceAt(points, lap.start) : NaN));
  const runMetres = typicalRunMetres(lapMetres);
  const runSpeed = typicalRunSpeed(laps, lapMetres, runMetres);
  const minStationSeconds = minimumStationSeconds(laps, lapMetres, runMetres);

  // Cost of laps [k, k + q) covering segments [s, s + m).
  const fit = (k: number, q: number, s: number, m: number): number => {
    let metres = 0;
    for (let i = k; i < k + q; i++) metres += lapMetres[i]!;
    if (Number.isNaN(metres)) return 0.5;
    let runs = 0;
    for (let i = s; i < s + m; i++) if (order[i]!.kind === "run") runs++;
    // Runs cover the typical run distance; each station anything from 0 to a quarter of it.
    const low = runs * runMetres;
    const high = low + (m - runs) * STATION_SHARE * runMetres;
    const outside = Math.max(0, low - metres, metres - high);
    const distanceCost = Math.min(1, outside / (TOLERANCE_SHARE * runMetres));
    return distanceCost + paceCost(laps[k + q - 1]!.end - laps[k]!.start, runs, m - runs);
  };

  // Extra cost when the time of a lap does not fit its segments.
  const paceCost = (seconds: number, runs: number, stations: number): number => {
    if (!runSpeed || runs === 0) return 0;
    const runSeconds = (runs * runMetres) / runSpeed;
    if (stations === 0) return PACE_WEIGHT * clamp((seconds / runSeconds - SLOW_RUN_RATIO) / 0.5);
    const needed = stations * minStationSeconds;
    return PACE_WEIGHT * clamp((needed - (seconds - runSeconds)) / needed);
  };

  // best[k][s]: cheapest line-up of the first k laps onto the first s segments.
  const n = laps.length;
  const S = order.length;
  const best = Array.from({ length: n + 1 }, () => new Array<number>(S + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<Group | null>(S + 1).fill(null));
  for (let k = 0; k <= n; k++) best[k]![0] = PENALTY.skippedLap * k;
  for (let k = 0; k < n; k++) {
    for (let s = 0; s < S; s++) {
      const base = best[k]![s]!;
      if (!Number.isFinite(base)) continue;
      for (let q = 1; q <= MAX_GROUP && k + q <= n; q++) {
        for (let m = 1; m <= MAX_GROUP && s + m <= S; m++) {
          const cost =
            base + fit(k, q, s, m) + PENALTY.missedPress * (m - 1) + PENALTY.extraPress * (q - 1);
          if (cost < best[k + q]![s + m]!) {
            best[k + q]![s + m] = cost;
            from[k + q]![s + m] = { firstLap: k, laps: q, firstSegment: s, segments: m };
          }
        }
      }
    }
  }

  let end = -1;
  let total = Infinity;
  for (let k = 1; k <= n; k++) {
    const cost = best[k]![S]! + PENALTY.skippedLap * (n - k);
    if (cost < total) {
      total = cost;
      end = k;
    }
  }
  if (end < 0) return null;

  const groups: Group[] = [];
  for (let k = end, s = S; s > 0; ) {
    const group = from[k]![s]!;
    groups.unshift(group);
    k = group.firstLap;
    s = group.firstSegment;
  }

  const warnings: LapWarning[] = [];
  if (!hasDistance) warnings.push({ code: "no-distance" });
  const before = groups[0]!.firstLap;
  if (before > 0) warnings.push({ code: "laps-before-race", laps: before });
  if (n - end > 0) warnings.push({ code: "laps-after-race", laps: n - end });

  const boundaries: LapSplits["boundaries"] = [{ time: laps[before]!.start, source: "lap" }];
  let worstFit = 0;
  for (const group of groups) {
    const first = laps[group.firstLap]!;
    const last = laps[group.firstLap + group.laps - 1]!;
    worstFit = Math.max(worstFit, fit(group.firstLap, group.laps, group.firstSegment, group.segments));
    const segment = order[group.firstSegment]!;
    if (group.laps > 1) warnings.push({ code: "extra-lap-press", segment });
    if (group.segments > 1) {
      warnings.push({ code: "missed-lap-press", segment });
      for (const time of splitInside(first.start, last.end, group.segments, points)) {
        boundaries.push({ time, source: "estimated" });
      }
    }
    boundaries.push({ time: last.end, source: "lap" });
  }

  const segments: Segment[] = order.map(({ kind, index }, i) => ({
    kind,
    index,
    start: boundaries[i]!.time,
    end: boundaries[i + 1]!.time,
  }));
  // A short lap right after the race may be the end of the last station, pressed by mistake.
  const nextLap = laps[end];
  const doubtfulEnd = nextLap !== undefined && lapMetres[end]! < STATION_SHARE * runMetres;
  const confident =
    hasDistance &&
    !doubtfulEnd &&
    warnings.every((w) => w.code === "laps-before-race" || w.code === "laps-after-race") &&
    worstFit <= CONFIDENT_COST;
  return { segments, boundaries, warnings, confident };
}

function clamp(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/** Median speed in m/s of the laps that look like a single run, or null when there are fewer than 3. */
function typicalRunSpeed(laps: Lap[], lapMetres: number[], runMetres: number): number | null {
  const speeds = laps
    .map((lap, i) => ({ metres: lapMetres[i]!, seconds: lap.end - lap.start }))
    .filter(({ metres }) => Number.isFinite(metres) && metres >= 0.7 * runMetres && metres <= 1.3 * runMetres)
    .map(({ metres, seconds }) => metres / seconds);
  return speeds.length < 3 ? null : median(speeds);
}

/** The shortest time a station inside a lap should take, from the athlete's own station laps. */
function minimumStationSeconds(laps: Lap[], lapMetres: number[], runMetres: number): number {
  const seconds = laps
    .map((lap, i) => ({ metres: lapMetres[i]!, seconds: lap.end - lap.start }))
    .filter(({ metres }) => Number.isFinite(metres) && metres < 0.3 * runMetres)
    .map(({ seconds }) => seconds);
  if (seconds.length < 3) return MIN_STATION_SECONDS;
  return Math.max(MIN_STATION_SECONDS, MIN_STATION_SHARE * median(seconds));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Median distance of the 8 longest laps, or 1 km when there are not enough laps with distance. */
function typicalRunMetres(lapMetres: number[]): number {
  const known = lapMetres.filter((m) => Number.isFinite(m) && m > 0).sort((a, b) => b - a);
  if (known.length < 8) return DEFAULT_RUN_METRES;
  const longest = known.slice(0, 8);
  return (longest[3]! + longest[4]!) / 2;
}

/**
 * Boundary times inside [start, end] when it holds `pieces` segments. Fits one
 * straight line of distance over time to each segment (segmented least
 * squares) and puts each boundary where two neighbouring lines cross. Without
 * distance, the time is split evenly.
 */
export function splitInside(
  start: number,
  end: number,
  pieces: number,
  points: Array<{ time: number; distance: number }>,
): number[] {
  const even = () => Array.from({ length: pieces - 1 }, (_, i) => start + ((i + 1) * (end - start)) / pieces);
  const inside = points.filter((p) => p.time > start && p.time < end);
  const series = [{ time: start, distance: distanceAt(points, start) }, ...inside, { time: end, distance: distanceAt(points, end) }];
  if (points.length === 0 || series.length < 2 * pieces) return even();

  // Prefix sums give the squared error of a line fit over any range in O(1).
  const n = series.length;
  const sum = { t: [0], d: [0], tt: [0], td: [0], dd: [0] };
  series.forEach(({ time, distance }, i) => {
    sum.t.push(sum.t[i]! + time);
    sum.d.push(sum.d[i]! + distance);
    sum.tt.push(sum.tt[i]! + time * time);
    sum.td.push(sum.td[i]! + time * distance);
    sum.dd.push(sum.dd[i]! + distance * distance);
  });
  // Line through points i..j (inclusive).
  const line = (i: number, j: number) => {
    const count = j - i + 1;
    const st = sum.t[j + 1]! - sum.t[i]!;
    const sd = sum.d[j + 1]! - sum.d[i]!;
    const vt = sum.tt[j + 1]! - sum.tt[i]! - (st * st) / count;
    const ctd = sum.td[j + 1]! - sum.td[i]! - (st * sd) / count;
    const vd = sum.dd[j + 1]! - sum.dd[i]! - (sd * sd) / count;
    const slope = vt > 0 ? ctd / vt : 0;
    return { slope, intercept: (sd - slope * st) / count, error: Math.max(0, vd - slope * ctd) };
  };

  // cost[p][j]: best error with p pieces covering points 0..j; neighbouring pieces share a point.
  const cost = Array.from({ length: pieces + 1 }, () => new Array<number>(n).fill(Infinity));
  const cut = Array.from({ length: pieces + 1 }, () => new Array<number>(n).fill(-1));
  for (let j = 1; j < n; j++) cost[1]![j] = line(0, j).error;
  for (let p = 2; p <= pieces; p++) {
    for (let j = p; j < n; j++) {
      for (let i = p - 1; i < j; i++) {
        const c = cost[p - 1]![i]! + line(i, j).error;
        if (c < cost[p]![j]!) {
          cost[p]![j] = c;
          cut[p]![j] = i;
        }
      }
    }
  }
  const cuts: number[] = [];
  for (let p = pieces, j = n - 1; p > 1; p--) {
    j = cut[p]![j]!;
    cuts.unshift(j);
  }

  // Each boundary is where the lines on either side cross, kept between the
  // neighbouring points so a near-parallel pair cannot move it far.
  const edges = [0, ...cuts, n - 1];
  return cuts.map((c, i) => {
    const before = line(edges[i]!, c);
    const after = line(c, edges[i + 2]!);
    const low = series[Math.max(0, c - 1)]!.time;
    const high = series[Math.min(n - 1, c + 1)]!.time;
    const crossing =
      before.slope !== after.slope ? (after.intercept - before.intercept) / (before.slope - after.slope) : series[c]!.time;
    return Math.min(high, Math.max(low, crossing));
  });
}

/** Cumulative distance at time t, interpolated between points. */
export function distanceAt(points: Array<{ time: number; distance: number }>, t: number): number {
  if (points.length === 0) return NaN;
  let lo = 0;
  let hi = points.length - 1;
  if (t <= points[lo]!.time) return points[lo]!.distance;
  if (t >= points[hi]!.time) return points[hi]!.distance;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.time <= t) lo = mid;
    else hi = mid;
  }
  const a = points[lo]!;
  const b = points[hi]!;
  return a.distance + ((t - a.time) / (b.time - a.time)) * (b.distance - a.distance);
}
