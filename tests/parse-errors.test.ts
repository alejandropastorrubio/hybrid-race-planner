import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FitWriter, type FitField } from "../scripts/make-hiit-file";
import { detectFormat, readActivity, type FileFormat } from "../src/app/session";
import { LANGUAGES, placeholders, t } from "../src/i18n";
import { PARSE_ERROR_TEXT } from "../src/i18n/parse-errors";
import { ParseError, type ParseErrorCode } from "../src/types";

const text = (content: string) => new TextEncoder().encode(content);
const NOT_TEXT = new Uint8Array([0x0e, 0x10, 0xff, 0xfe, 0x00, 0x80]);

const point = (attributes: string, inside = "") => `<gpx><trk><trkseg><trkpt ${attributes}>${inside}</trkpt></trkseg></trk></gpx>`;
const activity = (laps: string) =>
  `<TrainingCenterDatabase><Activities><Activity>${laps}</Activity></Activities></TrainingCenterDatabase>`;

const RECORD: FitField[] = [[253, 4, 0x86]];
const fit = (type: number) => new FitWriter().define(0, 0, [[0, 1, 0x00]]).message(0, [type]).define(1, 20, RECORD);
const recorded = fit(4).message(1, [1000]).bytes();
const flipped = recorded.slice();
flipped[20]! ^= 1;
const badHeader = recorded.slice();
badHeader[0] = 13;
/** Text with one byte that is neither UTF-8 nor declared as another encoding. */
const badLetter = (content: string) => Uint8Array.from(content, (letter) => letter.charCodeAt(0));

/** Broken files with the reason each parser must give. The type makes sure no code is left out. */
const BROKEN: Record<ParseErrorCode, Array<[FileFormat, Uint8Array]>> = {
  empty: [["fit", text("")], ["tcx", text("")], ["gpx", text(" \n")]],
  "wrong-format": [
    ["fit", text("no")],
    ["fit", text("this is a text file")],
    ["tcx", NOT_TEXT],
    ["tcx", text("this is a text file")],
    ["tcx", text("<gpx></gpx>")],
    ["gpx", NOT_TEXT],
    ["gpx", text("this is a text file")],
    ["gpx", text("<TrainingCenterDatabase/>")],
  ],
  damaged: [
    ["fit", flipped],
    ["fit", new Uint8Array([...recorded, 1, 2, 3])],
    ["fit", badHeader],
    ["tcx", badLetter("<TrainingCenterDatabase><Notes>edici\u00f3</Notes></TrainingCenterDatabase>")],
    ["gpx", badLetter("<gpx><name>edici\u00f3</name></gpx>")],
    ["tcx", text("<TrainingCenterDatabase><a></b></TrainingCenterDatabase>")],
    ["gpx", text("<gpx><trk></gpx>")],
  ],
  incomplete: [
    ["fit", recorded.slice(0, -4)],
    ["tcx", text("<TrainingCenterDatabase><Activities>")],
    ["gpx", text("<gpx><trk>")],
  ],
  "not-an-activity": [["fit", fit(6).message(1, [1000]).bytes()]],
  "no-samples": [
    ["fit", fit(4).bytes()],
    ["tcx", text("<TrainingCenterDatabase/>")],
    ["tcx", text(activity(`<Lap StartTime="2026-03-01T09:00:00Z"/>`))],
    ["gpx", text("<gpx/>")],
  ],
  "no-position": [["gpx", text(point(`lat="91" lon="2"`, "<time>2026-03-01T09:00:00Z</time>"))]],
  "no-time": [["gpx", text(point(`lat="1" lon="2"`))]],
  "bad-time": [
    ["tcx", text(activity("<Lap><Track/></Lap>"))],
    ["gpx", text(point(`lat="1" lon="2"`, "<time>yesterday</time>"))],
  ],
};

const CASES = Object.entries(BROKEN).flatMap(([code, files]) =>
  files.map(([format, bytes], i) => ({ code: code as ParseErrorCode, format, bytes, name: `${code}, ${format}, file ${i + 1}` })),
);

function errorOf(format: FileFormat, bytes: Uint8Array): ParseError {
  try {
    readActivity(format, bytes.slice().buffer);
  } catch (error) {
    if (error instanceof ParseError) return error;
    throw error;
  }
  throw new Error("The file was read.");
}

describe("why a file cannot be read", () => {
  it.each(CASES)("$name", ({ code, format, bytes }) => {
    const error = errorOf(format, bytes);
    expect(error.code).toBe(code);
    expect(error.params.format).toBe(format.toUpperCase());

    const shown = LANGUAGES.map((language) => t(language, PARSE_ERROR_TEXT[error.code], error.params));
    // A different text in each language, with every value filled in and no part of the English detail.
    expect(new Set(shown).size).toBe(LANGUAGES.length);
    for (const sentence of shown) expect(placeholders(sentence)).toEqual([]);
    const [es, ca] = shown;
    for (const sentence of [es, ca]) expect(sentence).not.toMatch(/\b(this|file|the|not|time|watch|from)\b/i);
  });

  it("never says 'wrong format' of a file it recognised by its content", () => {
    for (const { code, format, bytes } of CASES) {
      if (code === "wrong-format") expect(detectFormat("download.bin", bytes.slice().buffer), format).not.toBe(format);
    }
  });

  it("never puts the English detail on the page", () => {
    const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("PARSE_ERROR_TEXT[error.code]");
    expect(main).not.toContain("error.message");
  });
});
