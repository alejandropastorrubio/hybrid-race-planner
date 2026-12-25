import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FitWriter,
  HIIT_FIXTURES_DIR,
  HIIT_SCENARIOS,
  generateHiit,
  makeHiitFile,
  type FitField as Field,
} from "../scripts/make-hiit-file";
import { FIT_EPOCH_OFFSET_S, SHORT_PIECE_SECONDS, parseFit } from "../src/parsers/fit";

const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

// 2026-03-01T09:00:00Z in FIT seconds.
const T0 = Date.UTC(2026, 2, 1, 9) / 1000 - FIT_EPOCH_OFFSET_S;
const NONE = 0xffffffff;

// Base types: 0x00 enum, 0x02 uint8, 0x86 uint32.
const RECORD: Field[] = [[253, 4, 0x86], [3, 1, 0x02], [5, 4, 0x86]];
const LAP: Field[] = [[253, 4, 0x86], [2, 4, 0x86], [7, 4, 0x86]];
/** Start time, duration, type, timestamp. */
const SET: Field[] = [[6, 4, 0x86], [0, 4, 0x86], [5, 1, 0x02], [254, 4, 0x86]];
/** Type, elapsed time, start time, end time. */
const SPLIT: Field[] = [[0, 1, 0x00], [1, 4, 0x86], [9, 4, 0x86], [27, 4, 0x86]];

/** An activity of `length` seconds with a sample every 10 s and a distance of zero. */
function indoor(length: number): FitWriter {
  const w = new FitWriter().define(0, 0, [[0, 1, 0x00]]).message(0, [4]).define(1, 20, RECORD);
  for (let t = 0; t <= length; t += 10) w.message(1, [T0 + t, 140, 0]);
  return w.define(2, 19, LAP).define(3, 225, SET).define(4, 312, SPLIT);
}
const set = (w: FitWriter, start: number, end: number, type = 1) =>
  w.message(3, [T0 + start, (end - start) * 1000, type, T0 + end]);
const split = (w: FitWriter, start: number, end: number, type = 3) =>
  w.message(4, [type, (end - start) * 1000, T0 + start, T0 + end]);
const read = (w: FitWriter) => parseFit(buffer(w.bytes()));
/** Laps as a list of marks. Fails when one lap does not start where the last one ended. */
const marks = (w: FitWriter): number[] => {
  const { laps } = read(w);
  laps.slice(1).forEach((lap, i) => expect(lap.start).toBe(laps[i]!.end));
  return laps.length ? [laps[0]!.start, ...laps.map((lap) => lap.end)] : [];
};

describe("HIIT files from the script", () => {
  it("match the committed fixtures, so they never drift from the script", () => {
    const files = generateHiit();
    expect(readdirSync(HIIT_FIXTURES_DIR).sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of files) {
      const committed = new Uint8Array(readFileSync(join(HIIT_FIXTURES_DIR, name)));
      expect(committed, `${name} is stale: run npm run fixtures`).toEqual(content);
    }
  });

  it.each(HIIT_SCENARIOS)("$id has no laps, a distance of zero and more sets than presses", (scenario) => {
    const file = makeHiitFile(scenario, 1);
    expect(file.sets.length).toBeGreaterThan(file.presses.length);
    const activity = parseFit(buffer(file.fit));
    expect(activity.points.every((p) => p.distance === 0 && p.latitude === undefined)).toBe(true);
    expect(activity.lapSource).toBe("sets");
  });

  it.each(HIIT_SCENARIOS)("$id gives every press and nothing else, on 100 simulated races", (scenario) => {
    let worst = 0;
    for (let seed = 0; seed < 100; seed++) {
      const file = makeHiitFile(scenario, seed);
      const { laps } = parseFit(buffer(file.fit));
      expect(laps).toHaveLength(16);
      const found = [laps[0]!.start, ...laps.map((lap) => lap.end)];
      expect(found).toHaveLength(file.presses.length);
      found.forEach((time, i) => {
        worst = Math.max(worst, Math.abs(time - file.presses[i]!));
      });
    }
    console.log(`${scenario.id}: worst mark ${worst.toFixed(3)} s from the press, 100 files`);
    // The file keeps start times in whole seconds, so a mark can be up to 1 s early.
    expect(worst).toBeLessThan(1);
  });
});

