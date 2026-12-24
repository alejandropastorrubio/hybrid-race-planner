import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASSUMPTIONS,
  PlanError,
  fromRecord,
  makePlan,
  roundKeepingSum,
  toRecord,
} from "../src/plan";
import { raceOrder } from "../src/types";

const total = (seconds: number[]) => seconds.reduce((a, b) => a + b, 0);
const secondsOf = (plan: ReturnType<typeof makePlan>) => plan.targets.map((t) => t.seconds);
const runs = (plan: ReturnType<typeof makePlan>) =>
  plan.targets.filter((t) => t.kind === "run").map((t) => t.seconds);
const stations = (plan: ReturnType<typeof makePlan>) =>
  plan.targets.filter((t) => t.kind === "station").map((t) => t.seconds);

describe("makePlan", () => {
  it("gives 16 whole-second targets in race order", () => {
    const plan = makePlan(90 * 60);
    expect(plan.targets.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
    for (const t of plan.targets) expect(Number.isInteger(t.seconds)).toBe(true);
  });

  it("splits 90 minutes evenly with the defaults", () => {
    const plan = makePlan(5400);
    expect(runs(plan)).toEqual(new Array(8).fill(337).map((s, i) => (i < 4 ? s + 1 : s)));
    expect(total(runs(plan))).toBe(2700);
    expect(total(stations(plan))).toBe(2700);
  });

  it("makes the targets add up exactly to the finish time", () => {
    const fades = [-0.05, 0, 0.013, 0.05];
    const shares = [0.3, 0.47, 0.5, 0.61];
    const weightSets = [undefined, [3, 1, 2, 1.5, 1, 1, 2.5, 4], [0.1, 9, 1, 1, 1, 1, 1, 7]];
    for (let finish = 1; finish <= 4 * 3600; finish += 997) {
      for (const runFade of fades)
        for (const runShare of shares)
          for (const stationWeights of weightSets) {
            const plan = makePlan(finish, { runFade, runShare, stationWeights });
            expect(total(secondsOf(plan))).toBe(finish);
            for (const s of secondsOf(plan)) expect(s).toBeGreaterThanOrEqual(0);
          }
    }
  });

  it("honours the share of time spent running, within a second per segment", () => {
    const plan = makePlan(6000, { runShare: 0.6 });
    expect(Math.abs(total(runs(plan)) - 3600)).toBeLessThanOrEqual(8);
  });

  it("plans each run slower than the one before when the fade is positive", () => {
    const r = runs(makePlan(6000, { runFade: 0.03 }));
    for (let i = 1; i < r.length; i++) expect(r[i]!).toBeGreaterThan(r[i - 1]!);
    expect(r[7]! / r[0]!).toBeCloseTo(1.03 ** 7, 1);
  });

  it("shares station time by weight", () => {
    const s = stations(makePlan(6000, { stationWeights: [2, 1, 1, 1, 1, 1, 1, 1] }));
    // 3000 s over 9 weight units: 666.7 s for station 1, 333.3 s for the others.
    expect(s[0]).toBeGreaterThanOrEqual(666);
    expect(s[0]).toBeLessThanOrEqual(667);
    for (const x of s.slice(1)) expect([333, 334]).toContain(x);
  });

  it("records every assumption it used, including defaults", () => {
    const plan = makePlan(5400, { runFade: 0.01 });
    expect(plan.finishSeconds).toBe(5400);
    expect(plan.assumptions).toEqual({
      runShare: 0.5,
      runFade: 0.01,
      stationWeight1: 1,
      stationWeight2: 1,
      stationWeight3: 1,
      stationWeight4: 1,
      stationWeight5: 1,
      stationWeight6: 1,
      stationWeight7: 1,
      stationWeight8: 1,
    });
  });

  it("rebuilds the same plan from its recorded assumptions", () => {
    const first = makePlan(5123, { runShare: 0.55, runFade: 0.02, stationWeights: [1, 2, 3, 4, 5, 6, 7, 8] });
    const again = makePlan(5123, fromRecord(first.assumptions));
    expect(again).toEqual(first);
  });

  it("does not change the defaults or the caller's weights", () => {
    const weights = [1, 2, 3, 4, 5, 6, 7, 8];
    makePlan(5400, { stationWeights: weights });
    expect(weights).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(DEFAULT_ASSUMPTIONS.stationWeights).toEqual(new Array(8).fill(1));
  });

  it.each([
    [0, {}],
    [-60, {}],
    [5400.5, {}],
    [Number.NaN, {}],
    [Number.POSITIVE_INFINITY, {}],
    [5400, { runShare: 0 }],
    [5400, { runShare: 1 }],
    [5400, { runShare: Number.NaN }],
    [5400, { runFade: -1 }],
    [5400, { runFade: 1e300 }],
    [5400, { stationWeights: [1, 1, 1] }],
    [5400, { stationWeights: [1, 1, 1, 0, 1, 1, 1, 1] }],
    [5400, { stationWeights: [1, 1, 1, -2, 1, 1, 1, 1] }],
  ])("rejects finish %s with %j", (finish, assumptions) => {
    expect(() => makePlan(finish, assumptions)).toThrow(PlanError);
  });

  it("explains a bad station weight with the station number", () => {
    expect(() => makePlan(5400, { stationWeights: [1, 1, 1, 1, 1, 0, 1, 1] })).toThrow(
      "The weight of station 6 must be a number above 0.",
    );
  });
});

describe("toRecord and fromRecord", () => {
  it("round-trip", () => {
    const a = { runShare: 0.4, runFade: -0.01, stationWeights: [8, 7, 6, 5, 4, 3, 2, 1] };
    expect(fromRecord(toRecord(a))).toEqual(a);
  });

  it("say which value is missing", () => {
    const record = toRecord({ ...DEFAULT_ASSUMPTIONS, stationWeights: [...DEFAULT_ASSUMPTIONS.stationWeights] });
    delete record.stationWeight3;
    expect(() => fromRecord(record)).toThrow("The weight of station 3 is missing.");
  });
});

describe("roundKeepingSum", () => {
  it("gives leftover seconds to the largest remainders, earlier first on ties", () => {
    expect(roundKeepingSum([1.5, 1.5, 1.5, 1.5], 6)).toEqual([2, 2, 1, 1]);
    expect(roundKeepingSum([0.2, 0.9, 1.9], 3)).toEqual([0, 1, 2]);
  });
});
