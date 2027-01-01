// Training plan: four weeks of short sessions for the weak points of a race.
//
// How it works, in plain words:
//
// 1. Find the weak points. If the user types their place in each station and
//    how many athletes there were, the weak points are where most of the
//    others were faster. Without places, the 16 times only show whether the
//    last runs were much slower than the early ones: no time says by itself
//    that a station is weak, because the stations are not alike. The user can
//    always choose by hand.
// 2. Share out the week. The weak stations get a session of their own and one
//    that mixes them with running. The rest of the days are for running.
// 3. Do more each week for three weeks, then about half in the fourth, with
//    the weak stations timed once to compare with the race.
//
// docs/training.md has the whole table and says which parts are our own choice.

import { SEGMENTS_PER_KIND, raceOrder } from "./types";

/** What to work on: RUNS, or a station from 1 to 8. */
export type Focus = number;
export const RUNS: Focus = 0;
/** Every possible focus: the runs and the 8 stations. */
export const ALL_FOCUSES: readonly Focus[] = Array.from({ length: SEGMENTS_PER_KIND + 1 }, (_, i) => i);
export const MAX_FOCUSES = 3;
/** With places, this many weak points are marked. The user can add one more. */
const SUGGESTED_FOCUSES = 2;

export const WEEKS = 4;
export const SESSIONS_PER_WEEK = [2, 3, 4] as const;
export type SessionsPerWeek = (typeof SESSIONS_PER_WEEK)[number];

/** What a race asks for in each station, in race order. docs/stations.md says where it comes from. */
export const RACE_AMOUNTS: ReadonlyArray<{ amount: number; unit: "metres" | "reps" }> = [
  { amount: 1000, unit: "metres" },
  { amount: 50, unit: "metres" },
  { amount: 50, unit: "metres" },
  { amount: 80, unit: "metres" },
  { amount: 1000, unit: "metres" },
  { amount: 200, unit: "metres" },
  { amount: 100, unit: "metres" },
  { amount: 100, unit: "reps" },
];

/** A part of what the race asks for in a station. */
export type Part = 0.25 | 0.5 | 1;

export type Block =
  | { type: "station"; station: number; sets: number; part: Part; restSeconds: number }
  | { type: "test"; station: number }
  | { type: "round"; round: number; station: number; part: Part }
  | { type: "repeats"; sets: number; metres: number; restMinutes: number }
  | { type: "easy"; minutes: number };

export type SessionKind = "station" | "intervals" | "easy" | "short" | "mixed";

export interface Session {
  /** 1 to 4. */
  week: number;
  kind: SessionKind;
  blocks: Block[];
}

// Finding the weak points

/** The part of the other athletes who were faster, from 0 (first) to 1 (last). Null when the numbers cannot be right. */
export function shareFaster(place: number | null, athletes: number | null): number | null {
  if (place === null || athletes === null || !Number.isInteger(place) || !Number.isInteger(athletes)) return null;
  if (athletes < 2 || place < 1 || place > athletes) return null;
  return (place - 1) / (athletes - 1);
}

/** Reads a whole number as people type it: "1200", "1,200" or "1.200". Null when it is not one. */
export function parseCount(text: string): number | null {
  const typed = text.trim();
  if (!/^(\d{1,6}|\d{1,3}([.,\s]\d{3})+)$/.test(typed)) return null;
  return Number(typed.replace(/\D/g, ""));
}

/** From this slowdown on, the runs are marked as a weak point. Our own choice: see docs/training.md. */
export const FADE_LIMIT = 0.1;

/**
 * How much longer the last 3 runs took than runs 2 to 4: 0.1 is 10%. The first
 * run is left out, because it starts at the line and not at a station.
 * Null while one of these times is missing.
 */
export function runFade(seconds: ReadonlyArray<number | null>): number | null {
  const runs = seconds.filter((_, i) => raceOrder()[i]?.kind === "run");
  const sum = (from: number, to: number) =>
    runs.slice(from, to).reduce<number>((total, value) => total + (value === null || value <= 0 ? NaN : value), 0);
  const fade = sum(5, 8) / sum(1, 4) - 1;
  return runs.length === SEGMENTS_PER_KIND && Number.isFinite(fade) ? fade : null;
}

export interface Suggestion {
  focuses: Focus[];
  /** Where it comes from. "none" when the numbers say nothing and the user has to choose. */
  reason: "places" | "fade" | "none";
  /** The slowdown of the last runs, when that is the reason. */
  fade: number | null;
}

/**
 * The weak points that the numbers show. `faster` has the part of the others
 * who were faster for each focus, or null where it is not known.
 */
export function suggestFocuses(
  faster: ReadonlyArray<number | null>,
  seconds: ReadonlyArray<number | null> | null,
): Suggestion {
  const ranked = ALL_FOCUSES.flatMap((focus) => {
    const share = faster[focus] ?? null;
    return share === null ? [] : [{ focus, share }];
  });
  if (ranked.length > 0) {
    const weakest = ranked
      .filter(({ share }) => share > 0)
      .sort((a, b) => b.share - a.share || a.focus - b.focus)
      .slice(0, SUGGESTED_FOCUSES);
    return { focuses: weakest.map(({ focus }) => focus).sort((a, b) => a - b), reason: "places", fade: null };
  }
  const fade = seconds && runFade(seconds);
  return fade !== null && fade >= FADE_LIMIT
    ? { focuses: [RUNS], reason: "fade", fade }
    : { focuses: [], reason: "none", fade: null };
}

// Making the plan

