import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES, t } from "../src/i18n";
import { NO_OWN_NAMES, stationNames, withStationName } from "../src/stations";
import {
  ALL_FOCUSES,
  FADE_LIMIT,
  RACE_AMOUNTS,
  RUNS,
  SESSIONS_PER_WEEK,
  makeTraining,
  newTraining,
  nextSession,
  parseCount,
  readTraining,
  runFade,
  shareFaster,
  suggestFocuses,
  writeTraining,
  type Block,
  type Focus,
  type Session,
} from "../src/training";
import { sessionLines as linesOf, sessionTitle, tipLines, type TrainingWords } from "../src/training-text";

const WALL_BALLS = 8;
/** The lines with plain spaces: a number and its unit have one that does not break. */
const sessionLines: typeof linesOf = (...args) => linesOf(...args).map((line) => line.replaceAll("\u00a0", " "));
const nobody = ALL_FOCUSES.map(() => null);
/** 16 times with runs of these seconds and stations of 4 minutes. */
const race = (...runs: number[]) => runs.flatMap((run) => [run, 240]);

describe("the place among the others", () => {
  it("is the part of the others who were faster", () => {
    expect(shareFaster(1, 1000)).toBe(0);
    expect(shareFaster(1000, 1000)).toBe(1);
    expect(shareFaster(800, 1000)).toBeCloseTo(0.8, 2);
    expect(shareFaster(2, 3)).toBe(0.5);
  });

  it.each([[0, 10], [11, 10], [1, 1], [1.5, 10], [null, 10], [3, null], [-1, 10], [NaN, 10]])("says nothing for place %s of %s", (place, athletes) => {
    expect(shareFaster(place, athletes)).toBeNull();
  });

  it.each([["800", 800], [" 1,200 ", 1200], ["1.200", 1200], ["1 200", 1200], ["12.5", null], ["80%", null], ["", null], ["-3", null], ["1e3", null]])(
    "reads %j as %s",
    (text, count) => expect(parseCount(text)).toBe(count),
  );
});

describe("the slowdown of the runs", () => {
  it("compares the last 3 runs with runs 2 to 4, without the first", () => {
    expect(runFade(race(100, 300, 300, 300, 300, 330, 330, 330))).toBeCloseTo(0.1);
    expect(runFade(race(900, 300, 300, 300, 300, 300, 300, 300))).toBe(0);
  });

  it("is not known while a time is missing", () => {
    const seconds: Array<number | null> = race(300, 300, 300, 300, 300, 300, 300, 300);
    seconds[14] = null;
    expect(runFade(seconds)).toBeNull();
    expect(runFade(race(300, 0, 0, 0, 300, 300, 300, 300))).toBeNull();
    expect(runFade([])).toBeNull();
  });
});

describe("the weak points", () => {
  const even = race(300, 300, 300, 300, 300, 300, 300, 300);
  const tired = race(300, 300, 300, 300, 330, 340, 350, 360);

  it("are the two where most of the others were faster", () => {
    const faster: Array<number | null> = [0.3, 0.2, null, 0.55, 0.1, 0.4, 0.2, 0.5, 0.8];
    expect(suggestFocuses(faster, tired)).toEqual({ focuses: [3, WALL_BALLS], reason: "places", fade: null });
  });

  it("do not include a point where nobody was faster", () => {
    expect(suggestFocuses([0, null, null, null, null, null, null, null, 0.1], even).focuses).toEqual([WALL_BALLS]);
  });

  it("are the runs when the last ones were much slower and there are no places", () => {
    const { focuses, reason, fade } = suggestFocuses(nobody, tired);
    expect([focuses, reason]).toEqual([[RUNS], "fade"]);
    expect(fade).toBeGreaterThan(FADE_LIMIT);
  });

  it("are left to the user when the numbers do not show one: a long station is not a weak one", () => {
    const slowStation = [...even];
    slowStation[15] = 900;
    for (const seconds of [even, slowStation, null]) {
      expect(suggestFocuses(nobody, seconds)).toEqual({ focuses: [], reason: "none", fade: null });
    }
  });
});

/** Every choice of 1 to 3 weak points. */
const CHOICES: Focus[][] = ALL_FOCUSES.flatMap((a) => [
  [a],
  ...ALL_FOCUSES.filter((b) => b > a).flatMap((b) => [[a, b], ...ALL_FOCUSES.filter((c) => c > b).map((c) => [a, b, c])]),
]);

/** How much of one race a week holds for a station, and how many metres of fast running. */
function load(sessions: Session[], week: number, station: number): { races: number; metres: number } {
  let [races, metres] = [0, 0];
  for (const block of sessions.filter((session) => session.week === week).flatMap(({ blocks }): Block[] => blocks)) {
    if (block.type === "round") metres += 1000;
    if (block.type === "repeats") metres += block.sets * block.metres;
    if (!("station" in block) || block.station !== station) continue;
    races += block.type === "station" ? block.sets * block.part : block.type === "test" ? 1 : block.part;
  }
  return { races, metres };
}

