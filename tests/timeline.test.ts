import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { drawTimeline, tickLabels, timeline, timelineFacts, type HeartRateSample, type TimelineCanvas } from "../src/timeline";
import { parseTcx } from "../src/parsers/tcx";
import { raceOrder } from "../src/types";

// A made-up race of 1:10:00: runs of 5:00, stations of 3:00 to 4:30.
const TIMES = [300, 180, 300, 200, 300, 220, 300, 270, 300, 210, 300, 230, 300, 240, 300, 250];
const TOTAL = TIMES.reduce((a, b) => a + b, 0);
const pulse = (from: number, to: number, bpm = (_: number) => 150): HeartRateSample[] =>
  Array.from({ length: Math.floor((to - from) / 5) + 1 }, (_, i) => ({ time: from + 5 * i, bpm: bpm(from + 5 * i) }));

describe("timeline", () => {
  it("puts the 16 pieces one after another, to scale", () => {
    const { pieces, totalSeconds } = timeline(TIMES)!;
    expect(totalSeconds).toBe(TOTAL);
    expect(pieces.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
    let from = 0;
    pieces.forEach((piece, i) => {
      expect(piece.part).toBeCloseTo(TIMES[i]! / TOTAL, 10);
      expect(piece.from).toBeCloseTo(from, 10);
      from += piece.part;
    });
    expect(from).toBeCloseTo(1, 10);
  });

  it("has nothing to draw without 16 usable times", () => {
    expect(timeline([])).toBeNull();
    expect(timeline(TIMES.slice(1))).toBeNull();
    expect(timeline(TIMES.map(() => 0))).toBeNull();
    expect(timeline(TIMES.map((value, i) => (i === 3 ? -1 : value)))).toBeNull();
    expect(timeline(TIMES.map((value, i) => (i === 3 ? NaN : value)))).toBeNull();
  });

  it.each([
    [600, 5],
    [1800, 10],
    [4200, 15],
    [6000, 20],
    [9000, 30],
    [57584, 240],
  ])("writes a few whole minutes under a race of %i s", (total, step) => {
    const { ticks } = timeline(raceOrder().map((_, i) => (i === 0 ? total - 15 * Math.floor(total / 16) : Math.floor(total / 16))))!;
    const minutes = ticks.map((tick) => tick.minutes);
    expect(minutes[1]).toBe(step);
    expect(minutes.length).toBeLessThanOrEqual(5);
    ticks.forEach(({ minutes: m, at }) => expect(at).toBeCloseTo((m * 60) / total, 6));
  });
});

describe("heart rate", () => {
  it("lines up with a race that starts later in the file", () => {
    // Quiet before the race and after it, and a jump in the middle of it.
    const start = 900;
    const samples = pulse(0, start + TOTAL + 600, (t) => (t < start || t > start + TOTAL ? 80 : t < start + TOTAL / 2 ? 140 : 180));
    const { heartRate } = timeline(TIMES, start, samples)!;
    expect(heartRate!.highest).toBe(180);
    expect(heartRate!.average).toBeCloseTo(160, 0);
    expect(heartRate!.lines).toHaveLength(1);
    for (const { x, y } of heartRate!.lines[0]!) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      if (Math.abs(x - 0.5) > 0.01) expect(y).toBe(x < 0.5 ? 0 : 1);
    }
  });

  it("stops the line where the watch lost the pulse", () => {
    const samples = [...pulse(0, 1000), ...pulse(1005, 1500, () => 0), ...pulse(1505, TOTAL, () => 160)];
    const { heartRate } = timeline(TIMES, 0, samples)!;
    expect(heartRate!.average).toBeGreaterThan(150);
    expect(heartRate!.lines).toHaveLength(2);
    expect(heartRate!.lines[0]!.at(-1)!.x).toBeLessThanOrEqual(1000 / TOTAL);
    expect(heartRate!.lines[1]![0]!.x).toBeGreaterThanOrEqual(1500 / TOTAL);
  });

  it("is left out when there are no readings in the race", () => {
    expect(timeline(TIMES)!.heartRate).toBeNull();
    expect(timeline(TIMES, 0, pulse(0, 600, () => 0))!.heartRate).toBeNull();
    expect(timeline(TIMES, 10_000, pulse(0, 600))!.heartRate).toBeNull();
  });

  it("draws a steady pulse in the middle, and small changes as small", () => {
    for (const { y } of timeline(TIMES, 0, pulse(0, TOTAL))!.heartRate!.lines[0]!) expect(y).toBe(0.5);
    const line = timeline(TIMES, 0, pulse(0, TOTAL, (t) => (t < TOTAL / 2 ? 150 : 152)))!.heartRate!.lines[0]!;
    const heights = line.map(({ y }) => y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(0.1, 6);
  });

  it("does not let the calm start flatten the rest of the race", () => {
    const line = timeline(TIMES, 0, pulse(0, TOTAL, (t) => (t < 60 ? 70 : t < TOTAL / 2 ? 150 : 180)))!.heartRate!.lines[0]!;
    expect(line[0]!.y).toBe(0);
    const [first, second] = [line[30]!.y, line[90]!.y];
    expect(second - first).toBeGreaterThan(0.9);
  });

  it("keeps the line short for a long file", () => {
    const samples = Array.from({ length: TOTAL }, (_, i) => ({ time: i, bpm: 120 + (i % 40) }));
    expect(timeline(TIMES, 0, samples)!.heartRate!.lines[0]!.length).toBeLessThanOrEqual(121);
  });

  it("reads the synthetic race", () => {
    const file = readFileSync(new URL("./fixtures/synthetic/race-fast.laps.tcx", import.meta.url));
    const { points } = parseTcx(new Uint8Array(file).buffer);
    const samples = points.flatMap(({ time, heartRate }) => (heartRate === undefined ? [] : [{ time, bpm: heartRate }]));
    const { heartRate } = timeline(TIMES, 0, samples)!;
    expect(heartRate!.lines).toHaveLength(1);
    expect(heartRate!.highest).toBeGreaterThan(heartRate!.average);
  });
});

it("says in numbers what the picture shows", () => {
  const facts = timelineFacts(timeline(TIMES)!);
  expect(facts.runSeconds).toBe(2400);
  expect(facts.stationSeconds).toBe(TOTAL - 2400);
  expect(facts.longestRun.index).toBe(1);
  expect(facts.longestStation).toMatchObject({ index: 4, seconds: 270 });
});

describe("tickLabels", () => {
  const labels = (total: number) => tickLabels(timeline(raceOrder().map(() => total / 16))!.ticks);

  it("writes minute 60 of a race of 1:05:54 under its place", () => {
    expect(labels(3954).map(({ text }) => text)).toEqual(["0", "15 min", "30 min", "45 min", "60 min"]);
    expect(labels(3954).at(-1)!.anchor).toBe("middle");
    expect(labels(3954).at(-1)!.at).toBeCloseTo(3600 / 3954, 10);
  });

  it("writes one too close to the finish against the end", () => {
    expect(labels(3800).at(-1)).toMatchObject({ text: "60 min", anchor: "end" });
  });

  it("leaves out one that would touch the label before it", () => {
    expect(labels(3630).map(({ text }) => text)).toEqual(["0", "15 min", "30 min", "45 min"]);
  });

  it("leaves out at most the last one, near the finish, in any race of up to four hours", () => {
    for (let total = 600; total <= 4 * 3600; total += 7) {
      const { ticks } = timeline(raceOrder().map(() => total / 16))!;
      const list = tickLabels(ticks);
      expect(ticks.length - list.length, `${total} s`).toBeLessThanOrEqual(1);
      expect(list[0]).toEqual({ text: "0", at: 0, anchor: "start" });
      if (list.length < ticks.length) {
        expect(ticks.at(-1)!.at, `${total} s`).toBeGreaterThan(0.9);
        expect(list.at(-1)!.at, `${total} s`).toBe(ticks.at(-2)!.at);
      }
    }
  });
});

describe("drawTimeline", () => {
  const box = { x: 50, y: 100, width: 980, height: 200 };
  const style = { run: "run", station: "station", pulse: "pulse", number: "number", font: "36px sans-serif" };
  function record(times: number[], samples: HeartRateSample[] = []) {
    const rects: Array<{ fill: unknown; x: number; y: number; width: number; height: number }> = [];
    const texts: Array<{ text: string; x: number; y: number }> = [];
    const path: Array<[number, number]> = [];
    const ctx: TimelineCanvas = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 0,
      lineJoin: "miter",
      font: "",
      textAlign: "left",
      textBaseline: "top",
      fillRect: (x, y, width, height) => rects.push({ fill: ctx.fillStyle, x, y, width, height }),
      fillText: (text, x, y) => texts.push({ text, x, y }),
      beginPath: () => {},
      moveTo: (x, y) => path.push([x, y]),
      lineTo: (x, y) => path.push([x, y]),
      stroke: () => {},
    };
    drawTimeline(ctx, timeline(times, 0, samples)!, box, style);
    return { rects, texts, path };
  }

  it("draws 16 pieces inside the box, with a gap between them", () => {
    const { rects } = record(TIMES);
    expect(rects).toHaveLength(16);
    rects.forEach((rect, i) => {
      expect(rect.x).toBeGreaterThanOrEqual(box.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(box.x + box.width);
      expect(rect.y + rect.height).toBeCloseTo(box.y + box.height, 6);
      const next = rects[i + 1];
      if (next) expect(next.x - (rect.x + rect.width)).toBeCloseTo(2, 6);
    });
  });

  it.each([
    ["with heart rate", pulse(0, TOTAL)],
    ["without", []],
  ])("tells runs from stations by height and number, not only by colour, %s", (_, samples) => {
    const { rects, texts } = record(TIMES, samples);
    const [run, station] = [rects[0]!, rects[1]!];
    expect(station.height).toBeGreaterThan(1.5 * run.height);
    expect(texts.map(({ text }) => text)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    // Digits of 36 px are about 26 px tall, and have to stand inside the box and over the bar.
    for (const { y } of texts) {
      expect(y).toBeLessThan(station.y);
      expect(y - 26).toBeGreaterThan(box.y);
    }
  });

  it("keeps the pulse above the numbers", () => {
    const { path, texts } = record(TIMES, pulse(0, TOTAL, (t) => 120 + (t % 60)));
    expect(path.length).toBeGreaterThan(50);
    for (const [x, y] of path) {
      expect(x).toBeGreaterThanOrEqual(box.x);
      expect(x).toBeLessThanOrEqual(box.x + box.width);
      expect(y).toBeGreaterThanOrEqual(box.y);
      // Digits of 36 px are about 26 px tall.
      expect(y).toBeLessThan(texts[0]!.y - 26);
    }
  });

  it("skips a time of zero", () => {
    expect(record(TIMES.map((value, i) => (i === 1 ? 0 : value))).rects).toHaveLength(15);
  });
});
