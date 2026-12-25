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

/**
 * A stand-in for the canvas that records every text with its box. Widths are
 * estimated at 0.56 em per character, a little wider than common sans-serif
 * fonts for digits and lower-case letters.
 */
function recordingCanvas(): CardCanvas & { drawn: Drawn[] } {
  const sizeOf = (font: string) => Number(/(\d+)px/.exec(font)?.[1]);
  const ctx = {
    drawn: [] as Drawn[],
    fillStyle: "" as CardCanvas["fillStyle"],
    font: "",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    fillRect() {},
    measureText(value: string) {
      return { width: [...value].length * 0.56 * sizeOf(this.font) };
    },
    fillText(value: string, x: number, y: number) {
      const size = sizeOf(this.font);
      const width = this.measureText(value).width;
      const left = this.textAlign === "right" ? x - width : x;
      // Ascent about 0.8 em above the baseline, descent 0.25 em below.
      this.drawn.push({ text: value, size, left, right: left + width, top: y - 0.8 * size, bottom: y + 0.25 * size });
    },
  };
  return ctx;
}

describe("drawCard", () => {
  const model = cardModel(segmentsFrom(DURATIONS), PLAN);

  it.each(LANGUAGES)("in %s, every text is at least the minimum size, inside the card and apart from the others", (language) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    expect(ctx.drawn.length).toBeGreaterThan(16 * 3);
    for (const d of ctx.drawn) {
      expect(d.size, d.text).toBeGreaterThanOrEqual(MIN_FONT_PX);
      expect(d.left, d.text).toBeGreaterThanOrEqual(0);
      expect(d.right, d.text).toBeLessThanOrEqual(CARD_WIDTH);
      expect(d.top, d.text).toBeGreaterThanOrEqual(0);
      expect(d.bottom, d.text).toBeLessThanOrEqual(CARD_HEIGHT);
    }
    for (let i = 0; i < ctx.drawn.length; i++) {
      for (let j = i + 1; j < ctx.drawn.length; j++) {
        const [a, b] = [ctx.drawn[i]!, ctx.drawn[j]!];
        const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        expect(overlap, `"${a.text}" overlaps "${b.text}"`).toBe(false);
      }
    }
  });

  it.each(LANGUAGES)("in %s, shows every segment, the finish time and both tiles", (language) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    const texts = ctx.drawn.map((d) => d.text);
    for (const { kind, index } of raceOrder()) {
      const label = t(language, kind === "run" ? "segmentRun" : "segmentStation", { n: index });
      expect(texts.filter((x) => x === label).length, label).toBeGreaterThanOrEqual(1);
    }
    expect(texts).toContain(formatDuration(model.finishSeconds));
    expect(texts).toContain(t(language, "strongest"));
    expect(texts).toContain(t(language, "weakest"));
    expect(texts).toContain(t(language, "behindPlan", { time: formatDuration(model.diffSeconds) }));
  });

  it.each([
    ["es", "Carreras + transición"],
    ["ca", "Carreres + transició"],
    ["en", "Runs + transition"],
  ] as const)("in %s, heads the runs with %j, because they hold the walk to the next station", (language, heading) => {
    const ctx = recordingCanvas();
    drawCard(ctx, model, language);
    const at = (value: string) => ctx.drawn.find((d) => d.text === value)!;
    const firstRun = ctx.drawn.filter((d) => d.text === t(language, "segmentRun", { n: 1 })).at(-1)!;
    expect(at(heading).left).toBe(firstRun.left);
    expect(at(heading).bottom).toBeLessThan(firstRun.top);
    expect(at(t(language, "stationsColumn")).top).toBe(at(heading).top);
  });

  it("says when the race was on plan", () => {
    const ctx = recordingCanvas();
    const onPlan = cardModel(segmentsFrom(PLAN.targets.map((x) => x.seconds)), PLAN);
    drawCard(ctx, onPlan, "en");
    expect(ctx.drawn.map((d) => d.text)).toContain("On plan");
  });

  it("keeps a slow race inside the card", () => {
    // About four hours, with stations up to 25 minutes.
    const slow = DURATIONS.map((d, i) => (i % 2 === 0 ? d * 2.5 : d * 4.4));
    const ctx = recordingCanvas();
    drawCard(ctx, cardModel(segmentsFrom(slow), makePlan(4 * 3600)), "es");
    for (const d of ctx.drawn) expect(d.right, d.text).toBeLessThanOrEqual(CARD_WIDTH);
  });
});
