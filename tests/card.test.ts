import { describe, expect, it } from "vitest";
import {
  CARD_COLOURS,
  CARD_HEIGHT,
  CARD_WIDTH,
  CardError,
  MIN_FONT_PX,
  cardModel,
  drawCard,
  formatDiff,
  formatDuration,
  type CardCanvas,
} from "../src/card";
import { LANGUAGES, t } from "../src/i18n";
import { makePlan } from "../src/plan";
import { MAX_STATION_NAME, stationNames } from "../src/stations";
import { raceOrder, type Segment } from "../src/types";

/** Made-up segments: back to back, from a list of 16 durations in seconds. */
function segmentsFrom(durations: number[]): Segment[] {
  let start = 0;
  return raceOrder().map(({ kind, index }, i) => {
    const segment = { kind, index, start, end: start + durations[i]! };
    start = segment.end;
    return segment;
  });
}

// A made-up race of 76:33 against a plan of 75:00: runs near 5 minutes, stations from 3 to 7.
const DURATIONS = [295, 250, 300.4, 260, 305, 180, 310, 270, 312, 300, 315, 230, 320, 410.6, 330, 205];
const PLAN = makePlan(4500);

describe("cardModel", () => {
  const model = cardModel(segmentsFrom(DURATIONS), PLAN);

  it("adds the rounded rows up to the finish time", () => {
    expect(model.finishSeconds).toBe(Math.round(DURATIONS.reduce((a, b) => a + b, 0)));
    expect(model.rows.reduce((a, r) => a + r.actualSeconds, 0)).toBe(model.finishSeconds);
    expect(model.plannedSeconds).toBe(4500);
    expect(model.diffSeconds).toBe(model.finishSeconds - 4500);
  });

  it("gives each row its target and difference", () => {
    const run1 = model.rows[0]!;
    expect(run1).toMatchObject({ kind: "run", index: 1, actualSeconds: 295, targetSeconds: PLAN.targets[0]!.seconds });
    expect(run1.diffSeconds).toBe(295 - PLAN.targets[0]!.seconds);
  });

  it("picks the strongest and weakest segments relative to their targets", () => {
    // Even plan: every target is about 281 s. Station 3 (180 s) is furthest ahead,
    // station 7 (410.6 s) furthest behind.
    expect(model.strongest).toMatchObject({ kind: "station", index: 3 });
    expect(model.weakest).toMatchObject({ kind: "station", index: 7 });
  });

  it("ranks relative to the target, not in seconds", () => {
    // Run 1 is 30 s over a 100 s target (30%); station 1 is 60 s over a 600 s target (10%).
    const plan = { ...PLAN, targets: PLAN.targets.map((target, i) => ({ ...target, seconds: i === 0 ? 100 : i === 1 ? 600 : 300 })) };
    const durations = new Array(16).fill(300);
    durations[0] = 130;
    durations[1] = 660;
    expect(cardModel(segmentsFrom(durations), plan).weakest).toMatchObject({ kind: "run", index: 1 });
  });

  it("copes with a target of zero seconds", () => {
    const plan = { ...PLAN, targets: PLAN.targets.map((target, i) => ({ ...target, seconds: i === 5 ? 0 : target.seconds })) };
    expect(cardModel(segmentsFrom(DURATIONS), plan).weakest).toMatchObject({ kind: "station", index: 3 });
  });

  it.each([
    ["15 segments", segmentsFrom(DURATIONS).slice(0, 15), /16 segments/],
    ["segments out of order", (() => { const s = segmentsFrom(DURATIONS); [s[0], s[2]] = [s[2]!, s[0]!]; return s; })(), /should be run 1/],
    ["a segment that ends before it starts", segmentsFrom(DURATIONS.map((d, i) => (i === 4 ? -5 : d))), /run 3 segment ends before/],
    ["a segment with no end", segmentsFrom(DURATIONS.map((d, i) => (i === 4 ? Number.NaN : d))), /run 3 segment ends before/],
  ])("rejects %s", (_name, segments, message) => {
    expect(() => cardModel(segments, PLAN)).toThrow(CardError);
    expect(() => cardModel(segments, PLAN)).toThrow(message);
  });

  it("rejects a plan with missing targets", () => {
    expect(() => cardModel(segmentsFrom(DURATIONS), { ...PLAN, targets: PLAN.targets.slice(0, 10) })).toThrow(/no target for run 6/);
  });
});

