// Measures splitsFromLaps when lap presses are missing, extra, or both, with
// and without distance, and how much of it depends on the heart rate. The tests
// use a sample of the files. This prints the tables of docs/accuracy.md, in
// about two minutes:
//
//   PRESS_FILES=50 npx vitest run tests/splits-laps-presses.test.ts --silent=false
//
// PRESS_SEED=<number> draws other races, to try the method on some nobody has looked at.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEED,
  SCENARIOS,
  STATIONS,
  mulberry32,
  scenarioSeed,
  simulate,
  type Scenario,
  type Simulation,
} from "../scripts/make-race-files";
import { findSplits } from "../src/app/session";
import { parseFit } from "../src/parsers/fit";
import { IMPOSSIBLE_RUN_SECONDS } from "../src/splits/lap-times";
import { splitsFromLaps, type LapSplits } from "../src/splits/laps";
import { raceOrder, type Activity, type Lap } from "../src/types";

/** A boundary further off than this means the laps were lined up wrongly. */
const WRONG_SECONDS = 60;
const FILES_PER_SCENARIO = Number(process.env.PRESS_FILES ?? 6);
const SEED = Number(process.env.PRESS_SEED ?? DEFAULT_SEED + 5000);
/** Fewer for the heart rate, which reads every file six times. */
const HEART_RATE_FILES = Number(process.env.PRESS_FILES ?? 2);

type Distance = "recorded" | "zero" | "absent";
/** "simple" is the heart rate of the synthetic files. See harderHeartRate for the other model. */
type HeartRate = "simple" | "harder" | "none";

function toActivity(sim: Simulation, laps: Lap[], distance: Distance, heartRate: HeartRate = "simple"): Activity {
  const harder = heartRate === "harder" ? harderHeartRate(sim) : [];
  return {
    points: sim.samples.map((s, i) => ({
      time: s.time,
      ...(heartRate === "none" ? {} : { heartRate: harder[i] ?? s.heartRate }),
      ...(distance === "recorded" ? { distance: s.metres } : distance === "zero" ? { distance: 0 } : {}),
    })),
    laps,
  };
}

/** The three scenarios with every press made: the missed ones are added by each case. */
const FIXED: Scenario[] = SCENARIOS.map((s) => ({ ...s, missedPressAfter: [] }));

/**
 * An athlete drawn at random around the scenarios, so the method is not only
 * measured on the three sets of paces it was developed with. Assumptions, like
 * the scenarios themselves: 3:45 to 7:30 per km, each run 0 to 4% slower than
 * the one before, and each station between 0.6 and 1.6 times the scenarios' mean.
 */
function variedScenario(seed: number): Scenario {
  const rng = mulberry32(seed);
  const between = (low: number, high: number) => low + (high - low) * rng();
  return {
    ...FIXED[0]!,
    id: "varied",
    runPace: between(225, 450),
    easyPace: between(360, 480),
    fatiguePerRun: between(0, 0.04),
    variability: between(0.03, 0.12),
    stationSeconds: raceOrder()
      .filter((s) => s.kind === "station")
      .map((_, i) => (between(0.6, 1.6) * FIXED.reduce((sum, s) => sum + s.stationSeconds[i]!, 0)) / FIXED.length),
    maxPressDelay: 6,
    warmupLoops: rng() < 0.3 ? 4 : 0,
    cooldownLoops: rng() < 0.3 ? 2 : 0,
  };
}

/**
 * A heart rate that is harder to read than the one of the synthetic files. It
 * moves more from one segment to the next (spread 6%), takes 45 s instead of 30
 * to follow the effort, the warm-up and the cool-down are closer to the race
 * (78% and 70% of the maximum instead of 68% and 60%), it takes 90 s to
 * recover, and the reading wanders by a few beats. Assumptions too.
 */
function harderHeartRate(sim: Simulation): number[] {
  const rng = mulberry32(sim.seed + 13);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  const { maxHeartRate, restingHeartRate } = sim.scenario;
  const targets = sim.segments.map((s) => {
    const share = s.kind === "run" ? 0.84 + 0.01 * s.index : STATIONS[s.index - 1]!.heartRateShare;
    return maxHeartRate * Math.min(1, share * (1 + 0.06 * normal()));
  });
  let heartRate = restingHeartRate;
  let wander = 0;
  let previous = 0;
  return sim.samples.map(({ time }) => {
    const i = sim.segments.findIndex((s) => time >= s.start && time < s.end);
    const after = time >= sim.raceEnd;
    const target = after ? 0.7 * maxHeartRate : (targets[i] ?? 0.78 * maxHeartRate);
    heartRate += (target - heartRate) * (1 - Math.exp((previous - time) / (after ? 90 : 45)));
    wander = 0.95 * wander + normal();
    previous = time;
    return Math.round(heartRate + wander + 1.5 * normal());
  });
}

