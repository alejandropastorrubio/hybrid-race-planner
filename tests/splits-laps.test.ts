import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTcx } from "../src/parsers/tcx";
import { DEFAULT_SEED, FIXTURES_DIR, SCENARIOS, mulberry32, scenarioSeed, simulate, type Scenario, type Simulation } from "../scripts/make-race-files";
import { distanceAt, splitsFromLaps, type LapSplits } from "../src/splits/laps";
import { raceOrder, type Activity } from "../src/types";

/** What a TCX parser returns for a simulated file with laps. */
function toActivity(sim: Simulation, options: { distanceScale?: number } = {}): Activity {
  const scale = options.distanceScale ?? 1;
  return {
    points: sim.samples.map((s) => ({ time: s.time, distance: s.metres * scale, heartRate: s.heartRate })),
    laps: sim.laps.map((lap) => ({ ...lap })),
  };
}

const trueBoundaries = (sim: Simulation) => [sim.raceStart, ...sim.segments.map((s) => s.end)];

interface Errors {
  lap: number[];
  estimated: number[];
}

function errors(sim: Simulation, result: LapSplits): Errors {
  const truth = trueBoundaries(sim);
  const out: Errors = { lap: [], estimated: [] };
  result.boundaries.forEach((b, i) => out[b.source].push(Math.abs(b.time - truth[i]!)));
  return out;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : NaN);
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
};

/** Splits one lap in two at a random time, as an accidental double press. */
function withExtraPress(activity: Activity, rng: () => number): Activity {
  const laps = [...activity.laps];
  const i = Math.floor(rng() * laps.length);
  const lap = laps[i]!;
  const cut = Math.round(lap.start + (0.2 + 0.6 * rng()) * (lap.end - lap.start));
  laps.splice(i, 1, { start: lap.start, end: cut }, { start: cut, end: lap.end });
  return { ...activity, laps };
}

function randomMissedPresses(rng: () => number, count: number): Scenario["missedPressAfter"] {
  // Never the last segment: its end is the watch stop, not a press.
  const order = raceOrder().slice(0, -1);
  const picked = new Set<number>();
  while (picked.size < count) picked.add(Math.floor(rng() * order.length));
  return [...picked].map((i) => order[i]!);
}

