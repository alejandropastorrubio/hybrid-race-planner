// All user-facing texts go through `t`, in Spanish, Catalan or English.
import { ca } from "./ca";
import { en, type MessageKey } from "./en";
import { es } from "./es";

export type { MessageKey } from "./en";

export const LANGUAGES = ["es", "ca", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const MESSAGES: Record<Language, Record<MessageKey, string>> = { es, ca, en };

/** Values for {placeholders}, such as `{ n: 3 }` for "Run {n}". */
export type Params = Record<string, string | number>;

/**
 * The text for `key` in `language`, with each {placeholder} replaced from `params`.
 * A placeholder without a value is left as it is, so a missing value shows up
 * on the page instead of failing silently.
 */
export function t(language: Language, key: MessageKey, params: Params = {}): string {
  return MESSAGES[language][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/**
 * The first supported language in the browser's list (such as
 * `navigator.languages`), matching "ca-ES" to "ca". English if none match.
 */
export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    const match = LANGUAGES.find((language) => language === base);
    if (match) return match;
  }
  return "en";
}

/** The placeholder names used in a text, sorted. */
export function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();
}