/** The same race, with the athlete standing still for a while before stopping the watch. For races without a cool-down. */
function standAfterFinish(sim: Simulation, seconds: number): Simulation {
  const samples = [...sim.samples];
  const last = samples.at(-1)!;
  const rest = 0.6 * sim.scenario.maxHeartRate;
  for (let t = sim.scenario.sampleSeconds; t <= seconds; t += sim.scenario.sampleSeconds) {
    samples.push({ ...last, time: last.time + t, heartRate: Math.round(rest + (last.heartRate - rest) * Math.exp(-t / 30)) });
  }
  return { ...sim, samples, totalSeconds: samples.at(-1)!.time };
}

/** Removes one press between two segments: the two laps become one. Never the race start or end. */
function missPress(laps: Lap[], sim: Simulation, rng: () => number): Lap[] {
  const inside = laps
    .map((lap, i) => ({ i, time: lap.end }))
    .filter(({ time, i }) => i < laps.length - 1 && time > sim.raceStart + 30 && time < sim.raceEnd - 30);
  const { i } = inside[Math.floor(rng() * inside.length)]!;
  return [...laps.slice(0, i), { start: laps[i]!.start, end: laps[i + 1]!.end }, ...laps.slice(i + 2)];
}

/** Adds one press somewhere in the middle of a lap, at 20 to 80% of it. */
function pressInside(laps: Lap[], rng: () => number): Lap[] {
  const i = Math.floor(rng() * laps.length);
  const lap = laps[i]!;
  const cut = Math.round(lap.start + (0.2 + 0.6 * rng()) * (lap.end - lap.start));
  return [...laps.slice(0, i), { start: lap.start, end: cut }, { start: cut, end: lap.end }, ...laps.slice(i + 1)];
}

/** Adds one press 2 to 10 seconds after a real one: a button pressed twice. */
function pressTwice(laps: Lap[], rng: () => number): Lap[] {
  const i = 1 + Math.floor(rng() * (laps.length - 1));
  const lap = laps[i]!;
  const cut = lap.start + 2 + Math.floor(9 * rng());
  return [...laps.slice(0, i), { start: lap.start, end: cut }, { start: cut, end: lap.end }, ...laps.slice(i + 1)];
}

interface File {
  sim: Simulation;
  laps: Lap[];
}

type Case = { name: string; laps: (sim: Simulation, rng: () => number) => Lap[] };

const CASES: Case[] = [
  { name: "Every press", laps: (sim) => sim.laps },
  { name: "1 missed", laps: (sim, rng) => missPress(sim.laps, sim, rng) },
  { name: "1 extra, inside a lap", laps: (sim, rng) => pressInside(sim.laps, rng) },
  { name: "1 extra, button pressed twice", laps: (sim, rng) => pressTwice(sim.laps, rng) },
  { name: "1 missed and 1 extra inside a lap", laps: (sim, rng) => pressInside(missPress(sim.laps, sim, rng), rng) },
  { name: "1 missed and 1 pressed twice", laps: (sim, rng) => pressTwice(missPress(sim.laps, sim, rng), rng) },
];

function files(population: "fixed" | "varied", { laps }: Case, perScenario = FILES_PER_SCENARIO): File[] {
  const out: File[] = [];
  for (let position = 0; position < FIXED.length; position++) {
    for (let k = 0; k < perScenario; k++) {
      const seed = scenarioSeed(SEED + k, position);
      const sim = simulate(population === "fixed" ? FIXED[position]! : variedScenario(seed + 7), seed);
      out.push({ sim, laps: laps(sim, mulberry32(seed + 11)) });
    }
  }
  return out;
}

/**
 * The two endings that look the same without heart rate: one lap too many, and
 * no distance in it. Both on the same races, none with a cool-down.
 */
