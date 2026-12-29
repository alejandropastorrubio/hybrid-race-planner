import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_SEED, EXAMPLE_FILE, SCENARIOS, exampleRace, generateAll } from "../scripts/make-race-files";
import { detectFormat, durations, readActivity, readRace } from "../src/app/session";

const committed = readFileSync(EXAMPLE_FILE);
const buffer = new Uint8Array(committed).buffer;

describe("the invented race of the page", () => {
  it("is the file the script writes", () => {
    expect(committed.toString("utf8"), "stale: run npm run fixtures").toBe(exampleRace());
  });

  it("says that it is synthetic and has no coordinates", () => {
    expect(committed.toString("utf8")).toContain("Synthetic file from scripts/make-race-files.ts.");
    expect(committed.toString("utf8")).not.toContain("<Position>");
  });

  it("is read like a file of the user, and gives 16 times without doubts", () => {
    expect(detectFormat("example-race.xml", buffer)).toBe("tcx");
    const reading = readRace(readActivity("tcx", buffer), "tcx");
    expect(reading).toMatchObject({ method: "laps", confident: true, reasons: [], check: [], tip: null });
    const truth = JSON.parse(generateAll(DEFAULT_SEED).get(`${SCENARIOS[0]!.id}.truth.json`)!);
    const real = durations(truth.segments);
    // The invented athlete presses up to 3 s late.
    reading.seconds.forEach((seconds, i) => expect(Math.abs(seconds! - real[i]!)).toBeLessThanOrEqual(3));
  });
});
