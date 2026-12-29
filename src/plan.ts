// Pacing plan: from a target finish time to a target for each of the 16 segments.
//
// How it works, in plain words:
//
// 1. Split the finish time between running and stations. `runShare` is the part
//    of the whole race spent on the 8 runs. The rest goes to the 8 stations.
//    A run goes from leaving one station to entering the next, because that is
//    when athletes press the button. So it holds the walk through the
//    transition area as well, and its target is longer than the time for the
//    1 km alone. The 16 segments always cover the whole race.
// 2. Share the running time between the 8 runs. With `runFade` at 0 every run
//    gets the same time. With `runFade` at 0.02, each run is planned 2% slower
//    than the one before, because most people slow down as the race goes on.
// 3. Share the station time between the 8 stations by weight. A station with
//    weight 2 gets twice the time of a station with weight 1.
// 4. Round every target to whole seconds so that they still add up exactly to
//    the finish time: round down, then give the seconds left over to the
//    segments that lost the most in rounding.
//
// The defaults (half the time running, no fade, equal station weights) are a
// neutral starting point, not a fact about real races. When the times of a race
// are known, `assumptionsFromTimes` starts from its proportions instead, so a
// short station does not get the time of a long one. Every assumption can be
// changed by the user.

import { SEGMENTS_PER_KIND, raceOrder, type Plan, type SegmentTarget } from "./types";

export interface PlanAssumptions {
  /** Part of the finish time spent on the 8 runs and the walks through the transition area, between 0 and 1 (exclusive). */
  runShare: number;
  /** How much slower each run is than the one before: 0.02 means 2%. Above -1. */
  runFade: number;
  /** Relative weight of each of the 8 stations, in race order. Each above 0. */
  stationWeights: number[];
}

export const DEFAULT_ASSUMPTIONS: Readonly<PlanAssumptions> = Object.freeze({
  runShare: 0.5,
  runFade: 0,
  stationWeights: Object.freeze(new Array<number>(SEGMENTS_PER_KIND).fill(1)) as number[],
});

/** Thrown when the finish time or an assumption cannot be used. The message is shown to the user. */
export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

/**
 * Build a plan for a finish time in whole seconds.
 * Any assumption left out takes its default value.
 */
export function makePlan(finishSeconds: number, assumptions: Partial<PlanAssumptions> = {}): Plan {
  const used: PlanAssumptions = {
    runShare: assumptions.runShare ?? DEFAULT_ASSUMPTIONS.runShare,
    runFade: assumptions.runFade ?? DEFAULT_ASSUMPTIONS.runFade,
    stationWeights: [...(assumptions.stationWeights ?? DEFAULT_ASSUMPTIONS.stationWeights)],
  };
  validate(finishSeconds, used);

  // Relative weight of every segment, in race order.
  const runTotalWeight = sum(runWeights(used.runFade));
  const stationTotalWeight = sum(used.stationWeights);
  const exact = raceOrder().map(({ kind, index }) => {
    if (kind === "run") {
      const weight = (1 + used.runFade) ** (index - 1);
      return (finishSeconds * used.runShare * weight) / runTotalWeight;
    }
    const weight = used.stationWeights[index - 1] as number;
    return (finishSeconds * (1 - used.runShare) * weight) / stationTotalWeight;
  });

  const seconds = roundKeepingSum(exact, finishSeconds);
  const targets: SegmentTarget[] = raceOrder().map((segment, i) => ({
    ...segment,
    seconds: seconds[i] as number,
  }));

  return { finishSeconds, targets, assumptions: toRecord(used) };
}

/**
 * The proportions of a race already run, from its 16 times in race order: the
 * part of the total that went to the runs, and each station compared with the
 * average station. A plan made from them for the same finish time gives every
 * station its own time back.
 *
 * The runs are planned even, with no fade. The race's own slowdown is not
 * copied: it is what the athlete wants to see on the card, not a target.
 *
 * A time under one second counts as one second, because a weight must be above 0.
 */
export function assumptionsFromTimes(seconds: readonly number[]): PlanAssumptions {
  const order = raceOrder();
  if (seconds.length !== order.length || !seconds.every(Number.isFinite)) {
    throw new PlanError(`The proportions of a race need its ${order.length} times.`);
  }
  const times = seconds.map((value) => Math.max(value, 1));
  const stations = times.filter((_, i) => order[i]!.kind === "station");
  const stationTime = sum(stations);
  return {
    runShare: 1 - stationTime / sum(times),
    runFade: 0,
    stationWeights: stations.map((time) => time / (stationTime / stations.length)),
  };
}

/** The assumptions as a flat record of numbers, as stored in `Plan.assumptions`. */
export function toRecord(assumptions: PlanAssumptions): Record<string, number> {
  const record: Record<string, number> = {
    runShare: assumptions.runShare,
    runFade: assumptions.runFade,
  };
  assumptions.stationWeights.forEach((weight, i) => {
    record[`stationWeight${i + 1}`] = weight;
  });
  return record;
}

/** Read the assumptions back from `Plan.assumptions`. */
export function fromRecord(record: Record<string, number>): PlanAssumptions {
  const stationWeights: number[] = [];
  for (let i = 1; i <= SEGMENTS_PER_KIND; i++) {
    const weight = record[`stationWeight${i}`];
    if (weight === undefined) throw new PlanError(`The weight of station ${i} is missing.`);
    stationWeights.push(weight);
  }
  const { runShare, runFade } = record;
  if (runShare === undefined) throw new PlanError("The share of time spent running is missing.");
  if (runFade === undefined) throw new PlanError("The run fade is missing.");
  return { runShare, runFade, stationWeights };
}

function validate(finishSeconds: number, a: PlanAssumptions): void {
  if (!Number.isInteger(finishSeconds) || finishSeconds <= 0) {
    throw new PlanError("The target time must be a positive whole number of seconds.");
  }
  if (!Number.isFinite(a.runShare) || a.runShare <= 0 || a.runShare >= 1) {
    throw new PlanError("The share of time spent running must be more than 0% and less than 100%.");
  }
  if (!Number.isFinite(a.runFade) || a.runFade <= -1) {
    throw new PlanError("The run fade must be more than -100%.");
  }
  if (a.stationWeights.length !== SEGMENTS_PER_KIND) {
    throw new PlanError(`There must be a weight for each of the ${SEGMENTS_PER_KIND} stations.`);
  }
  a.stationWeights.forEach((weight, i) => {
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new PlanError(`The weight of station ${i + 1} must be a number above 0.`);
    }
  });
  // A very large fade can make run weights overflow to Infinity.
  if (!Number.isFinite(sum(runWeights(a.runFade)))) {
    throw new PlanError("The run fade is too large.");
  }
}

function runWeights(fade: number): number[] {
  return Array.from({ length: SEGMENTS_PER_KIND }, (_, i) => (1 + fade) ** i);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Round each value down to whole seconds, then hand out the seconds still
 * missing to the values with the largest remainders (ties go to the earlier
 * segment). The result adds up exactly to `total`.
 */
export function roundKeepingSum(values: readonly number[], total: number): number[] {
  const floors = values.map(Math.floor);
  let missing = total - sum(floors);
  const byRemainder = values
    .map((value, i) => ({ i, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of byRemainder) {
    if (missing <= 0) break;
    floors[i] = (floors[i] as number) + 1;
    missing--;
  }
  return floors;
}