function endings(population: "fixed" | "varied"): { pressInLastStation: File[]; standingAfterFinish: File[] } {
  const out = { pressInLastStation: [] as File[], standingAfterFinish: [] as File[] };
  for (let position = 0; position < FIXED.length; position++) {
    for (let k = 0; k < HEART_RATE_FILES; k++) {
      const seed = scenarioSeed(SEED + k, position);
      const scenario = population === "fixed" ? FIXED[position]! : variedScenario(seed + 7);
      const sim = simulate({ ...scenario, cooldownLoops: 0 }, seed);
      const rng = mulberry32(seed + 17);
      const last = sim.laps.at(-1)!;
      const before = sim.laps.slice(0, -1);
      const cut = Math.round(last.start + (0.2 + 0.6 * rng()) * (last.end - last.start));
      out.pressInLastStation.push({ sim, laps: [...before, { start: last.start, end: cut }, { start: cut, end: last.end }] });
      const longer = standAfterFinish(sim, 60 + Math.floor(241 * rng()));
      const press = sim.raceEnd + Math.floor(7 * rng());
      out.standingAfterFinish.push({ sim: longer, laps: [...before, { start: last.start, end: press }, { start: press, end: longer.totalSeconds }] });
    }
  }
  return out;
}

interface Score {
  files: number;
  noResult: number;
  wrong: number;
  /** Files whose race start or race end is wrong. */
  wrongEnds: number;
  wrongSegments: number;
  confident: number;
  wrongConfident: number;
  impossibleRuns: number;
  impossibleWithoutWarning: number;
  estimated: number[];
}

function warned(result: LapSplits, index: number): boolean {
  return result.warnings.some((w) => w.code === "impossible-time" && w.segment.kind === "run" && w.segment.index === index);
}

function measure(set: File[], distance: Distance, heartRate?: HeartRate): Score {
  const score: Score = {
    files: set.length,
    noResult: 0,
    wrong: 0,
    wrongEnds: 0,
    wrongSegments: 0,
    confident: 0,
    wrongConfident: 0,
    impossibleRuns: 0,
    impossibleWithoutWarning: 0,
    estimated: [],
  };
  for (const { sim, laps } of set) {
    const result = splitsFromLaps(toActivity(sim, laps, distance, heartRate));
    if (!result) {
      score.noResult++;
      score.wrong++;
      continue;
    }
    const truth = [sim.raceStart, ...sim.segments.map((s) => s.end)];
    const errors = result.boundaries.map((b, i) => Math.abs(b.time - truth[i]!));
    result.boundaries.forEach((b, i) => b.source === "estimated" && score.estimated.push(errors[i]!));
    const wrong = errors.some((e) => e > WRONG_SECONDS);
    if (wrong) score.wrong++;
    if (Math.max(errors[0]!, errors.at(-1)!) > WRONG_SECONDS) score.wrongEnds++;
    score.wrongSegments += result.segments.filter((_, i) => Math.max(errors[i]!, errors[i + 1]!) > WRONG_SECONDS).length;
    if (result.confident) score.confident++;
    if (wrong && result.confident) score.wrongConfident++;
    for (const s of result.segments) {
      if (s.kind !== "run" || s.end - s.start >= IMPOSSIBLE_RUN_SECONDS) continue;
      score.impossibleRuns++;
      if (!warned(result, s.index)) score.impossibleWithoutWarning++;
    }
  }
  return score;
}

const mean = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : "-");

describe("measured error with missed and extra presses", () => {
  for (const population of ["fixed", "varied"] as const) {
    for (const distance of ["recorded", "zero"] as const) {
      it(`${population} athletes, distance ${distance}`, { timeout: 120_000 }, () => {
        const rows = CASES.map((c) => ({ name: c.name, score: measure(files(population, c), distance) }));
        console.log(
          [
            `${population} athletes, distance ${distance}`,
            "| Case | Files | Wrong | Wrong start or end | Wrong segments per file | Confident | Wrong and confident | Runs under 2 min | without a warning | Mean error of estimated boundaries |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
            ...rows.map(
              ({ name, score: s }) =>
                `| ${name} | ${s.files} | ${s.wrong} | ${s.wrongEnds} | ${(s.wrongSegments / s.files).toFixed(2)} | ${s.confident} | ${s.wrongConfident} | ${s.impossibleRuns} | ${s.impossibleWithoutWarning} | ${mean(s.estimated)} s |`,
            ),
          ].join("\n"),
        );
        // Shares a little above the measured ones, as a guard against regressions.
        const allowed = distance === "recorded" ? [0, 0.02, 0.02, 0, 0.06, 0.02] : [0, 0.06, 0.02, 0, 0.12, 0.06];
        rows.forEach(({ name, score }, i) => {
          expect(score.noResult, name).toBe(0);
          expect(score.wrong / score.files, name).toBeLessThanOrEqual(allowed[i]!);
          expect(score.wrongConfident, name).toBe(0);
          expect(score.impossibleWithoutWarning, name).toBe(0);
          if (distance === "zero") expect(score.confident, name).toBe(0);
        });
      });
    }
  }
});