describe("splitsFromLaps on the fixture scenarios", () => {
  SCENARIOS.forEach((scenario, position) => {
    it(`${scenario.id}: finds all 16 segments within the lap press delay`, () => {
      const sim = simulate(scenario, scenarioSeed(DEFAULT_SEED, position));
      const result = splitsFromLaps(toActivity(sim))!;
      expect(result.segments.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
      const e = errors(sim, result);
      expect(e.lap.length + e.estimated.length).toBe(17);
      expect(max(e.lap)).toBeLessThanOrEqual(scenario.maxPressDelay);
      expect(e.estimated).toHaveLength(scenario.missedPressAfter.length);
      if (e.estimated.length) expect(max(e.estimated)).toBeLessThan(20);
      expect(result.confident).toBe(scenario.missedPressAfter.length === 0);
    });
  });

  it("reports the warm-up and cool-down laps of the simulation and the missed press of the steady race", () => {
    const simulation = simulate(SCENARIOS[2]!, scenarioSeed(DEFAULT_SEED, 2));
    expect(splitsFromLaps(toActivity(simulation))!.warnings).toEqual([
      { code: "laps-before-race", laps: 1 },
      { code: "laps-after-race", laps: 1 },
    ]);
    const steady = simulate(SCENARIOS[1]!, scenarioSeed(DEFAULT_SEED, 1));
    expect(splitsFromLaps(toActivity(steady))!.warnings).toEqual([
      { code: "missed-lap-press", segment: { kind: "station", index: 5 } },
    ]);
  });
});

describe("splitsFromLaps on the committed TCX files, read by the TCX parser", () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.id}.laps.tcx`, () => {
      const bytes = readFileSync(join(FIXTURES_DIR, `${scenario.id}.laps.tcx`));
      const activity = parseTcx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const truth = JSON.parse(readFileSync(join(FIXTURES_DIR, `${scenario.id}.truth.json`), "utf8"));
      const expected = [truth.raceStart, ...truth.segments.map((s: { end: number }) => s.end)];
      const result = splitsFromLaps(activity)!;
      const errors = result.boundaries.map((b, i) => Math.abs(b.time - expected[i]!));
      const fromLaps = errors.filter((_, i) => result.boundaries[i]!.source === "lap");
      const estimated = errors.filter((_, i) => result.boundaries[i]!.source === "estimated");
      expect(Math.max(...fromLaps)).toBeLessThanOrEqual(scenario.maxPressDelay);
      expect(estimated).toHaveLength(scenario.missedPressAfter.length);
      for (const e of estimated) expect(e).toBeLessThan(20);
    });
  }

  it("cannot split a TCX without laps: one lap is too few", () => {
    const bytes = readFileSync(join(FIXTURES_DIR, "race-fast.nolaps.tcx"));
    const activity = parseTcx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(splitsFromLaps(activity)).toBeNull();
  });
});

describe("splitsFromLaps edge cases", () => {
  it("returns null when there are too few laps", () => {
    expect(splitsFromLaps({ points: [], laps: [{ start: 0, end: 3600 }] })).toBeNull();
  });

  it("maps 16 laps in order when the file has no distance", () => {
    const laps = Array.from({ length: 16 }, (_, i) => ({ start: i * 100, end: (i + 1) * 100 }));
    const result = splitsFromLaps({ points: [{ time: 0 }, { time: 1600 }], laps })!;
    expect(result.segments.map((s) => s.start)).toEqual(laps.map((l) => l.start));
    expect(result.warnings).toEqual([{ code: "no-distance" }]);
    expect(result.confident).toBe(false);
  });

  it("ignores laps of zero length", () => {
    const sim = simulate(SCENARIOS[0]!, scenarioSeed(DEFAULT_SEED, 0));
    const activity = toActivity(sim);
    activity.laps.splice(3, 0, { start: activity.laps[3]!.start, end: activity.laps[3]!.start });
    expect(splitsFromLaps(activity)!.confident).toBe(true);
  });

  it("interpolates distance between points", () => {
    const points = [
      { time: 0, distance: 0 },
      { time: 10, distance: 50 },
    ];
    expect(distanceAt(points, 4)).toBe(20);
    expect(distanceAt(points, -1)).toBe(0);
    expect(distanceAt(points, 99)).toBe(50);
  });
});

// The measurement asked for by the roadmap: error against the true splits on
// many simulated files with laps. Run: npx vitest run tests/splits-laps.test.ts
describe("measured error on simulated files with laps", () => {
  const SEEDS = 50;
  // allowedWrong is the measured count, kept as a guard against regressions.
  // The known failures: an extra press during the last station looks like a
  // lap after the race (the station adds no distance), and an extra press
  // inside a lap that already hides a missed press leaves a misplaced boundary.
  const variants: Array<{
    name: string;
    allowedWrong: number;
    make: (scenario: Scenario, seed: number) => { sim: Simulation; activity: Activity };
  }> = [
    {
      name: "as recorded",
      allowedWrong: 0,
      make: (scenario, seed) => {
        const sim = simulate(scenario, seed);
        return { sim, activity: toActivity(sim) };
      },
    },
    {
      name: "1 missed press",
      allowedWrong: 0,
      make: (scenario, seed) => {
        const sim = simulate({ ...scenario, missedPressAfter: randomMissedPresses(mulberry32(seed + 1), 1) }, seed);
        return { sim, activity: toActivity(sim) };
      },
    },
    {
      name: "2 missed presses",
      allowedWrong: 1,
      make: (scenario, seed) => {
        const sim = simulate({ ...scenario, missedPressAfter: randomMissedPresses(mulberry32(seed + 2), 2) }, seed);
        return { sim, activity: toActivity(sim) };
      },
    },
    {
      name: "1 extra press",
      allowedWrong: 19,
      make: (scenario, seed) => {
        const sim = simulate(scenario, seed);
        return { sim, activity: withExtraPress(toActivity(sim), mulberry32(seed + 3)) };
      },
    },
    {
      name: "watch reads 10% short",
      allowedWrong: 0,
      make: (scenario, seed) => {
        const sim = simulate(scenario, seed);
        return { sim, activity: toActivity(sim, { distanceScale: 0.9 }) };
      },
    },
  ];

  const rows: string[] = [];
  for (const variant of variants) {
    it(variant.name, () => {
      const lap: number[] = [];
      const estimated: number[] = [];
      let wrong = 0;
      let wrongButConfident = 0;
      let confident = 0;
      let files = 0;
      SCENARIOS.forEach((scenario, position) => {
        for (let k = 0; k < SEEDS; k++) {
          const seed = scenarioSeed(DEFAULT_SEED + 1000 + k, position);
          const { sim, activity } = variant.make(scenario, seed);
          const result = splitsFromLaps(activity);
          files++;
          if (!result) {
            wrong++;
            continue;
          }
          const e = errors(sim, result);
          if (result.confident) confident++;
          // A boundary more than 60 s off means the laps were lined up wrongly.
          if ([...e.lap, ...e.estimated].some((x) => x > 60)) {
            wrong++;
            if (result.confident) wrongButConfident++;
          }
          lap.push(...e.lap);
          estimated.push(...e.estimated);
        }
      });
      const f = (x: number) => (Number.isNaN(x) ? "-" : x.toFixed(1));
      rows.push(
        `| ${variant.name} | ${files} | ${wrong} | ${wrongButConfident} | ${confident} | ${f(mean(lap))} | ${f(max(lap))} | ${estimated.length} | ${f(mean(estimated))} | ${f(quantile(estimated, 0.95))} | ${f(max(estimated))} |`,
      );
      expect(wrong).toBeLessThanOrEqual(variant.allowedWrong);
    });
  }

  it("prints the table", () => {
    console.log(
      [
        "| Variant | Files | Wrongly lined up | of which marked confident | Marked confident | Lap boundary mean error (s) | max | Estimated boundaries | mean error (s) | 95th percentile | max |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ...rows,
      ].join("\n"),
    );
  });
});
