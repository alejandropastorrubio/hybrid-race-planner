// Debrief card: an image to share after a race, with the 16 splits, the
// strongest and weakest segments and the difference from the plan.
//
// `cardModel` does the arithmetic and is plain data, so it is easy to test.
// `drawCard` paints a model on a canvas. It uses only a few drawing calls,
// so tests can pass a recording stand-in for the canvas.
//
// The card is 1080 x 1350 pixels (4:5, the shape phone apps show in full).
// On a 360-pixel-wide phone screen it is shown at a third of its size, so no
// text is smaller than 36 pixels: 12 pixels on that screen.

import { t, type Language } from "./i18n";
import { roundKeepingSum } from "./plan";
import { raceOrder, type Plan, type Segment, type SegmentKind } from "./types";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;
/** Smallest font size on the card, in card pixels. */
export const MIN_FONT_PX = 36;

/** One segment of the card. Times are whole seconds. */
export interface CardRow {
  kind: SegmentKind;
  index: number;
  actualSeconds: number;
  targetSeconds: number;
  /** Actual minus target: negative means faster than the plan. */
  diffSeconds: number;
}

export interface CardModel {
  rows: CardRow[];
  finishSeconds: number;
  plannedSeconds: number;
  diffSeconds: number;
  /** The segment furthest ahead of its target, relative to the target. */
  strongest: CardRow;
  /** The segment furthest behind its target, relative to the target. */
  weakest: CardRow;
}

/** Thrown when the segments or the plan cannot make a card. The message is shown to the user. */
export class CardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CardError";
  }
}

/**
 * Builds the card from 16 segments in race order and a plan.
 * The finish time is the sum of the segment durations, so the rows always add
 * up to it; each duration is rounded to whole seconds without changing the sum.
 */
export function cardModel(segments: readonly Segment[], plan: Plan): CardModel {
  const order = raceOrder();
  if (segments.length !== order.length) {
    throw new CardError(`A card needs ${order.length} segments, not ${segments.length}.`);
  }
  order.forEach(({ kind, index }, i) => {
    const segment = segments[i]!;
    const target = plan.targets[i];
    if (segment.kind !== kind || segment.index !== index) {
      throw new CardError(`Segment ${i + 1} should be ${kind} ${index}.`);
    }
    if (!(segment.end >= segment.start) || !Number.isFinite(segment.end - segment.start)) {
      throw new CardError(`The ${kind} ${index} segment ends before it starts.`);
    }
    if (!target || target.kind !== kind || target.index !== index) {
      throw new CardError(`The plan has no target for ${kind} ${index}.`);
    }
  });

  const exact = segments.map((s) => s.end - s.start);
  const finishSeconds = Math.round(exact.reduce((a, b) => a + b, 0));
  const actual = roundKeepingSum(exact, finishSeconds);
  const rows: CardRow[] = order.map(({ kind, index }, i) => {
    const actualSeconds = actual[i]!;
    const targetSeconds = plan.targets[i]!.seconds;
    return { kind, index, actualSeconds, targetSeconds, diffSeconds: actualSeconds - targetSeconds };
  });

  // Rank by the difference relative to the target, so a long station is not
  // always the weakest. A target of 0 s counts as 1 s.
  const relative = (row: CardRow) => row.diffSeconds / Math.max(row.targetSeconds, 1);
  let strongest = rows[0]!;
  let weakest = rows[0]!;
  for (const row of rows) {
    if (relative(row) < relative(strongest)) strongest = row;
    if (relative(row) > relative(weakest)) weakest = row;
  }

  const plannedSeconds = plan.targets.reduce((a, target) => a + target.seconds, 0);
  return {
    rows,
    finishSeconds,
    plannedSeconds,
    diffSeconds: finishSeconds - plannedSeconds,
    strongest,
    weakest,
  };
}