describe("how much depends on the heart rate", () => {
  it("measures every case without it, with the simple model and with the harder one", { timeout: 240_000 }, () => {
    const populations = ["fixed", "varied"] as const;
    const ends = populations.map(endings);
    const cases = [
      ...CASES.map((c) => ({ name: c.name, set: populations.flatMap((p) => files(p, c, HEART_RATE_FILES)) })),
      { name: "1 extra, in the last station", set: ends.flatMap((e) => e.pressInLastStation) },
      { name: "Finish pressed, then standing still", set: ends.flatMap((e) => e.standingAfterFinish) },
    ];
    const kinds = ["none", "simple", "harder"] as const;
    const rows = cases.map(({ name, set }) => ({
      name,
      files: set.length,
      scores: (["recorded", "zero"] as const).map((distance) => kinds.map((kind) => measure(set, distance, kind))),
    }));
    console.log(
      [
        "| Case | Files | With distance: none / simple / harder | Without distance: none / simple / harder |",
        "| --- | --- | --- | --- |",
        ...rows.map(({ name, files, scores }) => `| ${name} | ${files} | ${scores.map((s) => s.map((x) => x.wrong).join(" / ")).join(" | ")} |`),
      ].join("\n"),
    );
    for (const { name, scores } of rows) {
      for (const [none, simple, harder] of scores as Array<[Score, Score, Score]>) {
        expect(simple.wrong, name).toBeLessThanOrEqual(none.wrong);
        expect(harder.wrong, name).toBeLessThanOrEqual(none.wrong);
        for (const score of [none, simple, harder]) expect(score.wrongConfident, name).toBe(0);
      }
    }
  });
});

/** What the page tells the user to check, next to what is really wrong. */
interface Pointing {
  /** Files with a boundary more than 60 s off, and those of them where the page names a wrong time. */
  wrong: number;
  wrongNamed: number;
  /** Files with every boundary right, those of them where the page names a time, and how many it names in all. */
  right: number;
  rightNamed: number;
  timesNamed: number;
  wrongConfident: number;
}

function pointing(set: File[], distance: Distance, heartRate: HeartRate): Pointing {
  const out: Pointing = { wrong: 0, wrongNamed: 0, right: 0, rightNamed: 0, timesNamed: 0, wrongConfident: 0 };
  for (const { sim, laps } of set) {
    const { segments, check, confident } = findSplits(toActivity(sim, laps, distance, heartRate))!;
    const off = segments.map((s, i) =>
      Math.max(Math.abs(s.start - sim.segments[i]!.start), Math.abs(s.end - sim.segments[i]!.end)),
    );
    if (off.some((seconds) => seconds > WRONG_SECONDS)) {
      out.wrong++;
      if (confident) out.wrongConfident++;
      if (check.some((i) => off[i]! > WRONG_SECONDS)) out.wrongNamed++;
    } else {
      out.right++;
      if (check.length > 0) out.rightNamed++;
      out.timesNamed += check.length;
    }
  }
  return out;
}

