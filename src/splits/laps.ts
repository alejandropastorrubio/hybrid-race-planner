// Finds the 8 runs and 8 stations of a race from the laps pressed on the watch.
//
// Method, in plain words:
// - The laps are lined up against the 16 segments in race order with dynamic
//   programming. The line-up may skip laps before the race (warm-up) and after
//   it (cool-down), let one lap cover two or three segments (a press was
//   missed), let two or three laps cover one segment (an extra press), or both
//   (a press in the wrong place, whose boundary is then estimated again). Each
//   of these has a cost, and so do laps that do not look like their segments.
//   The cheapest line-up wins. An extra and a missed press in the same race are
//   found together, because every combination is tried.
// - The time of each lap always counts: the 8 runs of one athlete last about
//   the same, and no run takes under two minutes. lap-times.ts explains it.
// - The heart rate counts too when the file has one. It falls after the finish,
//   so it says whether the last laps belong to the race. heart-rate.ts explains
//   it.
// - Distance counts too when the watch measured it. Runs cover about 1 km;
//   stations cover a few tens of metres. The typical run distance is taken
//   from the athlete's own laps (the median of the 8 longest), so a watch that
//   measures 900 m for each run still works.
// - When laps cover several segments and there is distance, straight lines are
//   fitted to the distance over time, one per segment, with the least squared
//   error. Runs give steep lines and stations nearly flat ones, so the
//   boundaries fall where the slope changes. Without distance the run gets the
//   athlete's typical time. These boundaries are marked "estimated"; boundaries
//   from a lap press are marked "lap".
// - If an estimated boundary leaves a run that is much too short or too long,
//   that line-up gets more expensive and the search is repeated.
//
// - A result that is not sure says which times look wrong: a run much shorter or
//   longer than the others, a station as long as a run and a station together,
//   and a finish with a recording that goes on after it.
// - Every segment lasts a second or more. A lap too short for the segments it
//   would cover is not used for them, and estimated boundaries are kept apart.
//
// It returns null when the laps cannot describe a race: fewer than 6 laps, or
// too many of them too short.

import { SEGMENTS_PER_KIND, raceOrder, type Activity, type Lap, type Point, type Segment, type SegmentKind } from "../types";
import { heartRateCosts } from "./heart-rate";
import {
  IMPOSSIBLE_RUN_SECONDS,
  SHORTEST_SEGMENT_SECONDS,
  expectedRunSeconds,
  splitByTime,
  timeCosts,
  typicalRunFrom,
  unlikelyRunCost,
  type LineUpCosts,
} from "./lap-times";

/** How one boundary between segments was found. */
export type BoundarySource = "lap" | "estimated";

/** Something the user may want to check, as a code the interface can translate. */
export type LapWarning =
  | { code: "laps-before-race"; laps: number }
  | { code: "laps-after-race"; laps: number }
  /** One for each missed press: the end of this segment was not pressed. */
  | { code: "missed-lap-press"; segment: { kind: SegmentKind; index: number } }
  | { code: "extra-lap-press"; segment: { kind: SegmentKind; index: number } }
  | { code: "impossible-time"; segment: { kind: SegmentKind; index: number } }
  /** This run is much shorter or much longer than the others: a boundary next to it may be wrong. */
  | { code: "odd-run"; segment: { kind: SegmentKind; index: number } }
  /** This station takes as long as a run and a usual station together: it may hold both. */
  | { code: "long-station"; segment: { kind: SegmentKind; index: number } }
  /** The recording goes on after the finish, and nothing says that the race was over. */
  | { code: "doubtful-end" }
  | { code: "no-distance" };

export interface LapSplits {
  /** The 16 segments in race order. */
  segments: Segment[];
  /** 17 boundaries: race start, the 15 between segments, race end. */
  boundaries: Array<{ time: number; source: BoundarySource }>;
  warnings: LapWarning[];
  /**
   * True when every boundary comes from a lap press, no press looks missed or
   * extra, every lap fits its segments well, no run is much slower than the
   * others, and no short lap right after the race could belong to the last
   * station. Never true without distance: 16 laps with likely times can still
   * be the wrong 16, because one extra and one missed press cancel out.
   */
  confident: boolean;
}