/** What each kind of session does in weeks 1 to 4. */
const REPEATS_1K = [4, 5, 6, 3] as const;
const REPEATS_400 = [6, 8, 10, 5] as const;
const EASY_MINUTES = [30, 35, 40, 20] as const;
const ROUNDS = [3, 4, 5, 2] as const;
/** The amount of one race, then one and a half, then the same in longer pieces. Week 4 is one race, timed. */
const STATION_SETS: ReadonlyArray<{ sets: number; part: Part; restSeconds: number } | null> = [
  { sets: 4, part: 0.25, restSeconds: 60 },
  { sets: 6, part: 0.25, restSeconds: 60 },
  { sets: 3, part: 0.5, restSeconds: 90 },
  null,
];

/** The stations to mix with running when only the runs are weak: the two that need no machine. */
const STATIONS_WITHOUT_MACHINE = [4, 7] as const;

/** The order within a week: the two sessions that tire the same muscles are not next to each other when there is a third. */
const WEEK_ORDER: readonly SessionKind[] = ["station", "intervals", "easy", "short", "mixed"];

/** The kinds of session of every week, in the order to do them. */
function weekKinds(focuses: readonly Focus[], perWeek: SessionsPerWeek): SessionKind[] {
  const runs = focuses.includes(RUNS);
  const stations = focuses.some((focus) => focus !== RUNS);
  // First what matters most, so that fewer days drop the end of the list.
  const wanted: SessionKind[] = !stations
    ? ["intervals", "mixed", "easy", "short"]
    : runs
      ? ["station", "mixed", "intervals", "easy"]
      : ["station", "mixed", "easy", "intervals"];
  return wanted.slice(0, perWeek).sort((a, b) => WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b));
}

function blocksOf(kind: SessionKind, week: number, stations: readonly number[]): Block[] {
  const i = week - 1;
  switch (kind) {
    case "station": {
      const sets = STATION_SETS[i];
      return stations.map((station) => (sets ? { type: "station", station, ...sets } : { type: "test", station }));
    }
    case "mixed": {
      const turns = stations.length > 0 ? stations : STATIONS_WITHOUT_MACHINE;
      return Array.from({ length: ROUNDS[i]! }, (_, round) => ({
        type: "round",
        round: round + 1,
        station: turns[round % turns.length]!,
        part: 0.25,
      }));
    }
    case "intervals":
      return [{ type: "repeats", sets: REPEATS_1K[i]!, metres: 1000, restMinutes: 2 }];
    case "short":
      return [{ type: "repeats", sets: REPEATS_400[i]!, metres: 400, restMinutes: 1 }];
    case "easy":
      return [{ type: "easy", minutes: EASY_MINUTES[i]! }];
  }
}

/** The sessions of the four weeks, in the order to do them. */
export function makeTraining(focuses: readonly Focus[], perWeek: SessionsPerWeek): Session[] {
  if (!validFocuses(focuses)) throw new RangeError(`A plan needs 1 to ${MAX_FOCUSES} different weak points.`);
  const stations = focuses.filter((focus) => focus !== RUNS);
  const kinds = weekKinds(focuses, perWeek);
  return Array.from({ length: WEEKS }, (_, i) => i + 1).flatMap((week) =>
    kinds.map((kind) => ({ week, kind, blocks: blocksOf(kind, week, stations) })),
  );
}

function validFocuses(focuses: readonly unknown[]): focuses is Focus[] {
  return (
    focuses.length >= 1 &&
    focuses.length <= MAX_FOCUSES &&
    new Set(focuses).size === focuses.length &&
    focuses.every((focus) => ALL_FOCUSES.includes(focus as number))
  );
}

// Keeping it between visits

/** What the browser remembers. The sessions are made again from it. */
export interface SavedTraining {
  focuses: Focus[];
  perWeek: SessionsPerWeek;
  /** Seconds that each station took in the race, in race order, to compare with week 4. Null where not known. */
  raceSeconds: Array<number | null>;
  /** One per session: true once the user has done it. */
  done: boolean[];
}

export function newTraining(
  focuses: readonly Focus[],
  perWeek: SessionsPerWeek,
  seconds: ReadonlyArray<number | null> | null,
): SavedTraining {
  const stations = raceOrder().flatMap(({ kind }, i) => (kind === "station" ? [seconds?.[i] ?? null] : []));
  return {
    focuses: [...focuses].sort((a, b) => a - b),
    perWeek,
    raceSeconds: stations.map((value) => (value !== null && value > 0 ? value : null)),
    done: makeTraining(focuses, perWeek).map(() => false),
  };
}

/** The position of the first session that is not done. Null when all are. */
export function nextSession(training: SavedTraining): number | null {
  const next = training.done.indexOf(false);
  return next === -1 ? null : next;
}

const VERSION = 1;

export function writeTraining(training: SavedTraining): string {
  return JSON.stringify({ version: VERSION, ...training });
}

/** Reads what `writeTraining` wrote. Null for anything else: it can come from another version. */
export function readTraining(saved: string | null): SavedTraining | null {
  if (saved === null) return null;
  let value: Partial<SavedTraining & { version: number }> | null;
  try {
    value = JSON.parse(saved);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || value.version !== VERSION) return null;
  const { focuses, perWeek, raceSeconds, done } = value;
  if (!Array.isArray(focuses) || !validFocuses(focuses)) return null;
  if (!perWeek || !SESSIONS_PER_WEEK.includes(perWeek)) return null;
  if (!Array.isArray(raceSeconds) || raceSeconds.length !== SEGMENTS_PER_KIND) return null;
  if (!raceSeconds.every((time) => time === null || (Number.isFinite(time) && time > 0))) return null;
  if (!Array.isArray(done) || done.length !== WEEKS * perWeek || !done.every((tick) => typeof tick === "boolean")) return null;
  return { focuses, perWeek, raceSeconds, done };
}