describe("pointing at the time that is wrong", () => {
  it("names a wrong time in most wrong results", { timeout: 240_000 }, () => {
    const populations = ["fixed", "varied"] as const;
    const sets: Array<{ name: string; distance: Distance; set: File[] }> = [
      { name: "1 extra, with distance", test: CASES[2]!, distance: "recorded" as const },
      { name: "1 extra, without distance", test: CASES[2]!, distance: "zero" as const },
      { name: "1 missed and 1 extra, without distance", test: CASES[4]!, distance: "zero" as const },
      { name: "Every press, without distance", test: CASES[0]!, distance: "zero" as const },
    ].map(({ name, test, distance }) => {
      const set = populations.flatMap((p) => files(p, test, HEART_RATE_FILES));
      return { name, distance, set };
    });
    sets.push({ name: "1 extra in the last station, without distance", distance: "zero", set: populations.flatMap((p) => endings(p).pressInLastStation) });
    const rows = sets.flatMap(({ name, distance, set }) =>
      (["none", "simple", "harder"] as const).map((heart) => ({ name, heart, result: pointing(set, distance, heart) })),
    );
    console.log(
      [
        "| Case | Heart rate | Wrong | of which a wrong time is named | Right | of which a time is named | Times named per right file |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        ...rows.map(
          ({ name, heart, result: r }) =>
            `| ${name} | ${heart} | ${r.wrong} | ${r.wrongNamed} | ${r.right} | ${r.rightNamed} | ${(r.timesNamed / r.right).toFixed(1)} |`,
        ),
      ].join("\n"),
    );
    const sum = (key: keyof Pointing) => rows.reduce((total, { result }) => total + result[key], 0);
    expect(sum("wrong")).toBeGreaterThan(0);
    expect(sum("wrongNamed") / sum("wrong")).toBeGreaterThanOrEqual(0.85);
    expect(sum("wrongConfident")).toBe(0);
    // A race with every press names a time for nothing in about a third of the files without heart rate, and in few with an easy one.
    for (const { name, heart, result } of rows.filter((r) => r.name.startsWith("Every press"))) {
      expect(result.rightNamed / result.right, `${name}, ${heart}`).toBeLessThanOrEqual(heart === "simple" ? 0.05 : 0.5);
    }
  });
});

/** Laps one after another from 0, with these durations. */
function lapsOf(...seconds: number[]): Lap[] {
  let time = 0;
  return seconds.map((s) => ({ start: time, end: (time += s) }));
}

/** Splits of a file without distance. */
function splitTimes(...seconds: number[]): LapSplits {
  return splitsFromLaps({ points: [], laps: lapsOf(...seconds) })!;
}

const times = (result: LapSplits) => result.segments.map((s) => Math.round(s.end - s.start));