/** Cost of a lap whose distance does not fit at all, next to the costs of lap-times.ts. */
const DISTANCE_WEIGHT = 12;
/** A station may cover up to this share of a run's distance at no cost. */
const STATION_SHARE = 0.25;
/** A lap that is off by this share of a run's distance does not fit at all. */
const TOLERANCE_SHARE = 0.6;
/** The result is not confident when the distance of any group is off by more than this share of the most. */
const CONFIDENT_MISFIT = 0.3;
/** Nor when a run takes this many times what the others suggest: it may hold part of a station. */
const ODD_RUN_RATIO = 1.2;
/** A shorter lap after the finish does not put the finish in doubt. */
const MIN_LEFT_OVER_SECONDS = 60;
const DEFAULT_RUN_METRES = 1000;
const MAX_GROUP = 3;
/** Races settle in two or three searches. The limit keeps a file with many laps that is not a race from taking seconds. */
const MAX_SEARCHES = 6;
/** A file with less distance than this in total has no distance to use, in metres. */
const MIN_TOTAL_METRES = 1000;

interface Group {
  firstLap: number;
  laps: number;
  firstSegment: number;
  segments: number;
}

/** A number for laps [k, k + q) covering segments [s, s + m). */
function groupId(k: number, q: number, s: number, m: number): number {
  return ((k * (MAX_GROUP + 1) + q) * 2 * SEGMENTS_PER_KIND + s) * (MAX_GROUP + 1) + m;
}

/** One way to line the laps up with the 16 segments. */
interface LineUp {
  groups: Group[];
  cost: number;
  /** Seconds that a run in the middle of the race takes in this line-up. */
  typicalRun: number;
}