describe("marks when a FIT file has no usable laps", () => {
  it("merges a short rest into the set after it, so the first press counts", () => {
    const w = indoor(600);
    set(w, 0, 200);
    set(w, 200, 204, 0);
    set(w, 204, 400);
    set(w, 400, 600);
    expect(marks(w)).toEqual([0, 200, 400, 600]);
  });

  it("keeps a rest as long as the limit and merges a shorter one", () => {
    const w = indoor(600);
    set(w, 0, 200);
    set(w, 200, 200 + SHORT_PIECE_SECONDS, 0);
    set(w, 200 + SHORT_PIECE_SECONDS, 400);
    set(w, 400, 400 + SHORT_PIECE_SECONDS - 1, 0);
    set(w, 400 + SHORT_PIECE_SECONDS - 1, 600);
    expect(marks(w)).toEqual([0, 200, 200 + SHORT_PIECE_SECONDS, 400, 600]);
  });

  it("does not chain several short pieces into one long merge", () => {
    const w = indoor(600);
    set(w, 0, 200);
    for (let t = 200; t < 224; t += 8) set(w, t, t + 8, 0);
    set(w, 224, 600);
    expect(marks(w)).toEqual([0, 200, 216, 600]);
  });

  it("takes a short rest at the end as the press that ended the race", () => {
    const w = indoor(600);
    set(w, 0, 300);
    set(w, 300, 595);
    set(w, 595, 600, 0);
    expect(marks(w)).toEqual([0, 300, 595]);
  });

  it("turns a long time between two sets into a piece of its own", () => {
    const w = indoor(600);
    set(w, 0, 200);
    set(w, 260, 600);
    expect(marks(w)).toEqual([0, 200, 260, 600]);
  });

  it("reads splits alone, and joins them with sets that hold the same presses", () => {
    const alone = indoor(600);
    split(alone, 0, 300);
    split(alone, 300, 600, 4);
    expect(marks(alone)).toEqual([0, 300, 600]);
    expect(read(alone).lapSource).toBe("sets");
    const both = indoor(600);
    set(both, 0, 300);
    set(both, 300, 600);
    split(both, 1, 301);
    split(both, 301, 450, 4);
    split(both, 450, 600);
    expect(marks(both)).toEqual([0, 300, 450, 600]);
  });

  it("ignores splits that the watch writes by itself", () => {
    const w = indoor(600);
    set(w, 0, 300);
    set(w, 300, 600);
    split(w, 50, 120, 17); // run/walk detection
    split(w, 120, 180, 18);
    split(w, 180, 240, 25); // a type with no public name
    split(w, 240, 280, 0xff); // no type
    expect(marks(w)).toEqual([0, 300, 600]);
  });

  it("uses the timestamp of a set without a duration, and skips a set without a start", () => {
    const w = indoor(600);
    w.message(3, [T0, NONE, 1, T0 + 300]);
    w.message(3, [T0 + 300, NONE, 1, T0 + 600]);
    w.message(3, [NONE, NONE, 1, T0 + 450]);
    expect(marks(w)).toEqual([0, 300, 600]);
  });

  it("keeps marks inside the samples, so a wrong clock cannot stretch the activity", () => {
    const w = indoor(600);
    w.message(3, [1000, 5000, 1, 1005]); // years before
    set(w, -3, 300);
    set(w, 300, 700);
    set(w, 5000, 6000);
    expect(marks(w)).toEqual([0, 300, 600]);
    expect(read(w).points[0]!.time).toBe(0);
  });
});

describe("a FIT file with real laps", () => {
  it("still uses its laps, whatever sets and splits it has", () => {
    const w = indoor(600);
    w.message(2, [T0 + 250, T0, 250_000]).message(2, [T0 + 600, T0 + 250, 350_000]);
    set(w, 0, 100);
    set(w, 100, 600);
    split(w, 0, 400);
    const activity = read(w);
    expect(activity.laps).toEqual([{ start: 0, end: 250 }, { start: 250, end: 600 }]);
    expect(activity).not.toHaveProperty("lapSource");
  });

  it("uses the sets when its only lap is the whole activity", () => {
    const w = indoor(600);
    w.message(2, [T0 + 600, T0, 600_000]);
    set(w, 0, 100);
    set(w, 100, 600);
    expect(marks(w)).toEqual([0, 100, 600]);
    expect(read(w).lapSource).toBe("sets");
  });

  it("keeps its only lap when there are no sets", () => {
    const w = indoor(600);
    w.message(2, [T0 + 600, T0, 600_000]);
    set(w, 0, 600);
    const activity = read(w);
    expect(activity.laps).toEqual([{ start: 0, end: 600 }]);
    expect(activity).not.toHaveProperty("lapSource");
  });

  it("has no laps when there is nothing to use", () => {
    const activity = read(indoor(600));
    expect(activity.laps).toEqual([]);
    expect(activity).not.toHaveProperty("lapSource");
  });
});
