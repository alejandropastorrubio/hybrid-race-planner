// The names of the 8 stations: the usual ones in the usual order, in the
// user's language, unless the user typed their own. docs/stations.md says
// where the order comes from.

import { t, type Language, type MessageKey } from "./i18n";
import { SEGMENTS_PER_KIND } from "./types";

/** The texts with the usual names, in race order. */
export const STATION_NAME_KEYS = [
  "stationSkiErg",
  "stationSledPush",
  "stationSledPull",
  "stationBurpees",
  "stationRowing",
  "stationCarry",
  "stationLunges",
  "stationWallBalls",
] as const satisfies readonly MessageKey[];

/** The longest name, in characters. The card has room for this many of average width. */
export const MAX_STATION_NAME = 22;

/** The user's own names in race order. Null where the usual name stays, so it follows the language. */
export type OwnStationNames = ReadonlyArray<string | null>;

export const NO_OWN_NAMES: OwnStationNames = Array.from({ length: SEGMENTS_PER_KIND }, () => null);

/** The usual name of station `index` (1 to 8). */
export function usualStationName(language: Language, index: number): string {
  const key = STATION_NAME_KEYS[index - 1];
  if (!key) throw new RangeError(`There is no station ${index}.`);
  return t(language, key);
}

/** The 8 names to show, in race order. */
export function stationNames(language: Language, own: OwnStationNames = NO_OWN_NAMES): string[] {
  return STATION_NAME_KEYS.map((key, i) => own[i] ?? t(language, key));
}

/**
 * A typed name without control characters, repeated spaces or spaces at the
 * ends, and cut to MAX_STATION_NAME. Null when nothing visible is left.
 */
export function cleanStationName(typed: string): string | null {
  const plain = typed.replace(/[\s\p{Cc}]+/gu, " ").trim();
  const name = [...plain].slice(0, MAX_STATION_NAME).join("").trim();
  // Invisible characters alone would leave a row without a name.
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name : null;
}

/** The names with what was typed for station `index` (1 to 8). An empty or usual name goes back to null. */
export function withStationName(own: OwnStationNames, language: Language, index: number, typed: string): OwnStationNames {
  const name = cleanStationName(typed);
  return own.map((old, i) => (i !== index - 1 ? old : name === usualStationName(language, index) ? null : name));
}

/** The names as text, to keep them in the browser. */
export function writeStationNames(own: OwnStationNames): string {
  return JSON.stringify(own);
}

/** Reads what `writeStationNames` wrote. Anything else gives the usual names: it can come from another version. */
export function readStationNames(saved: string | null): OwnStationNames {
  if (saved === null) return NO_OWN_NAMES;
  let value: unknown;
  try {
    value = JSON.parse(saved);
  } catch {
    return NO_OWN_NAMES;
  }
  if (!Array.isArray(value) || value.length !== SEGMENTS_PER_KIND) return NO_OWN_NAMES;
  return value.map((name) => (typeof name === "string" ? cleanStationName(name) : null));
}
