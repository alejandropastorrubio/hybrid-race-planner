import { describe, expect, it } from "vitest";
import { heartRateCosts } from "../src/splits/heart-rate";
import { splitsFromLaps } from "../src/splits/laps";
import type { Lap, Point } from "../src/types";

/** Laps one after another from 0, with these durations. */
function lapsOf(...seconds: number[]): Lap[] {
  let time = 0;
  return seconds.map((s) => ({ start: time, end: (time += s) }));
}

/** One reading every 5 s. `heartRate` says the value at each second, or that there is none. */
function record(until: number, heartRate: (time: number) => number | undefined): Point[] {
  return Array.from({ length: Math.floor(until / 5) + 1 }, (_, i) => {
    const value = heartRate(i * 5);
    return { time: i * 5, distance: 0, ...(value === undefined ? {} : { heartRate: value }) };
  });
}

// run, station, run, station... The last station is pressed twice: after 150 s and at the end.
const BEFORE = [300, 260, 305, 150, 310, 210, 315, 280, 320, 290, 325, 100, 330, 200, 335];
const LAPS = lapsOf(...BEFORE, 150, 170);
const PRESS = LAPS.at(-1)!.start;
const END = LAPS.at(-1)!.end;

/** Rises for a minute at the start, then stays at 170. */
const racing = (time: number) => 170 - 90 * Math.exp(-time / 30);
/** Falls towards 115 from the press on. */
const stopping = (time: number) => (time < PRESS ? racing(time) : 115 + 55 * Math.exp((PRESS - time) / 60));

const finish = (heartRate: (time: number) => number | undefined) =>
  splitsFromLaps({ points: record(END, heartRate), laps: LAPS })!.boundaries.at(-1)!.time;

describe("the end of the race from the heart rate", () => {
  it("goes on after a press when the heart rate stays up", () => {
    expect(finish(racing)).toBe(END);
    const { warnings } = splitsFromLaps({ points: record(END, racing), laps: LAPS })!;
    expect(warnings).toContainEqual({ code: "extra-lap-press", segment: { kind: "station", index: 8 } });
  });

  it("is at the press when the heart rate falls after it", () => {
    expect(finish(stopping)).toBe(PRESS);
  });

  it("does not change with a heart rate that is missing, stuck, or missing in the last lap", () => {
    const without = finish(() => undefined);
    expect(finish(() => 150)).toBe(without);
    expect(finish((time) => (time < PRESS ? racing(time) : undefined))).toBe(without);
  });
});

describe("heartRateCosts", () => {
  const costs = (laps: Lap[], heartRate: (time: number) => number | undefined) =>
    heartRateCosts(laps, record(laps.at(-1)!.end, heartRate));

  it("charges a lap as high as the race for being outside it, and a low one for being inside", () => {
    const laps = lapsOf(400, 3000, 400);
    const { outside, inside } = costs(laps, (time) => (time < 400 ? 125 : 170));
    expect(outside(0)).toBe(0);
    expect(inside(0)).toBeGreaterThan(2);
    expect(outside(2)).toBeGreaterThan(2);
    expect(inside(2)).toBe(0);
  });

  it("asks less of a short lap, because the heart rate has had no time to fall", () => {
    const high = (seconds: number) => costs(lapsOf(3000, seconds), racing).outside(1);
    expect(high(15)).toBeLessThan(1);
    expect(high(60)).toBeGreaterThan(high(15));
    expect(high(240)).toBeGreaterThan(high(60));
  });

  it("does not take the start of the first run for a warm-up, although the heart rate is still low", () => {
    // Run 1 is pressed by mistake after 60 s.
    expect(costs(lapsOf(60, 3000), racing).inside(0)).toBe(0);
  });
});