describe("the plan", () => {
  it("has the sessions asked for in each of the 4 weeks, for every choice", () => {
    expect(CHOICES).toHaveLength(9 + 36 + 84);
    for (const focuses of CHOICES) {
      for (const perWeek of SESSIONS_PER_WEEK) {
        const sessions = makeTraining(focuses, perWeek);
        expect(sessions.map(({ week }) => week)).toEqual([1, 2, 3, 4].flatMap((week) => Array(perWeek).fill(week)));
        for (const week of [1, 2, 3, 4]) {
          const kinds = sessions.filter((session) => session.week === week).map(({ kind }) => kind);
          expect(new Set(kinds).size, String(kinds)).toBe(perWeek);
        }
        for (const { blocks } of sessions) expect(blocks.length).toBeGreaterThan(0);
      }
    }
  });

  it("works on every weak station every week, and times it in the last one", () => {
    for (const focuses of CHOICES) {
      const sessions = makeTraining(focuses, 2);
      for (const station of focuses.filter((focus) => focus !== RUNS)) {
        for (const week of [1, 2, 3, 4]) expect(load(sessions, week, station).races, `${focuses} in week ${week}`).toBeGreaterThan(0);
        expect(sessions.filter(({ blocks }) => blocks.some((block) => block.type === "test" && block.station === station)).map(({ week }) => week)).toEqual([4]);
      }
    }
  });

  it("asks for more until week 3 and for less in week 4", () => {
    for (const perWeek of SESSIONS_PER_WEEK) {
      const sessions = makeTraining([WALL_BALLS], perWeek);
      const [one, two, three, four] = [1, 2, 3, 4].map((week) => load(sessions, week, WALL_BALLS)) as [Load, Load, Load, Load];
      expect(one.races).toBeLessThan(two.races);
      expect(two.races).toBeLessThan(three.races);
      expect(four.races).toBeLessThan(three.races);
      expect(one.metres).toBeLessThan(two.metres);
      expect(two.metres).toBeLessThan(three.metres);
      expect(four.metres).toBeLessThanOrEqual(three.metres / 2);
    }
  });

  it("gives the runs repeats when they are weak, with two days as well", () => {
    for (const perWeek of SESSIONS_PER_WEEK) expect(makeTraining([RUNS], perWeek).some(({ kind }) => kind === "intervals")).toBe(true);
    expect(makeTraining([RUNS, WALL_BALLS], 3).some(({ kind }) => kind === "intervals")).toBe(true);
    expect(makeTraining([WALL_BALLS], 3).some(({ kind }) => kind === "intervals")).toBe(false);
  });

  it("is the one that docs/training.md describes", () => {
    const doc = readFileSync(new URL("../docs/training.md", import.meta.url), "utf8");
    const cells = (kind: Session["kind"], focuses: Focus[], cell: (session: Session) => string) =>
      makeTraining(focuses, 4).filter((session) => session.kind === kind).map(cell).join(" | ");
    const repeats = ({ blocks: [block] }: Session) => (block?.type === "repeats" ? String(block.sets) : "?");
    expect(doc).toContain(`| 1 km repeats | ${cells("intervals", [RUNS], repeats)} |`);
    expect(doc).toContain(`| 400 m repeats | ${cells("short", [RUNS], repeats)} |`);
    expect(doc).toContain(`| Easy run | ${cells("easy", [RUNS], ({ blocks: [block] }) => (block?.type === "easy" ? `${block.minutes} min` : "?"))} |`);
    expect(doc).toContain(`| From the run into the station | ${cells("mixed", [RUNS], ({ blocks }) => `${blocks.length} rounds`)} |`);
    const parts = { 0.25: "1/4", 0.5: "1/2", 1: "1" } as const;
    const pieces = ({ blocks: [block] }: Session) => (block?.type === "station" ? `${block.sets} x ${parts[block.part]}` : "the whole station, timed");
    expect(doc).toContain(`| Your stations in pieces | ${cells("station", [WALL_BALLS], pieces)} |`);
  });

  it("refuses a list that is empty, too long or repeated", () => {
    for (const focuses of [[], [1, 2, 3, 4], [2, 2], [9], [1.5]]) expect(() => makeTraining(focuses, 3)).toThrow(RangeError);
  });
});

type Load = ReturnType<typeof load>;