describe("formatting", () => {
  it.each([
    [0, "0:00"],
    [5.4, "0:05"],
    [59.5, "1:00"],
    [245, "4:05"],
    [3599, "59:59"],
    [3600, "1:00:00"],
    [3845, "1:04:05"],
  ])("formatDuration(%s) is %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });

  it("signs differences with plus and a real minus", () => {
    expect(formatDiff(5)).toBe("+0:05");
    expect(formatDiff(-65)).toBe("\u22121:05");
    expect(formatDiff(0.4)).toBe("0:00");
  });
});

// Contrast ratio from WCAG 2.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("card colours", () => {
  it.each(["ink", "muted", "ahead", "behind"] as const)("%s text has 4.5:1 contrast on the background and tiles", (name) => {
    expect(contrast(CARD_COLOURS[name], CARD_COLOURS.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(CARD_COLOURS[name], CARD_COLOURS.tile)).toBeGreaterThanOrEqual(4.5);
  });
});

interface Drawn {
  text: string;
  size: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The width of a character in em, for a weight such as 400. */
type Widths = (character: string, weight: number) => number;

/** A little wider than common sans-serif fonts for digits and lower-case letters. */
const estimated: Widths = (character) => (character === "W" ? 0.95 : 0.56);

/** DejaVu Sans, the font of many Linux computers and a wide one: its digits and signs, measured in Chrome, and about its letters. */
const wideFont: Widths = (character, weight) => {
  const bold = weight >= 600;
  if (/\d/.test(character)) return bold ? 0.696 : 0.636;
  if (character === ":") return bold ? 0.4 : 0.337;
  if (/[+\u2212]/.test(character)) return 0.838;
  if (/[W\u2026]/.test(character)) return bold ? 1.103 : 1;
  return bold ? 0.62 : 0.56;
};

/** A stand-in for the canvas that records every text with its box. */
function recordingCanvas(widths = estimated): CardCanvas & { drawn: Drawn[] } {
  const sizeOf = (font: string) => Number(/(\d+)px/.exec(font)?.[1]);
  const ctx = {
    drawn: [] as Drawn[],
    fillStyle: "" as CardCanvas["fillStyle"],
    font: "",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    strokeStyle: "",
    lineWidth: 1,
    lineJoin: "miter" as CanvasLineJoin,
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    measureText(value: string) {
      const weight = Number(/^\d+/.exec(this.font)?.[0]);
      return { width: [...value].reduce((sum, c) => sum + widths(c, weight), 0) * sizeOf(this.font) };
    },
    fillText(value: string, x: number, y: number) {
      const size = sizeOf(this.font);
      const width = this.measureText(value).width;
      const left = this.textAlign === "right" ? x - width : this.textAlign === "center" ? x - width / 2 : x;
      // Ascent about 0.8 em above the baseline, descent 0.25 em below.
      this.drawn.push({ text: value, size, left, right: left + width, top: y - 0.8 * size, bottom: y + 0.25 * size });
    },
  };
  return ctx;
}

/** Every text is at least the minimum size, inside the card and apart from the others. */
function expectReadable(drawn: Drawn[]): void {
  expect(drawn.length).toBeGreaterThan(16 * 3);
  for (const d of drawn) {
    expect(d.size, d.text).toBeGreaterThanOrEqual(MIN_FONT_PX);
    expect(d.left, d.text).toBeGreaterThanOrEqual(0);
    expect(d.right, d.text).toBeLessThanOrEqual(CARD_WIDTH);
    expect(d.top, d.text).toBeGreaterThanOrEqual(0);
    expect(d.bottom, d.text).toBeLessThanOrEqual(CARD_HEIGHT);
  }
  for (let i = 0; i < drawn.length; i++) {
    for (let j = i + 1; j < drawn.length; j++) {
      const [a, b] = [drawn[i]!, drawn[j]!];
      const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(overlap, `"${a.text}" overlaps "${b.text}"`).toBe(false);
    }
  }
}

describe("drawCard", () => {
  const model = cardModel(segmentsFrom(DURATIONS), PLAN);

  it.each(LANGUAGES)("in %s, every text is readable", (language) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    expectReadable(ctx.drawn);
  });

  it.each(LANGUAGES)("in %s, shows every segment, the finish time and both tiles", (language) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    const texts = ctx.drawn.map((d) => d.text);
    // The runs show their number, under the heading of the runs.
    const labels = raceOrder().map(({ kind, index }) => (kind === "run" ? String(index) : stationNames(language)[index - 1]!));
    expect(texts).toEqual(expect.arrayContaining(labels));
    // Station 3 is the strongest, so its whole name is on its tile and in the table.
    expect(texts.filter((x) => x === stationNames(language)[2])).toHaveLength(2);
    expect(texts).toContain(formatDuration(model.finishSeconds));
    expect(texts).toContain(t(language, "strongest"));
    expect(texts).toContain(t(language, "weakest"));
    // What the finish time is compared with, and by how much.
    expect(texts).toContain(`${t(language, "slowerThanTarget", { time: formatDuration(model.diffSeconds) })} (1:15:00)`);
  });

