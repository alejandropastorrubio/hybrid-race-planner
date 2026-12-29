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
  readRace,
  segmentsFromDurations,
  suggestedTarget,
} from "../src/app/session";
import { cardModel, drawCard, type CardCanvas } from "../src/card";
import { raceOrder, type Activity } from "../src/types";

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

describe("readRace", () => {
  /** Back-to-back pieces of these lengths, in seconds. */
  const pieces = (seconds: number[]) => {
    let start = 0;
    return seconds.map((length) => {
      const lap = { start, end: start + length };
      start = lap.end;
      return lap;
    });
  };
  /** One sample every 5 s with the distance stuck at zero, as an interval mode writes it. */
  const still = (until: number) => Array.from({ length: Math.floor(until / 5) + 1 }, (_, i) => ({ time: i * 5, distance: 0, heartRate: 150 }));

  it("gives the heart rate of the file, but not when nobody knows where the race starts", () => {
    const activity = readActivity("tcx", read("race-fast.laps.tcx"));
    const { heartRate } = readRace(activity, "tcx");
    expect(heartRate).toHaveLength(activity.points.length);
    expect(heartRate[10]).toEqual({ time: activity.points[10]!.time, bpm: activity.points[10]!.heartRate });
    expect(readRace({ points: still(1800), laps: [] }, "tcx")).toMatchObject({ method: "hand", heartRate: [] });
    expect(readRace({ ...activity, points: activity.points.map(({ time, distance }) => ({ time, distance })) }, "tcx").heartRate).toEqual([]);
  });

  it("adds nothing to a result it is sure about", () => {
    const reading = readRace(readActivity("tcx", read("race-fast.laps.tcx")), "tcx");
    expect(reading).toMatchObject({ method: "laps", confident: true, reasons: [], check: [], marks: [], tip: null });
    expect(reading.seconds.every((s) => s !== null && s > 0)).toBe(true);
  });

  it("leaves 16 empty times when the file holds no race, and says what it lacked", () => {
    const reading = readRace({ points: still(1800), laps: [] }, "fit");
    expect(reading.method).toBe("hand");
    expect(reading.seconds).toEqual(new Array(16).fill(null));
    expect(reading.reasons).toEqual(["reasonNoLaps", "reasonNoDistance"]);
    expect(reading.tip).toBe("tipLapMode");
    expect(reading.marks).toEqual([]);
  });

  it("counts one lap over the whole recording as no laps", () => {
    expect(readRace({ points: still(1800), laps: [{ start: 0, end: 1800 }] }, "tcx").reasons).toContain("reasonNoLaps");
  });

  it("offers the pieces to copy when there are laps but too few for a race", () => {
    const laps = pieces([300, 250, 310]);
    const points = Array.from({ length: 173 }, (_, i) => ({ time: i * 5, distance: i * 15 }));
    const reading = readRace({ points, laps }, "tcx");
    expect(reading).toMatchObject({ method: "hand", reasons: ["reasonFewLaps"], marks: laps, tip: null });
  });

  it("says that presses of an interval mode came without laps or distance", () => {
    // 15 pieces: the press between run 3 and station 3 is missing.
    const laps = pieces([300, 250, 305, 260, 560, 310, 270, 312, 300, 315, 230, 320, 410, 330, 205]);
    const activity: Activity = { points: still(laps.at(-1)!.end), laps, lapSource: "sets" };
    const reading = readRace(activity, "fit");
    expect(reading.method).toBe("sets");
    expect(reading.confident).toBe(false);
    expect(reading.reasons.slice(0, 2)).toEqual(["reasonNoLaps", "reasonNoDistance"]);
    expect(reading.reasons).toContain("reasonMissedPress");
    // Run 3 and station 3, on both sides of the missing press.
    expect(reading.check).toEqual([4, 5]);
    expect(reading.marks).toEqual(laps);
    expect(reading.tip).toBe("tipLapMode");
  });

  it("points to the three times of a piece with two missed presses", () => {
    // 14 pieces: run 3, station 3 and run 4 are one.
    const laps = pieces([300, 250, 305, 260, 880, 270, 312, 300, 315, 230, 320, 410, 330, 205]);
    const reading = readRace({ points: still(laps.at(-1)!.end), laps, lapSource: "sets" }, "fit");
    expect(reading.check).toEqual([4, 5, 6]);
    expect(reading.reasons.filter((reason) => reason === "reasonMissedPress")).toHaveLength(1);
  });

  describe("without distance, points at the time that looks wrong", () => {
    const RACE = [300, 260, 305, 150, 310, 210, 315, 280, 320, 290, 325, 100, 330, 200, 335, 400];
    /** The race read from these pieces, with a heart rate that stays up until `rest` and then falls. */
    const readPieces = (seconds: number[], rest = Infinity) => {
      const laps = pieces(seconds);
      const points = still(laps.at(-1)!.end).map((p) => ({
        ...p,
        heartRate: 170 - 90 * Math.exp(-p.time / 30) - (p.time > rest ? 60 * (1 - Math.exp((rest - p.time) / 45)) : 0),
      }));
      return readRace({ points, laps }, "fit");
    };

    it("names nothing when the 16 pieces look like a race", () => {
      expect(readPieces(RACE)).toMatchObject({ confident: false, reasons: ["reasonNoDistance"], check: [] });
    });

    it("names a run far from the others and the stations next to it", () => {
      const race = [...RACE];
      race[6] = 440;
      const reading = readPieces(race);
      expect(reading.reasons).toEqual(["reasonNoDistance", "reasonOddRun"]);
      expect(reading.check).toEqual([5, 6, 7]);
      race[6] = 315;
      race[0] = 230;
      expect(readPieces(race).check).toEqual([0, 1]);
    });

    it("names a station as long as a run and a station together", () => {
      const race = [...RACE];
      race[9] = 640;
      expect(readPieces(race)).toMatchObject({ reasons: ["reasonNoDistance", "reasonLongStation"], check: [9] });
    });

    it("names the last station when the recording goes on after the finish", () => {
      const end = RACE.reduce((a, b) => a + b, 0);
      // Without heart rate nothing says whether the race was over.
      const laps = pieces([...RACE, 180]);
      const doubtful = readRace({ points: still(end + 180).map(({ time, distance }) => ({ time, distance })), laps }, "fit");
      expect(doubtful.seconds).toEqual(RACE);
      expect(doubtful).toMatchObject({ reasons: ["reasonNoDistance", "reasonDoubtfulEnd"], check: [15] });
      // A falling heart rate does. And 20 s before the watch was stopped are not worth a check.
      for (const after of [180, 20]) {
        const over = readPieces([...RACE, after], end);
        expect(over.seconds, `${after} s`).toEqual(RACE);
        expect(over, `${after} s`).toMatchObject({ reasons: ["reasonNoDistance"], check: [] });
      }
    });
  });

  it("does not blame the watch for the laps a GPX file cannot hold", () => {
    // Every lap was pressed in this race; the format drops them.
    const reading = readRace(readActivity("gpx", read("simulation.gpx")), "gpx");
    expect(reading).toMatchObject({ method: "pace", confident: false, reasons: ["reasonGpxNoLaps"], tip: "tipOtherFormat" });
  });

  it("points to the times on both sides of a missed press", () => {
    // In this file the end of station 5 was not pressed.
    const reading = readRace(readActivity("tcx", read("race-steady.laps.tcx")), "tcx");
    expect(reading).toMatchObject({ method: "laps", confident: false, reasons: ["reasonMissedPress"], check: [9, 10], tip: null });
    expect(reading.marks).toHaveLength(15);
  });

  it("lists the times next to an unclear change of pace, in order and once", () => {
    const reading = readRace(readActivity("tcx", read("race-steady.nolaps.tcx")), "tcx");
    expect(reading.method).toBe("pace");
    expect(reading.confident).toBe(false);
    expect(reading.check.length).toBeGreaterThan(0);
    expect(reading.check).toEqual([...new Set(reading.check)].sort((a, b) => a - b));
    for (const i of reading.check) expect(i).toBeLessThan(16);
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
    [{ target: "soon" }, "errorTarget", "target"],
    [{ target: "0:00" }, "errorTarget", "target"],
    [{ target: "4:00:01" }, "errorTarget", "target"],
    [{ runSharePercent: 0 }, "errorPlan", "runShare"],
    [{ runSharePercent: Number.NaN }, "errorPlan", "runShare"],
    [{ runFadePercent: 25 }, "errorPlan", "runFade"],
    [{ stationWeights: [1, 1, 1, 1, 1, 1, 1, 0] }, "errorPlan", 8],
    [{ stationWeights: [1, 1, 1] }, "errorPlan", 4],
    // Station 1 would get 99% of 4 hours: more than the card can show in one row.
    [{ target: "4:00:00", runSharePercent: 1, stationWeights: [1000, 1, 1, 1, 1, 1, 1, 1] }, "errorPlanTooLong", 1],
  ])("rejects %j with %s, and says which field to fix", (change, error, field) => {
    expect(planFromInputs({ ...DEFAULT_INPUTS, ...change })).toEqual({ error, field });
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
      strokeStyle: "",
      lineWidth: 1,
      lineJoin: "miter",
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      font: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      fillRect: () => {},
      fillText: (text) => texts.push(text),
      measureText: (text) => ({ width: text.length * 20 }),
    };
    drawCard(canvas, model, "es");
    expect(texts).toContain("Carreras +");
    expect(texts).toContain("Wall balls");
  });
});
