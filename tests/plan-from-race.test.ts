// The plan that starts from the proportions of a race: its stations have to
// come back with their own times, so that the card does not call a station
// strong or weak because of how the plan was made.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EQUAL_SETTINGS,
  durations,
  findSplits,
  planFromInputs,
  readActivity,
  segmentsFromDurations,
  settingsFromTimes,
  type PlanSettings,
} from "../src/app/session";
import { cardModel, formatDuration, type CardModel } from "../src/card";
import { PlanError, assumptionsFromTimes, makePlan } from "../src/plan";

const total = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Numbers from 0 to 1, the same ones on every run (mulberry32). */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** 16 whole-second times: runs of 3 to 9 minutes, stations of 1 to 12. */
function inventedRace(next: () => number): number[] {
  return Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? 180 : 60) + Math.floor(next() * (i % 2 === 0 ? 360 : 660)));
}

function card(seconds: readonly number[], settings: PlanSettings, target = total(seconds)): CardModel {
  const result = planFromInputs({ target: formatDuration(target), ...settings });
  if (!("plan" in result)) throw new Error(result.error);
  return cardModel(segmentsFromDurations(0, seconds), result.plan);
}

const replaced = (seconds: readonly number[], position: number, value: number | null) =>
  seconds.map((old, i) => (i === position ? value : old));

const stationsOf = (model: CardModel) => model.rows.filter((row) => row.kind === "station");

describe("a plan from the proportions of a race", () => {
  it("gives every station its own time back when the target is the race's own finish", () => {
    const next = random(31);
    for (let race = 0; race < 500; race++) {
      const seconds = inventedRace(next);
      const model = card(seconds, settingsFromTimes(seconds)!);
      expect(model.diffSeconds).toBe(0);
      expect(stationsOf(model).map((row) => row.diffSeconds), seconds.join(" ")).toEqual(new Array(8).fill(0));
    }
  });

  it.each(["race-fast.laps.tcx", "race-steady.nolaps.tcx", "simulation.gpx"])("does so for %s", (name) => {
    const bytes = readFileSync(new URL(`./fixtures/synthetic/${name}`, import.meta.url));
    const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const seconds = durations(findSplits(readActivity(name.endsWith("gpx") ? "gpx" : "tcx", file))!.segments);
    expect(stationsOf(card(seconds, settingsFromTimes(seconds)!)).map((row) => row.diffSeconds)).toEqual(new Array(8).fill(0));
    // What it replaces: equal stations put some of them a minute or more away from the plan.
    const equal = stationsOf(card(seconds, EQUAL_SETTINGS)).map((row) => Math.abs(row.diffSeconds));
    expect(Math.max(...equal)).toBeGreaterThan(60);
  });

  it("keeps the proportions for another target, within a second of rounding", () => {
    const next = random(32);
    for (let race = 0; race < 200; race++) {
      const seconds = inventedRace(next);
      const target = Math.round(total(seconds) * (0.8 + 0.4 * next()));
      for (const row of stationsOf(card(seconds, settingsFromTimes(seconds)!, target))) {
        expect(Math.abs(row.targetSeconds - (row.actualSeconds * target) / total(seconds))).toBeLessThanOrEqual(1);
      }
    }
  });

  it("plans even runs, so the card still shows where the runs slowed down", () => {
    const seconds = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? 300 + 10 * i : 240));
    const model = card(seconds, settingsFromTimes(seconds)!);
    expect(model.strongest).toMatchObject({ kind: "run", index: 1, diffSeconds: -70 });
    expect(model.weakest).toMatchObject({ kind: "run", index: 8, diffSeconds: 70 });
  });
});

describe("settingsFromTimes", () => {
  it("compares each station with the average one", () => {
    const seconds = [300, 100, 300, 200, 300, 300, 300, 200, 300, 200, 300, 200, 300, 200, 300, 200];
    const settings = settingsFromTimes(seconds)!;
    expect(settings.runSharePercent).toBeCloseTo(60, 10);
    expect(settings.runFadePercent).toBe(0);
    expect(settings.stationWeights).toEqual([0.5, 1, 1.5, 1, 1, 1, 1, 1]);
  });

  it("waits for the 16 times", () => {
    const seconds = inventedRace(random(33));
    expect(settingsFromTimes([])).toBeNull();
    expect(settingsFromTimes(seconds.slice(1))).toBeNull();
    for (const wrong of [null, Number.NaN, -1, 3600]) expect(settingsFromTimes(replaced(seconds, 5, wrong))).toBeNull();
  });

  it("gives settings the plan accepts, also for times of zero", () => {
    const seconds = inventedRace(random(34));
    for (const times of [
      replaced(seconds, 3, 0),
      new Array<number>(16).fill(0),
      seconds.map((value, i) => (i % 2 === 0 ? 0 : value)),
      seconds.map((value, i) => (i % 2 === 0 ? value : 0)),
    ]) {
      expect(planFromInputs({ target: "1:10:00", ...settingsFromTimes(times)! })).toHaveProperty("plan");
    }
  });
});

describe("assumptionsFromTimes", () => {
  it("needs 16 numbers", () => {
    expect(() => assumptionsFromTimes([1, 2, 3])).toThrow(PlanError);
    expect(() => assumptionsFromTimes(new Array(16).fill(Number.NaN))).toThrow(PlanError);
  });

  it("also takes times that are not whole seconds", () => {
    const seconds = Array.from({ length: 16 }, (_, i) => 200.4 + 7.3 * i);
    const plan = makePlan(Math.round(total(seconds)), assumptionsFromTimes(seconds));
    plan.targets.forEach((target, i) => {
      if (target.kind === "station") expect(Math.abs(target.seconds - seconds[i]!)).toBeLessThanOrEqual(1);
    });
  });
});
