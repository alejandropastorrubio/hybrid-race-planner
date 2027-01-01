// The training plan in words: one line for each thing to do in a session.

import { t, type Language, type MessageKey } from "./i18n";
import { formatDuration } from "./card";
import type { OwnStationNames } from "./stations";
import { RACE_AMOUNTS, RUNS, type Block, type Focus, type Part, type SavedTraining, type Session, type SessionKind } from "./training";

/** What the texts need to know about the page. */
export interface TrainingWords {
  language: Language;
  /** The 8 names on the page, in race order. */
  names: readonly string[];
  /** The names that the user changed. Null where the station is the usual one. */
  own: OwnStationNames;
}

const TITLES: Record<SessionKind, MessageKey> = {
  station: "sessionStation",
  intervals: "sessionIntervals",
  easy: "sessionEasy",
  short: "sessionShort",
  mixed: "sessionMixed",
};

export const WEEK_THEMES = ["weekTheme1", "weekTheme2", "weekTheme3", "weekTheme4"] as const satisfies readonly MessageKey[];

/** The tip for the runs and for each of the 8 usual stations. */
const TIPS = [
  "tipRuns",
  "tipSkiErg",
  "tipSledPush",
  "tipSledPull",
  "tipBurpees",
  "tipRowing",
  "tipCarry",
  "tipLunges",
  "tipWallBalls",
] as const satisfies readonly MessageKey[];

/** What to do without the equipment of each usual station. */
const SWAPS = [
  "swapSkiErg",
  "swapSledPush",
  "swapSledPull",
  "swapBurpees",
  "swapRowing",
  "swapCarry",
  "swapLunges",
  "swapWallBalls",
] as const satisfies readonly MessageKey[];

export function focusName({ language, names }: TrainingWords, focus: Focus): string {
  return focus === RUNS ? t(language, "focusRuns") : (names[focus - 1] ?? t(language, "segmentStation", { n: focus }));
}

export function sessionTitle({ language }: TrainingWords, session: Session): string {
  const timed = session.blocks.some((block) => block.type === "test");
  return t(language, timed ? "sessionTest" : TITLES[session.kind]);
}

/** "250 m" or "25 reps". A station with a name of the user's own may ask for something else, so it gets "a quarter of what your race asks for". */
function amountText({ language, own }: TrainingWords, station: number, part: Part): string {
  const race = RACE_AMOUNTS[station - 1];
  if (!race || (own[station - 1] ?? null) !== null) {
    return t(language, part === 1 ? "amountWhole" : part === 0.5 ? "amountHalf" : "amountQuarter");
  }
  const n = new Intl.NumberFormat(language).format(race.amount * part);
  // The number and its unit stay on the same line.
  return (race.unit === "metres" ? `${n} m` : t(language, "amountReps", { n })).replaceAll(" ", "\u00a0");
}

function blockText(words: TrainingWords, block: Block, raceSeconds: SavedTraining["raceSeconds"]): string {
  const { language } = words;
  switch (block.type) {
    case "station":
      return t(language, "blockStation", {
        station: focusName(words, block.station),
        sets: block.sets,
        amount: amountText(words, block.station, block.part),
        rest: block.restSeconds,
      });
    case "test": {
      const test = t(language, "blockTest", { station: focusName(words, block.station), amount: amountText(words, block.station, 1) });
      const before = raceSeconds[block.station - 1] ?? null;
      return before === null ? test : `${test} ${t(language, "blockTestBefore", { time: formatDuration(before) })}`;
    }
    case "round":
      return t(language, "blockRound", {
        n: block.round,
        station: focusName(words, block.station),
        amount: amountText(words, block.station, block.part),
      });
    case "repeats":
      return t(language, "blockRepeats", {
        sets: block.sets,
        distance: block.metres === 1000 ? "1 km" : `${block.metres} m`,
        rest: block.restMinutes,
      });
    case "easy":
      return t(language, "blockEasy", { minutes: block.minutes });
  }
}

/** What to do in a session, one line for each thing. */
export function sessionLines(words: TrainingWords, session: Session, raceSeconds: SavedTraining["raceSeconds"]): string[] {
  const lines = session.blocks.map((block) => blockText(words, block, raceSeconds));
  if (session.kind === "mixed") lines.push(t(words.language, "roundRest"));
  if (session.blocks.filter((block) => block.type === "test").length > 1) lines.push(t(words.language, "testRest"));
  return lines;
}

/** The tips for the weak points of a plan. A station with a name of the user's own gets none: nobody knows what it is. */
export function tipLines(words: TrainingWords, focuses: readonly Focus[]): Array<{ name: string; tip: string; swap: string | null }> {
  return focuses
    .filter((focus) => focus === RUNS || (words.own[focus - 1] ?? null) === null)
    .map((focus) => ({
      name: focusName(words, focus),
      tip: t(words.language, TIPS[focus]!),
      swap: focus === RUNS ? null : t(words.language, SWAPS[focus - 1]!),
    }));
}