  it.each([
    ["es", ["Carreras +", "transición"]],
    ["ca", ["Carreres +", "transició"]],
    ["en", ["Runs +", "transition"]],
  ] as const)("in %s, heads the runs with %j, because they hold the walk to the next station", (language, lines) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    // The last "1" is the one of the table: the bar has its own, over station 1.
    const at = (value: string) => ctx.drawn.filter((d) => d.text === value).at(-1)!;
    expect(lines.join(" ")).toBe(t(language, "runsColumn"));
    const [first, last] = lines.map(at);
    expect(first!.left).toBe(at("1").left);
    expect(last!.left).toBe(at("1").left);
    expect(first!.bottom).toBeLessThan(last!.top);
    expect(last!.bottom).toBeLessThan(at("1").top);
    expect(at(t(language, "stationsColumn")).top).toBe(last!.top);
  });

  it("shows the names the user typed", () => {
    const names = stationNames("en", [null, null, "Rope pull", null, null, null, null, null]);
    const ctx = recordingCanvas();
    drawCard(ctx, model, "en", names);
    const texts = ctx.drawn.map((d) => d.text);
    expect(texts.filter((x) => x === "Rope pull")).toHaveLength(2);
    expect(texts).not.toContain("Sled pull");
    expect(texts).toContain("Wall balls");
  });

  it("stays readable with the longest names, and cuts the ones too wide to fit", () => {
    const average = "Sled push, then a rope".padEnd(MAX_STATION_NAME, "x");
    const wide = "W".repeat(MAX_STATION_NAME);
    const ctx = recordingCanvas();
    drawCard(ctx, model, "en", [average, average, wide, average, wide, average, average, average]);
    expectReadable(ctx.drawn);
    const texts = ctx.drawn.map((d) => d.text);
    expect(texts).toContain(average);
    expect(texts).not.toContain(wide);
    expect(texts.filter((x) => /^W+\u2026$/.test(x))).toHaveLength(3);
  });

  it("stays readable when every time is close to an hour", () => {
    const ctx = recordingCanvas();
    const heartRate = [0, 5, 10].map((time) => ({ time, bpm: 200 }));
    const long = cardModel(segmentsFrom(DURATIONS.map(() => 3599)), makePlan(60), { heartRate, invented: true });
    drawCard(ctx, long, "es");
    expectReadable(ctx.drawn);
  });

  // Times and targets of the 16 segments, in turns. The page takes up to 59:59 for each.
  it.each([
    ["one slow station", [[280, 270], [610, 590], [280, 270], [240, 240]]],
    ["stations of more than 20 minutes", [[300, 290], [1244, 640], [300, 310], [1444, 2044]]],
    ["the longest times and differences", [[3599, 0], [3599, 0], [600, 3599], [600, 3599]]],
  ] as const)("cuts no time and no difference, with %s", (_, turns) => {
    const plan = { ...PLAN, targets: PLAN.targets.map((target, i) => ({ ...target, seconds: turns[i % 4]![1] })) };
    const long = cardModel(segmentsFrom(PLAN.targets.map((_, i) => turns[i % 4]![0])), plan);
    for (const widths of [estimated, wideFont]) {
      for (const language of LANGUAGES) {
        for (const names of [stationNames(language), new Array<string>(8).fill("W".repeat(MAX_STATION_NAME))]) {
          const ctx = recordingCanvas(widths);
          drawCard(ctx, long, language, names);
          expectReadable(ctx.drawn);
          // The table is the last thing on the card: a name or number, a time and a difference in each row.
          const table = ctx.drawn.slice(-16 * 3).map((d) => d.text);
          expect(table.filter((_, i) => i % 3 !== 0)).toEqual(long.rows.flatMap((row) => [formatDuration(row.actualSeconds), formatDiff(row.diffSeconds)]));
          // The names give way, but never to less than nine letters. The first row is run 1, the second station 1.
          names.forEach((name, i) => {
            const shown = table[3 + 6 * i]!.replace("\u2026", "");
            expect(name.startsWith(shown) && shown.length >= Math.min(9, name.length), `${name} as ${table[3 + 6 * i]}`).toBe(true);
          });
        }
      }
    }
  });

  it("keeps the columns of the table in place with usual times, also in a wide font", () => {
    for (const widths of [estimated, wideFont]) {
      const ctx = recordingCanvas(widths);
      drawCard(ctx, model, "en");
      const [number, runTime, runDiff, name, time, diff] = ctx.drawn.slice(-16 * 3);
      expect([number!.left, runTime!.right, runDiff!.right]).toEqual([40, 179, 310]);
      expect([name!.left, time!.right, diff!.right]).toEqual([350, 909, 1040]);
    }
  });

  it("says when the race met the target", () => {
    const ctx = recordingCanvas();
    const onPlan = cardModel(segmentsFrom(PLAN.targets.map((x) => x.seconds)), PLAN);
    drawCard(ctx, onPlan, "en");
    expect(ctx.drawn.map((d) => d.text)).toContain("On target (1:15:00)");
  });

  it.each(LANGUAGES)("in %s, says that an invented race is invented, and only then", (language) => {
    const heartRate = Array.from({ length: 900 }, (_, i) => ({ time: 5 * i, bpm: 140 + (i % 30) }));
    const invented = cardModel(segmentsFrom(DURATIONS), PLAN, { heartRate, invented: true });
    expect(invented.timeline!.heartRate).not.toBeNull();
    const [marked, plain] = [recordingCanvas(), recordingCanvas()];
    drawCard(marked, invented, language);
    drawCard(plain, model, language);
    expectReadable(marked.drawn);
    expect(marked.drawn.map((d) => d.text)).toContain(t(language, "exampleCard"));
    expect(plain.drawn.map((d) => d.text)).not.toContain(t(language, "exampleCard"));
    expect(marked.drawn.map((d) => d.text)).toContain(t(language, "legendPulse", { average: invented.timeline!.heartRate!.average }));
  });

  it.each(LANGUAGES)("in %s, says what the parts of the bar are, over it, and the minutes, under it", (language) => {
    const heartRate = Array.from({ length: 900 }, (_, i) => ({ time: 5 * i, bpm: 150 }));
    const ctx = recordingCanvas();
    drawCard(ctx, cardModel(segmentsFrom(DURATIONS), PLAN, { heartRate }), language);
    const at = (value: string) => ctx.drawn.find((d) => d.text === value)!;
    const legend = [t(language, "legendRuns"), t(language, "legendStations"), t(language, "legendPulse", { average: 150 })].map(at);
    for (const entry of legend) expect(entry.bottom).toBeLessThan(at("1").top);
    // The race takes 1:16:33. The label of minute 60 is at 78% of the bar.
    const minutes = ["0", "20 min", "40 min", "60 min"].map(at);
    for (const label of minutes) expect(label.top).toBeGreaterThan(at("8").bottom);
    expect((minutes[3]!.left + minutes[3]!.right) / 2).toBeCloseTo(40 + (3600 / 4593) * 1000, 6);
  });

  it.each([
    ["in its place in a race of 1:06:00", 3960, 40 + (3600 / 3960) * 1000],
    ["moved in to fit in a race of 1:00:30", 3630, CARD_WIDTH - 40 - (6 * 0.56 * 36) / 2],
  ])("writes the last minutes of the bar, %s", (_, total, middle) => {
    const ctx = recordingCanvas();
    drawCard(ctx, cardModel(segmentsFrom(DURATIONS.map(() => total / 16)), makePlan(total)), "en");
    expectReadable(ctx.drawn);
    const label = ctx.drawn.find((d) => d.text === "60 min")!;
    expect((label.left + label.right) / 2).toBeCloseTo(middle, 6);
  });

  it.each([
    ["no heart rate", []],
    ["readings too far apart to draw a line", [0, 1000, 2000].map((time) => ({ time, bpm: 150 }))],
  ])("with %s, the legend has no heart rate", (_, heartRate) => {
    const ctx = recordingCanvas();
    drawCard(ctx, cardModel(segmentsFrom(DURATIONS), PLAN, { heartRate }), "en");
    const texts = ctx.drawn.map((d) => d.text);
    expect(texts).toContain("Stations 1\u20138");
    expect(texts.filter((x) => /heart rate/i.test(x))).toEqual([]);
  });

  it("numbers the stations on the bar", () => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, "en");
    expect(ctx.drawn.filter((d) => /^[1-8]$/.test(d.text))).toHaveLength(8 + 8);
  });

  it("still makes a card when every time is zero", () => {
    const zero = cardModel(segmentsFrom(DURATIONS.map(() => 0)), PLAN);
    expect(zero.timeline).toBeNull();
    drawCard(recordingCanvas(), zero, "en");
  });

  it("keeps a slow race inside the card", () => {
    // About four hours, with stations up to 25 minutes.
    const slow = DURATIONS.map((d, i) => (i % 2 === 0 ? d * 2.5 : d * 4.4));
    const ctx = recordingCanvas();
    drawCard(ctx, cardModel(segmentsFrom(slow), makePlan(4 * 3600)), "es");
    for (const d of ctx.drawn) expect(d.right, d.text).toBeLessThanOrEqual(CARD_WIDTH);
  });
});