/** "4:05" under an hour, "1:04:05" from an hour. Rounds to whole seconds. */
export function formatDuration(seconds: number): string {
  const total = Math.round(Math.abs(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "+0:05" behind, "\u22120:05" ahead (a real minus sign), "0:00" on plan. */
export function formatDiff(seconds: number): string {
  const rounded = Math.round(seconds);
  if (rounded === 0) return "0:00";
  return (rounded > 0 ? "+" : "\u2212") + formatDuration(rounded);
}

export function segmentLabel(language: Language, row: Pick<CardRow, "kind" | "index">): string {
  return t(language, row.kind === "run" ? "segmentRun" : "segmentStation", { n: row.index });
}

/** "0:54 behind the plan", in words. */
export function differenceText(language: Language, diffSeconds: number): string {
  const rounded = Math.round(diffSeconds);
  if (rounded === 0) return t(language, "onPlan");
  const time = formatDuration(rounded);
  return t(language, rounded < 0 ? "aheadOfPlan" : "behindPlan", { time });
}

/** The few canvas calls the card uses. A CanvasRenderingContext2D has them all. */
export interface CardCanvas {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
}

// Colours. Each text colour has a contrast ratio of at least 4.5:1 on the
// background and on the tiles, and ahead or behind is also shown by the sign.
export const CARD_COLOURS = {
  background: "#f7f7f5",
  tile: "#ffffff",
  rule: "#d9d9d4",
  ink: "#1b1b1b",
  muted: "#55554f",
  ahead: "#0b6b4c",
  behind: "#b3261e",
} as const;

const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MARGIN = 50;
const GAP = 40;
const COLUMN = (CARD_WIDTH - 2 * MARGIN - GAP) / 2;

function diffColour(seconds: number): string {
  const rounded = Math.round(seconds);
  if (rounded < 0) return CARD_COLOURS.ahead;
  if (rounded > 0) return CARD_COLOURS.behind;
  return CARD_COLOURS.ink;
}

/**
 * Writes `text` so it fits in `maxWidth`, shrinking the font from `size`
 * down to MIN_FONT_PX if needed. `x` is the left edge, or the right edge
 * when `align` is "right".
 */
function text(
  ctx: CardCanvas,
  value: string,
  x: number,
  y: number,
  options: { size: number; weight?: number; colour: string; maxWidth: number; align?: "left" | "right" },
): void {
  let size = options.size;
  for (;;) {
    ctx.font = `${options.weight ?? 400} ${size}px ${FONT_FAMILY}`;
    if (size <= MIN_FONT_PX || ctx.measureText(value).width <= options.maxWidth) break;
    size = Math.max(MIN_FONT_PX, size - 2);
  }
  ctx.fillStyle = options.colour;
  ctx.textAlign = options.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(value, x, y);
}

/** Paints the card. The canvas must be CARD_WIDTH x CARD_HEIGHT pixels. */
export function drawCard(ctx: CardCanvas, model: CardModel, language: Language): void {
  const full = CARD_WIDTH - 2 * MARGIN;
  ctx.fillStyle = CARD_COLOURS.background;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Header: finish time and the difference from the plan.
  text(ctx, t(language, "appTitle"), MARGIN, 100, { size: 40, weight: 600, colour: CARD_COLOURS.muted, maxWidth: full });
  text(ctx, t(language, "finishTime"), MARGIN, 190, { size: 40, colour: CARD_COLOURS.muted, maxWidth: full });
  text(ctx, formatDuration(model.finishSeconds), MARGIN, 310, { size: 120, weight: 700, colour: CARD_COLOURS.ink, maxWidth: full });
  text(ctx, differenceText(language, model.diffSeconds), MARGIN, 380, {
    size: 44,
    weight: 600,
    colour: diffColour(model.diffSeconds),
    maxWidth: full,
  });

  // Two tiles: strongest and weakest segment.
  const tileTop = 430;
  const tileHeight = 200;
  const tiles: Array<[string, CardRow]> = [
    [t(language, "strongest"), model.strongest],
    [t(language, "weakest"), model.weakest],
  ];
  tiles.forEach(([label, row], i) => {
    const x = MARGIN + i * (COLUMN + GAP);
    const inner = COLUMN - 60;
    ctx.fillStyle = CARD_COLOURS.tile;
    ctx.fillRect(x, tileTop, COLUMN, tileHeight);
    text(ctx, label, x + 30, tileTop + 60, { size: 36, colour: CARD_COLOURS.muted, maxWidth: inner });
    text(ctx, segmentLabel(language, row), x + 30, tileTop + 120, { size: 48, weight: 700, colour: CARD_COLOURS.ink, maxWidth: inner });
    text(ctx, formatDiff(row.diffSeconds), x + 30, tileTop + 175, {
      size: 40,
      weight: 600,
      colour: diffColour(row.diffSeconds),
      maxWidth: inner,
    });
  });

  // The 16 splits: runs on the left, stations on the right. Each row shows
  // the segment, its time and its difference from the plan. The heading of the
  // runs says that they hold the walk through the transition area, so nobody
  // reads them as 1 km times.
  const tableTop = 680;
  text(ctx, t(language, "differenceFromPlan"), MARGIN, tableTop, { size: 36, colour: CARD_COLOURS.muted, maxWidth: full });
  ctx.fillStyle = CARD_COLOURS.rule;
  ctx.fillRect(MARGIN, tableTop + 20, full, 3);
  const headingY = tableTop + 72;
  text(ctx, t(language, "runsColumn"), MARGIN, headingY, { size: 36, weight: 600, colour: CARD_COLOURS.muted, maxWidth: COLUMN });
  text(ctx, t(language, "stationsColumn"), MARGIN + COLUMN + GAP, headingY, { size: 36, weight: 600, colour: CARD_COLOURS.muted, maxWidth: COLUMN });
  const rowHeight = 68;
  for (const row of model.rows) {
    const x = MARGIN + (row.kind === "run" ? 0 : COLUMN + GAP);
    const y = headingY + row.index * rowHeight;
    text(ctx, segmentLabel(language, row), x, y, { size: 40, colour: CARD_COLOURS.ink, maxWidth: 225 });
    text(ctx, formatDuration(row.actualSeconds), x + 350, y, {
      size: 40,
      weight: 600,
      colour: CARD_COLOURS.ink,
      maxWidth: 115,
      align: "right",
    });
    text(ctx, formatDiff(row.diffSeconds), x + COLUMN, y, {
      size: 40,
      colour: diffColour(row.diffSeconds),
      maxWidth: 110,
      align: "right",
    });
  }
}

/** Makes a canvas element with the card drawn on it. Browser only. */
export function renderCard(model: CardModel, language: Language, doc: Document = document): HTMLCanvasElement {
  const canvas = doc.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new CardError("This browser cannot draw the card.");
  drawCard(ctx, model, language);
  return canvas;
}
