import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseGpx } from "../src/parsers/gpx";
import { parseTcx } from "../src/parsers/tcx";
import { SCENARIOS as SIMULATED, scenarioSeed, simulate, toGpx } from "../scripts/make-race-files";
import { splitsFromPace, type PaceSplits } from "../src/splits/pace";
import { raceOrder, type Activity, type Point } from "../src/types";

const dir = new URL("./fixtures/synthetic/", import.meta.url);

function read(name: string): ArrayBuffer {
  const data = readFileSync(new URL(name, dir));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

interface Truth {
  segments: Array<{ start: number; end: number }>;
}

/** Race start, the 15 boundaries between segments and race end. */
function boundaries(segments: Array<{ start: number; end: number }>): number[] {
  return [(segments[0] as { start: number }).start, ...segments.map((s) => s.end)];
}

function flagged(result: PaceSplits): Set<number> {
  return new Set(result.warnings.flatMap((w) => (w.code === "unclear-boundary" ? [w.boundary] : [])));
}

const SCENARIOS = ["race-fast", "race-steady", "simulation"];
// Bounds from the measurement printed below, with about one second of slack.
// meanBound: mean boundary error. flagBound: any boundary off by more than
// this is flagged on itself or on a neighbouring boundary. It is wider for GPX:
// its distance is noisy, so the walk in or out of a station (8 to 20 s in the
// synthetic files) can land on the wrong side without a warning.
const FILES = [
  { kind: "TCX without laps", file: (s: string) => `${s}.nolaps.tcx`, parse: parseTcx, meanBound: 4.5, flagBound: 10 },
  { kind: "GPX", file: (s: string) => `${s}.gpx`, parse: parseGpx, meanBound: 5, flagBound: 20 },
];

describe("splitsFromPace on the synthetic race files", () => {
  const rows: string[] = [];

  for (const { kind, file, parse, meanBound, flagBound } of FILES) {
    it.each(SCENARIOS)(`finds the splits of %s from ${kind}`, (scenario) => {
      const truth = JSON.parse(readFileSync(new URL(`${scenario}.truth.json`, dir), "utf8")) as Truth;
      const result = splitsFromPace(parse(read(file(scenario))));
      expect(result).not.toBeNull();
      if (!result) return;

      const expected = boundaries(truth.segments);
      const found = boundaries(result.segments);
      const errors = expected.map((t, i) => Math.abs((found[i] as number) - t));
      const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
      rows.push(
        `${scenario.padEnd(12)} ${kind.padEnd(17)} mean ${mean.toFixed(1).padStart(4)} s, max ${String(Math.max(...errors)).padStart(2)} s, ` +
          `warnings ${result.warnings.length}, confident ${result.confident}`,
      );
      expect(mean).toBeLessThanOrEqual(meanBound);

      const unclear = flagged(result);
      errors.forEach((error, b) => {
        if (error > flagBound) expect([b - 1, b, b + 1].some((n) => unclear.has(n)), `boundary ${b} is ${error} s off`).toBe(true);
      });
    });
  }

  it("prints the measured errors", () => {
    console.log(`Boundary errors of splitsFromPace (17 boundaries per file):\n${rows.join("\n")}`);
    expect(rows).toHaveLength(SCENARIOS.length * FILES.length);
  });
});

describe("splitsFromPace on simulated GPX files", () => {
  it("does as well on 20 more races per scenario as on the three files", () => {
    // "Station length" is the found time minus the true one, so a method that
    // cuts every station short shows up as a negative number.
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const rows = SIMULATED.map((scenario, position) => {
      const errors: number[] = [];
      const lengths: number[] = [];
      let silent = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const sim = simulate(scenario, scenarioSeed(seed, position));
        const result = splitsFromPace(parseGpx(new TextEncoder().encode(toGpx(sim)).buffer));
        expect(result, `${scenario.id}, seed ${seed}`).not.toBeNull();
        if (!result) continue;
        const truth = boundaries(sim.segments);
        const unclear = flagged(result);
        boundaries(result.segments).forEach((t, b) => {
          const error = Math.abs(t - (truth[b] as number));
          errors.push(error);
          if (error > 15 && ![b - 1, b, b + 1].some((n) => unclear.has(n))) silent++;
        });
        result.segments.forEach((s, i) => {
          const real = sim.segments[i] as { start: number; end: number };
          if (s.kind === "station") lengths.push(s.end - s.start - (real.end - real.start));
        });
      }
      expect(mean(errors), scenario.id).toBeLessThan(6);
      expect(Math.abs(mean(lengths)), scenario.id).toBeLessThan(7);
      expect(silent / errors.length, scenario.id).toBeLessThan(0.02);
      return (
        `${scenario.id.padEnd(12)} mean ${mean(errors).toFixed(1)} s, max ${Math.max(...errors)} s, ` +
        `station length ${mean(lengths).toFixed(1)} s, over 15 s without a warning ${silent} of ${errors.length}`
      );
    });
    console.log(`GPX boundary errors on 20 simulated races per scenario:\n${rows.join("\n")}`);
  });
});