export function splitsFromLaps(activity: Activity): LapSplits | null {
  // Laps cannot overlap. In a damaged file that says so, each one ends where the next starts.
  const laps = activity.laps
    .map(({ start, end }, i, all) => ({ start, end: Math.min(end, all[i + 1]?.start ?? end) }))
    .filter((lap) => lap.end > lap.start);
  const order = raceOrder();
  if (laps.length < 6) return null;

  const points = usableDistance(activity.points);
  const hasDistance = points.length > 0;
  const lapMetres = laps.map((lap) => distanceAt(points, lap.end) - distanceAt(points, lap.start));
  const runMetres = typicalRunMetres(lapMetres);
  const misfit = distanceMisfit(lapMetres, runMetres);
  const heart = heartRateCosts(laps, activity.points);
  // What each group costs besides its time.
  const extraCosts = new Map<number, number>();
  const extraCost: LineUpCosts["group"] = (k, q, s, m) => {
    const id = groupId(k, q, s, m);
    let cost = extraCosts.get(id);
    if (cost === undefined) {
      cost = hasDistance ? DISTANCE_WEIGHT * misfit(k, q, s, m) : 0;
      for (let i = k; i < k + q; i++) cost += heart.inside(i);
      extraCosts.set(id, cost);
    }
    return cost;
  };

  /** Boundaries inside a group that covers several segments: a press was missed there. */
  const place = (group: Group, typicalRun: number): number[] => {
    const start = laps[group.firstLap]!.start;
    const end = laps[group.firstLap + group.laps - 1]!.end;
    const times = hasDistance
      ? splitInside(start, end, group.segments, points)
      : splitByTime(start, end, order.slice(group.firstSegment, group.firstSegment + group.segments), typicalRun);
    return keepApart(start, end, times);
  };

  // A group with a missed press is only a guess until its boundaries are
  // placed. If they leave a run with an unlikely time, the group costs more and
  // the search is repeated, until every group of the choice has been checked.
  const checked = new Set<number>();
  let lineUp: LineUp | null = null;
  for (let search = 1; search <= MAX_SEARCHES; search++) {
    lineUp = bestLineUp(laps, { group: extraCost, skipped: heart.outside });
    if (!lineUp) return null;
    let settled = true;
    for (const g of lineUp.groups) {
      const id = groupId(g.firstLap, g.laps, g.firstSegment, g.segments);
      if (g.segments === 1 || checked.has(id)) continue;
      const edges = [laps[g.firstLap]!.start, ...place(g, lineUp.typicalRun), laps[g.firstLap + g.laps - 1]!.end];
      let cost = 0;
      for (let i = 0; i < g.segments; i++) {
        const { kind, index } = order[g.firstSegment + i]!;
        if (kind === "run") cost += unlikelyRunCost(edges[i + 1]! - edges[i]!, index, lineUp.typicalRun);
      }
      extraCosts.set(id, extraCost(g.firstLap, g.laps, g.firstSegment, g.segments) + cost);
      checked.add(id);
      settled = false;
    }
    if (settled) break;
  }
  if (!lineUp) return null;
  const { groups, typicalRun } = lineUp;

  const warnings: LapWarning[] = [];
  if (!hasDistance) warnings.push({ code: "no-distance" });
  const before = groups[0]!.firstLap;
  const end = groups.at(-1)!.firstLap + groups.at(-1)!.laps;
  if (before > 0) warnings.push({ code: "laps-before-race", laps: before });
  if (laps.length - end > 0) warnings.push({ code: "laps-after-race", laps: laps.length - end });

  const boundaries: LapSplits["boundaries"] = [{ time: laps[before]!.start, source: "lap" }];
  let worstMisfit = 0;
  for (const group of groups) {
    worstMisfit = Math.max(worstMisfit, misfit(group.firstLap, group.laps, group.firstSegment, group.segments));
    const segment = order[group.firstSegment]!;
    if (group.laps > 1) warnings.push({ code: "extra-lap-press", segment });
    if (group.segments > 1) {
      // One lap over three segments holds two missed presses, each with its own warning.
      for (let i = 0; i < group.segments - 1; i++) {
        warnings.push({ code: "missed-lap-press", segment: order[group.firstSegment + i]! });
      }
      for (const time of place(group, typicalRun)) boundaries.push({ time, source: "estimated" });
    }
    boundaries.push({ time: laps[group.firstLap + group.laps - 1]!.end, source: "lap" });
  }

  const segments: Segment[] = order.map(({ kind, index }, i) => ({
    kind,
    index,
    start: boundaries[i]!.time,
    end: boundaries[i + 1]!.time,
  }));
  const doubts: LapWarning[] = [];
  let slowRun = false;
  for (const { kind, index, start, end } of segments) {
    if (kind !== "run") continue;
    if (end - start < IMPOSSIBLE_RUN_SECONDS) warnings.push({ code: "impossible-time", segment: { kind, index } });
    const ratio = (end - start) / expectedRunSeconds(typicalRun, index);
    slowRun ||= ratio > ODD_RUN_RATIO;
    if (ratio > ODD_RUN_RATIO || ratio < 1 / ODD_RUN_RATIO) doubts.push({ code: "odd-run", segment: { kind, index } });
  }
  const stations = segments.filter((s) => s.kind === "station").map((s) => s.end - s.start);
  const usualStation = [...stations].sort((a, b) => a - b)[SEGMENTS_PER_KIND >> 1]!;
  stations.forEach((seconds, i) => {
    const index = i + 1;
    if (seconds > usualStation + expectedRunSeconds(typicalRun, index)) doubts.push({ code: "long-station", segment: { kind: "station", index } });
  });
  // A lap right after the race may be the end of the last station, pressed by
  // mistake. Not when it covers the distance of a run.
  const noRun = (k: number) => !(lapMetres[k]! >= STATION_SHARE * runMetres);
  const doubtfulEnd = end < laps.length && noRun(end);
  // Stopping the watch a few seconds after the finish is normal and moves the
  // finish by no more than that, so the first long lap decides.
  const after = laps.findIndex((lap, k) => k >= end && lap.end - lap.start >= MIN_LEFT_OVER_SECONDS);
  if (after >= 0 && noRun(after) && !heart.resting(after)) doubts.push({ code: "doubtful-end" });
  const confident =
    hasDistance &&
    !doubtfulEnd &&
    !slowRun &&
    warnings.every((w) => w.code === "laps-before-race" || w.code === "laps-after-race") &&
    worstMisfit <= CONFIDENT_MISFIT;
  if (!confident) warnings.push(...doubts);
  return { segments, boundaries, warnings, confident };
}

/**
 * The points with a distance, or none when the watch did not measure it. The
 * HIIT mode of some watches writes a distance of zero in every record, and a
 * race is over 8 km, so less than 1 km in the whole file is no measurement.
 */
function usableDistance(points: Point[]): Array<Point & { distance: number }> {
  const known = points.filter((p): p is Point & { distance: number } => p.distance !== undefined);
  if (known.length < 2) return [];
  return known.at(-1)!.distance - known[0]!.distance < MIN_TOTAL_METRES ? [] : known;
}

