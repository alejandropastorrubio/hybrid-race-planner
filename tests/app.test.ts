import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  detectFormat,
  durations,
  findSplits,
  invalidDurations,
  parseDuration,
  planFromInputs,
  readActivity,
  segmentsFromDurations,
  suggestedTarget,
} from "../src/app/session";
import { cardModel, drawCard, type CardCanvas } from "../src/card";
import { raceOrder } from "../src/types";

const dir = new URL("./fixtures/synthetic/", import.meta.url);

function read(name: string): ArrayBuffer {
  const data = readFileSync(new URL(name, dir));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

function bytes(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

const DEFAULT_INPUTS = { target: "1:20:00", runSharePercent: 50, runFadePercent: 0, stationWeights: new Array<number>(8).fill(1) };

describe("detectFormat", () => {
  it("reads the format from the content, whatever the name", () => {
    expect(detectFormat("race.txt", read("race-fast.laps.tcx"))).toBe("tcx");
    expect(detectFormat("race.tcx", read("race-fast.gpx"))).toBe("gpx");
    const fitHeader = new Uint8Array(14);
    fitHeader.set([14, 0x20], 0);
    fitHeader.set([0x2e, 0x46, 0x49, 0x54], 8);
    expect(detectFormat("download", fitHeader.buffer)).toBe("fit");
  });

  it("falls back to the name, and gives null when both are unknown", () => {
    expect(detectFormat("Race.GPX", bytes("garbage"))).toBe("gpx");
    expect(detectFormat("notes.txt", bytes("garbage"))).toBeNull();
    expect(detectFormat("empty", new ArrayBuffer(0))).toBeNull();
  });
});

describe("findSplits", () => {
  it("uses the laps when they are pressed at every segment", () => {
    const found = findSplits(readActivity("tcx", read("race-fast.laps.tcx")));
    expect(found?.method).toBe("laps");
    expect(found?.confident).toBe(true);
  });

  it("uses the pace when the file has no laps", () => {
    const found = findSplits(readActivity("tcx", read("race-fast.nolaps.tcx")));
    expect(found?.method).toBe("pace");
    expect(found?.segments).toHaveLength(16);
  });

  it("gives null when the file holds no race", () => {
    const points = Array.from({ length: 50 }, (_, i) => ({ time: i * 5, distance: i * 15 }));
    expect(findSplits({ points, laps: [] })).toBeNull();
  });
});

describe("times typed by the user", () => {
  it.each([
    ["4:05", 245],
    [" 1:25:00 ", 5100],
    ["85:00", 5100],
    ["90", 5400],
    ["4.05", 245],
    ["0:00", 0],
  ])("reads %j as %i seconds", (text, seconds) => {
    expect(parseDuration(text)).toBe(seconds);
  });

  it.each(["", "4:60", "1:60:00", "a:bc", "-4:05", "1:2:3:4", "4:"])("rejects %j", (text) => {
    expect(parseDuration(text)).toBeNull();
  });

  it("flags times the card cannot show", () => {
    expect(invalidDurations([60, 3599, 3600, -1, null, Number.NaN])).toEqual([2, 3, 4, 5]);
  });

  it("rebuilds contiguous segments from edited durations", () => {
    const segments = segmentsFromDurations(100, [10, 20, 30, 40, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(segments.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
    expect(segments[0]).toEqual({ kind: "run", index: 1, start: 100, end: 110 });
    expect(segments[15]?.end).toBe(100 + 178);
    expect(durations(segments)).toEqual([10, 20, 30, 40, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("suggests a target rounded down to the minute", () => {
    expect(suggestedTarget(3954)).toBe(3900);
    expect(suggestedTarget(10)).toBe(60);
  });
});

describe("planFromInputs", () => {
  it("makes a plan that adds up to the target", () => {
    const result = planFromInputs(DEFAULT_INPUTS);
    expect("plan" in result && result.plan.targets.reduce((a, s) => a + s.seconds, 0)).toBe(4800);
  });

  it.each([
    [{ target: "soon" }, "errorTarget"],
    [{ target: "0:00" }, "errorTarget"],
    [{ target: "4:00:01" }, "errorTarget"],
    [{ runSharePercent: 0 }, "errorPlan"],
    [{ runSharePercent: Number.NaN }, "errorPlan"],
    [{ runFadePercent: 25 }, "errorPlan"],
    [{ stationWeights: [1, 1, 1, 1, 1, 1, 1, 0] }, "errorPlan"],
    [{ stationWeights: [1, 1, 1] }, "errorPlan"],
    // Station 1 would get 99% of 4 hours: more than the card can show in one row.
    [{ target: "4:00:00", runSharePercent: 1, stationWeights: [1000, 1, 1, 1, 1, 1, 1, 1] }, "errorPlan"],
  ])("rejects %j with %s", (change, error) => {
    expect(planFromInputs({ ...DEFAULT_INPUTS, ...change })).toEqual({ error });
  });
});

describe("a synthetic file all the way to a card", () => {
  it.each(["race-fast.laps.tcx", "race-steady.nolaps.tcx", "simulation.gpx"])("%s", (name) => {
    const file = read(name);
    const format = detectFormat(name, file);
    expect(format).not.toBeNull();
    const found = findSplits(readActivity(format!, file));
    expect(found).not.toBeNull();

    // The user corrects one split; later segments move with it.
    const seconds = durations(found!.segments);
    seconds[0] = (seconds[0] as number) + 5;
    expect(invalidDurations(seconds)).toEqual([]);
    const segments = segmentsFromDurations(found!.segments[0]!.start, seconds);

    const finish = seconds.reduce((a, b) => a + b, 0);
    const result = planFromInputs({ ...DEFAULT_INPUTS, target: String(suggestedTarget(finish) / 60) });
    if (!("plan" in result)) throw new Error(result.error);
    const model = cardModel(segments, result.plan);
    expect(model.finishSeconds).toBe(finish);

    const texts: string[] = [];
    const canvas: CardCanvas = {
      fillStyle: "",
      font: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      fillRect: () => {},
      fillText: (text) => texts.push(text),
      measureText: (text) => ({ width: text.length * 20 }),
    };
    drawCard(canvas, model, "es");
    expect(texts).toContain("Carrera 1");
    expect(texts).toContain("Estación 8");
  });
});