/** An activity sampled every 5 s from a speed for each second. */
function activityFromSpeeds(speeds: number[]): Activity {
  const points: Point[] = [];
  let distance = 0;
  speeds.forEach((speed, t) => {
    if (t % 5 === 0) points.push({ time: t, distance });
    distance += speed;
  });
  return { points, laps: [] };
}

/** 8 runs of 1000 m at `pace` m/s with 8 stations of `stationSeconds` standing still. */
function idealRace(pace: number, stationSeconds: number): { activity: Activity; boundaries: number[] } {
  const speeds: number[] = [];
  const cuts = [0];
  for (let i = 0; i < 8; i++) {
    const runSeconds = Math.round(1000 / pace);
    for (let s = 0; s < runSeconds; s++) speeds.push(pace);
    cuts.push(speeds.length);
    for (let s = 0; s < stationSeconds; s++) speeds.push(0);
    cuts.push(speeds.length);
  }
  speeds.push(0);
  return { activity: activityFromSpeeds(speeds), boundaries: cuts };
}

describe("splitsFromPace", () => {
  it("returns 16 contiguous segments in race order", () => {
    const { activity } = idealRace(3.3, 200);
    const result = splitsFromPace(activity);
    expect(result?.segments.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
    result?.segments.forEach((segment, i) => {
      expect(segment.end).toBeGreaterThan(segment.start);
      if (i > 0) expect(segment.start).toBe(result.segments[i - 1]?.end);
    });
  });

  it("finds clean boundaries within one 5-second step and is confident", () => {
    const { activity, boundaries: truth } = idealRace(3.3, 200);
    const result = splitsFromPace(activity);
    expect(result?.confident).toBe(true);
    boundaries(result?.segments ?? []).forEach((t, i) => expect(Math.abs(t - (truth[i] as number))).toBeLessThanOrEqual(5));
  });

  it("adapts to a watch that measures each run short", () => {
    const { activity, boundaries: truth } = idealRace(3.3, 200);
    const short = { ...activity, points: activity.points.map((p) => ({ ...p, distance: (p.distance ?? 0) * 0.9 })) };
    const result = splitsFromPace(short);
    expect(result?.runMetres).toBe(900);
    boundaries(result?.segments ?? []).forEach((t, i) => expect(Math.abs(t - (truth[i] as number))).toBeLessThanOrEqual(5));
  });

  it("is not confident about a steady run with no stations", () => {
    const result = splitsFromPace(activityFromSpeeds(new Array<number>(3000).fill(3)));
    expect(result).not.toBeNull();
    expect(result?.confident).toBe(false);
    expect(result?.warnings.some((w) => w.code === "unclear-boundary")).toBe(true);
  });

  it("flags the boundary when a run does not fit", () => {
    // Run 3 is 1500 m. The cheapest cut stretches station 2 into run 3, and
    // the start of run 3 (boundary 4) then has no clear change of pace.
    const speeds: number[] = [];
    for (let i = 0; i < 8; i++) {
      const metres = i === 2 ? 1500 : 1000;
      for (let s = 0; s < metres / 3.3; s++) speeds.push(3.3);
      for (let s = 0; s < 200; s++) speeds.push(0);
    }
    const result = splitsFromPace(activityFromSpeeds(speeds));
    expect(result?.confident).toBe(false);
    expect(result?.warnings).toContainEqual({ code: "unclear-boundary", boundary: 4 });
  });

  it("returns null without distance or when too short for a race", () => {
    expect(splitsFromPace({ points: [{ time: 0 }, { time: 3000 }], laps: [] })).toBeNull();
    expect(splitsFromPace(activityFromSpeeds(new Array<number>(600).fill(3)))).toBeNull();
    expect(splitsFromPace({ points: [], laps: [] })).toBeNull();
  });

  it("uses the recorded distance when it is not just the sum of raw positions", () => {
    // Positions jump around while the recorded distance is clean: the distance wins.
    const { activity, boundaries: truth } = idealRace(3.3, 200);
    const noisy = {
      ...activity,
      points: activity.points.map((p, i) => ({ ...p, latitude: 41 + (i % 2) * 0.0001, longitude: 2 })),
    };
    const result = splitsFromPace(noisy);
    boundaries(result?.segments ?? []).forEach((t, i) => expect(Math.abs(t - (truth[i] as number))).toBeLessThanOrEqual(5));
  });
});