/** The cheapest line-up over every typical run time, with `extra` added to the costs from the times. */
function bestLineUp(laps: Lap[], extra: LineUpCosts): LineUp | null {
  let best: LineUp | null = null;
  for (const time of timeCosts(laps)) {
    const costs: LineUpCosts = {
      group: (k, q, s, m) => time.group(k, q, s, m) + extra.group(k, q, s, m),
      skipped: (k) => time.skipped(k) + extra.skipped(k),
    };
    const found = cheapestLineUp(laps.length, costs, best?.cost);
    if (found) best = { ...found, typicalRun: time.typicalRun };
  }
  if (!best) return null;
  // The runs that have laps of their own say more than the nearest value tried.
  const order = raceOrder();
  const runs = best.groups
    .filter((g) => g.segments === 1 && order[g.firstSegment]!.kind === "run")
    .map((g) => ({ index: order[g.firstSegment]!.index, seconds: laps[g.firstLap + g.laps - 1]!.end - laps[g.firstLap]!.start }));
  return { ...best, typicalRun: typicalRunFrom(runs) ?? best.typicalRun };
}

/** Tries every way to line `n` laps up with the 16 segments, and keeps the cheapest. Null when none costs less than `limit`. */
function cheapestLineUp(n: number, costs: LineUpCosts, limit = Infinity): Omit<LineUp, "typicalRun"> | null {
  // best[k][s]: cheapest line-up of the first k laps onto the first s segments.
  const S = 2 * SEGMENTS_PER_KIND;
  const best = Array.from({ length: n + 1 }, () => new Array<number>(S + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<Group | null>(S + 1).fill(null));
  best[0]![0] = 0;
  for (let k = 0; k < n; k++) best[k + 1]![0] = best[k]![0]! + costs.skipped(k);
  for (let k = 0; k < n; k++) {
    // The laps left can cover at most MAX_GROUP segments each.
    for (let s = Math.max(0, S - MAX_GROUP * (n - k)); s < S; s++) {
      const base = best[k]![s]!;
      if (base >= limit) continue;
      for (let q = 1; q <= MAX_GROUP && k + q <= n; q++) {
        for (let m = 1; m <= MAX_GROUP && s + m <= S; m++) {
          const cost = base + costs.group(k, q, s, m);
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
  for (let k = n, after = 0; k >= 1; k--) {
    // On a tie the race ends earlier and the laps left are a cool-down.
    if (best[k]![S]! + after <= total) {
      total = best[k]![S]! + after;
      end = k;
    }
    after += costs.skipped(k - 1);
  }
  if (total >= limit) return null;
  const groups: Group[] = [];
  for (let k = end, s = S; s > 0; ) {
    const group = from[k]![s]!;
    groups.unshift(group);
    k = group.firstLap;
    s = group.firstSegment;
  }
  return { groups, cost: total };
}

/** How badly the distance of laps fits their segments, from 0 (fits) to 1 (not at all). */
function distanceMisfit(lapMetres: number[], runMetres: number): LineUpCosts["group"] {
  const order = raceOrder();
  return (k, q, s, m) => {
    let metres = 0;
    for (let i = k; i < k + q; i++) metres += lapMetres[i]!;
    let runs = 0;
    for (let i = s; i < s + m; i++) if (order[i]!.kind === "run") runs++;
    // Runs cover the typical run distance; each station anything from 0 to a quarter of it.
    const low = runs * runMetres;
    const high = low + (m - runs) * STATION_SHARE * runMetres;
    const outside = Math.max(0, low - metres, metres - high);
    return Math.min(1, outside / (TOLERANCE_SHARE * runMetres));
  };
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

/**
 * Moves boundaries inside [start, end] as little as needed to leave a second
 * or more for every piece. Two neighbouring boundaries can come out at the same
 * time or in the wrong order when the best lines cut the time into tiny pieces.
 */
function keepApart(start: number, end: number, times: readonly number[]): number[] {
  let previous = start;
  return times.map((time, i) => {
    const latest = end - (times.length - i) * SHORTEST_SEGMENT_SECONDS;
    previous = Math.min(latest, Math.max(previous + SHORTEST_SEGMENT_SECONDS, time));
    return previous;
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