describe("the words of a session", () => {
  const words = (language: TrainingWords["language"], own = NO_OWN_NAMES): TrainingWords => ({ language, own, names: stationNames(language, own) });
  const training = newTraining([2, WALL_BALLS], 2, race(300, 300, 300, 300, 300, 300, 300, 300));
  const [station, mixed] = makeTraining([2, WALL_BALLS], 2) as [Session, Session];

  it("say how much, how many times and how long to rest", () => {
    expect(sessionLines(words("en"), station, training.raceSeconds)).toEqual([
      "Sled push: 4 × 12.5 m, with 60 s of rest",
      "Wall balls: 4 × 25 reps, with 60 s of rest",
    ]);
    expect(sessionLines(words("es"), station, training.raceSeconds)[0]).toBe("Empuje de trineo: 4 × 12,5 m, con 60 s de descanso");
    expect(sessionLines(words("en"), mixed, training.raceSeconds).slice(0, 3)).toEqual([
      "Round 1: 1 km + Sled push, 12.5 m",
      "Round 2: 1 km + Wall balls, 25 reps",
      "Round 3: 1 km + Sled push, 12.5 m",
    ]);
  });

  it("compare the timed station with the race, and only when its time is known", () => {
    const test = makeTraining([WALL_BALLS], 2).find(({ week, kind }) => week === 4 && kind === "station")!;
    expect(sessionLines(words("en"), test, training.raceSeconds)).toEqual([
      "Wall balls: 100 reps in one go, and time it. In your race it took 4:00, with tired legs: today you should be faster.",
    ]);
    expect([sessionTitle(words("en"), station), sessionTitle(words("en"), test)]).toEqual(["Your stations in pieces", "Your stations, timed"]);
    expect(sessionLines(words("en"), test, newTraining([WALL_BALLS], 2, null).raceSeconds)).toEqual(["Wall balls: 100 reps in one go, and time it."]);
  });

  it("do not guess what a station with a name of the user's own asks for", () => {
    const own = withStationName(NO_OWN_NAMES, "en", 2, "Air bike");
    expect(sessionLines(words("en", own), station, training.raceSeconds)[0]).toBe("Air bike: 4 × a quarter of what your race asks for, with 60 s of rest");
    expect(tipLines(words("en", own), [RUNS, 2, WALL_BALLS]).map(({ name }) => name)).toEqual(["Running", "Wall balls"]);
  });

  it.each(LANGUAGES)("leave no placeholder empty in %s, for every session", (language) => {
    for (const own of [NO_OWN_NAMES, stationNames("en").map(() => "Bike")]) {
      for (const focuses of [[RUNS], [RUNS, 1, 2], [3, 4, 5], [6, 7, 8]]) {
        const saved = newTraining(focuses, 4, race(300, 300, 300, 300, 300, 300, 300, 300));
        const lines = makeTraining(focuses, 4).flatMap((session) => sessionLines(words(language, own), session, saved.raceSeconds));
        const tips = tipLines(words(language, own), focuses).flatMap(({ name, tip, swap }) => [name, tip, swap ?? ""]);
        for (const line of [...lines, ...tips]) expect(line).not.toMatch(/[{}]|undefined|NaN/);
      }
    }
  });

  it("use the amounts of docs/stations.md", () => {
    const table = readFileSync(new URL("../docs/stations.md", import.meta.url), "utf8");
    const rows = [...table.matchAll(/^\| \d \|.*\| ([\d,]+) (m|repetitions)\b[^|]*\|$/gm)];
    expect(rows.map(([, amount, unit]) => ({ amount: Number(amount!.replace(",", "")), unit: unit === "m" ? "metres" : "reps" }))).toEqual(RACE_AMOUNTS);
  });

  it.each(LANGUAGES)("say in %s that the plan is general and when to stop", (language) => {
    expect(t(language, "trainingCare")).toMatch(/hurts|duele|fa mal/);
  });
});

describe("keeping the plan", () => {
  const training = newTraining([WALL_BALLS, RUNS], 3, race(300, 300, 300, 300, 300, 300, 300, 300));

  it("gives the same plan back", () => {
    const ticked = { ...training, done: training.done.map((_, i) => i < 5) };
    expect(readTraining(writeTraining(ticked))).toEqual(ticked);
    expect(nextSession(ticked)).toBe(5);
    expect(ticked.focuses).toEqual([RUNS, WALL_BALLS]);
  });

  it("starts with the first session and ends with none", () => {
    expect(nextSession(training)).toBe(0);
    expect(nextSession({ ...training, done: training.done.map(() => true) })).toBeNull();
  });

  it("starts again from nothing when the saved text is not a plan", () => {
    const good = JSON.parse(writeTraining(training)) as Record<string, unknown>;
    const bad = [
      { version: 2 },
      { focuses: [] },
      { focuses: [1, 1] },
      { focuses: ["1"] },
      { focuses: null },
      { perWeek: 5 },
      { perWeek: 4 },
      { raceSeconds: [1] },
      { raceSeconds: Array(8).fill("4:00") },
      { done: [] },
      { done: Array(12).fill(1) },
    ].map((change) => JSON.stringify({ ...good, ...change }));
    for (const text of [null, "", "{", "null", "[]", "3", ...bad]) expect(readTraining(text), String(text)).toBeNull();
  });
});
