import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES, MESSAGES, pickLanguage, placeholders, t } from "../src/i18n";

const keys = Object.keys(MESSAGES.en).sort();

describe("translations", () => {
  it.each(LANGUAGES)("%s has exactly the English keys", (language) => {
    expect(Object.keys(MESSAGES[language]).sort()).toEqual(keys);
  });

  it.each(LANGUAGES)("%s has no empty text", (language) => {
    for (const key of keys) {
      expect(MESSAGES[language][key as keyof typeof MESSAGES.en].trim(), key).not.toBe("");
    }
  });

  it.each(LANGUAGES)("%s uses the same placeholders as English", (language) => {
    for (const key of keys) {
      const k = key as keyof typeof MESSAGES.en;
      expect(placeholders(MESSAGES[language][k]), key).toEqual(placeholders(MESSAGES.en[k]));
    }
  });
});

describe("what a run piece holds", () => {
  // Athletes press when they enter and leave a station, so the piece in
  // between is more than 1 km of running. The page has to say so everywhere.
  it.each(LANGUAGES)("%s says it on the page, in the plan and on the card", (language) => {
    for (const key of ["runNote", "planNote", "assumptionRunShare", "runsColumn"] as const) {
      expect(MESSAGES[language][key], key).toMatch(/transici|transition/);
    }
  });

  it("shows both notes on the page", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const used = [...html.matchAll(/data-i18n="(\w+)"/g)].map((match) => match[1]);
    expect(used).toEqual(expect.arrayContaining(["runNote", "planNote"]));
    for (const key of used) expect(keys, key).toContain(key);
  });
});

describe("the page and the card", () => {
  it.each([["en", "heart rate", "bpm"], ["es", "pulso", "ppm"], ["ca", "pols", "ppm"]] as const)("in %s, both say %j, in %s", (language, word, unit) => {
    for (const key of ["glancePulse", "legendPulse"] as const) {
      expect(MESSAGES[language][key].toLowerCase(), key).toContain(word);
      expect(MESSAGES[language][key], key).toContain(`{average} ${unit}`);
    }
  });
});

describe("t", () => {
  it("returns the text in each language", () => {
    expect(t("en", "segmentStation", { n: 4 })).toBe("Station 4");
    expect(t("es", "segmentStation", { n: 4 })).toBe("Estación 4");
    expect(t("ca", "segmentStation", { n: 4 })).toBe("Estació 4");
  });

  it("fills every placeholder", () => {
    expect(t("en", "errorFileNoPosition", { format: "GPX", n: 3 })).toBe("Point 3 of this GPX file has no valid position.");
  });

  it("leaves a placeholder visible when its value is missing", () => {
    expect(t("en", "segmentRun")).toBe("Run {n}");
  });

  it("ignores values inherited from Object.prototype", () => {
    const inherited = Object.create({ n: 5 }) as Record<string, number>;
    expect(t("en", "segmentRun", inherited)).toBe("Run {n}");
  });
});

describe("pickLanguage", () => {
  it("takes the first supported language", () => {
    expect(pickLanguage(["fr-FR", "ca-ES", "es-ES"])).toBe("ca");
    expect(pickLanguage(["es-419"])).toBe("es");
    expect(pickLanguage(["EN_gb"])).toBe("en");
  });

  it("falls back to English", () => {
    expect(pickLanguage([])).toBe("en");
    expect(pickLanguage(["de", "fr"])).toBe("en");
    expect(pickLanguage(["cat"])).toBe("en");
  });
});