describe("laps without distance", () => {
  // run, station, run, station...
  const RACE = [300, 260, 305, 150, 310, 210, 315, 280, 320, 290, 325, 100, 330, 200, 335, 400];

  it("keeps 16 laps that look like a race as they are", () => {
    const result = splitTimes(...RACE);
    expect(times(result)).toEqual(RACE);
    expect(result.warnings).toEqual([{ code: "no-distance" }]);
    expect(result.confident).toBe(false);
  });

  it("finds one extra and one missed press that leave 16 laps", () => {
    // Station 1 is pressed at 90 s, and nothing is pressed between run 5 and station 5.
    const laps = [300, 90, 170, 305, 150, 310, 210, 315, 280, 320 + 290, 325, 100, 330, 200, 335, 400];
    expect(laps).toHaveLength(16);
    const result = splitTimes(...laps);
    expect(result.warnings).toEqual([
      { code: "no-distance" },
      { code: "extra-lap-press", segment: { kind: "station", index: 1 } },
      { code: "missed-lap-press", segment: { kind: "run", index: 5 } },
    ]);
    times(result).forEach((s, i) => expect(Math.abs(s - RACE[i]!), `segment ${i + 1}`).toBeLessThan(15));
    expect(result.boundaries.filter((b) => b.source === "estimated")).toHaveLength(1);
    expect(result.confident).toBe(false);
  });

  it("finds the missed press when it comes before the extra one", () => {
    const laps = [300, 260, 305 + 150, 310, 210, 315, 280, 320, 290, 325, 100, 330, 200, 335, 6, 394];
    const result = splitTimes(...laps);
    expect(result.warnings.map((w) => w.code)).toEqual(["no-distance", "missed-lap-press", "extra-lap-press"]);
    times(result).forEach((s, i) => expect(Math.abs(s - RACE[i]!), `segment ${i + 1}`).toBeLessThan(15));
  });

  it("finds both presses in a file from the HIIT mode of a watch, which has no laps and no distance", () => {
    const file = (name: string) => readFileSync(new URL(`./fixtures/hiit/hiit-missed-and-extra${name}`, import.meta.url));
    const bytes = file(".fit");
    const activity = parseFit(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const truth: Array<{ end: number }> = JSON.parse(file(".truth.json").toString("utf8")).segments;
    const result = splitsFromLaps(activity)!;
    expect(result.warnings.map((w) => w.code)).toEqual(["no-distance", "missed-lap-press", "extra-lap-press"]);
    result.segments.forEach((s, i) => expect(Math.abs(s.end - truth[i]!.end), `segment ${i + 1}`).toBeLessThan(15));
  });

  it("accepts one run that is much slower than the rest", () => {
    const race = [...RACE];
    race[8] = 450;
    expect(times(splitTimes(...race))).toEqual(race);
  });

  it("treats a distance of zero, a constant one and none in the same way", () => {
    const laps = lapsOf(300, 90, 170, 305, 150, 310, 210, 315, 280, 610, 325, 100, 330, 200, 335, 400);
    const times = Array.from({ length: 900 }, (_, i) => i * 5);
    const without = splitsFromLaps({ points: times.map((time) => ({ time })), laps });
    expect(without!.warnings[0]).toEqual({ code: "no-distance" });
    for (const distance of [0, 12]) {
      expect(splitsFromLaps({ points: times.map((time) => ({ time, distance })), laps })).toEqual(without);
    }
  });

  it("warns about every run under two minutes when no line-up avoids them", () => {
    const result = splitTimes(...new Array<number>(16).fill(60));
    const short = result.segments.filter((s) => s.kind === "run" && s.end - s.start < IMPOSSIBLE_RUN_SECONDS);
    expect(short.length).toBeGreaterThan(0);
    expect(result.warnings.filter((w) => w.code === "impossible-time")).toEqual(
      short.map((s) => ({ code: "impossible-time", segment: { kind: "run", index: s.index } })),
    );
    expect(result.confident).toBe(false);
  });

  it("gives ordered boundaries inside the file for any laps, and warns about every impossible run", () => {
    const rng = mulberry32(22);
    for (let file = 0; file < 60; file++) {
      const count = 6 + Math.floor(rng() * 30);
      const laps = lapsOf(...Array.from({ length: count }, () => 1 + Math.floor((rng() < 0.3 ? 20 : 700) * rng())));
      const result = splitsFromLaps({ points: [], laps })!;
      expect(result.segments).toHaveLength(16);
      expect(result.confident).toBe(false);
      result.boundaries.forEach((b, i) => {
        if (i > 0) expect(b.time).toBeGreaterThan(result.boundaries[i - 1]!.time);
      });
      expect(result.boundaries.at(-1)!.time).toBeLessThanOrEqual(laps.at(-1)!.end);
      for (const s of result.segments) {
        if (s.kind === "run" && s.end - s.start < IMPOSSIBLE_RUN_SECONDS) expect(warned(result, s.index)).toBe(true);
      }
    }
  });
});

describe("laps with distance", () => {
  it("does not mark a run that holds part of a station as confident", () => {
    // Rowing station: a press 97 s before its end instead of at it. The distance alone fits.
    const sim = simulate(FIXED[1]!, 1);
    const i = sim.laps.findIndex((lap) => Math.abs(lap.end - sim.segments[9]!.end) <= FIXED[1]!.maxPressDelay);
    const laps = sim.laps.map((lap) => ({ ...lap }));
    laps[i]!.end -= 97;
    laps[i + 1]!.start -= 97;
    expect(splitsFromLaps(toActivity(sim, sim.laps, "recorded"))!.confident).toBe(true);
    expect(splitsFromLaps(toActivity(sim, laps, "recorded"))!.confident).toBe(false);
  });

  it("does not take a lap of a few seconds for a station", () => {
    // The button is pressed twice after the last run of a race that ends with a cool-down lap.
    const sim = simulate(FIXED[2]!, 1);
    const last = sim.laps.length - 2;
    const lap = sim.laps[last]!;
    const laps = [...sim.laps.slice(0, last), { start: lap.start, end: lap.start + 4 }, { start: lap.start + 4, end: lap.end }, ...sim.laps.slice(last + 1)];
    const result = splitsFromLaps(toActivity(sim, laps, "recorded"))!;
    expect(result.boundaries.at(-1)!.time).toBe(lap.end);
    expect(result.warnings.map((w) => w.code)).toContain("extra-lap-press");
  });
});
