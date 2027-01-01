// Debrief card: an image to share after a race, with the 16 splits, the
// strongest and weakest segments and the difference from the target.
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
import { stationNames } from "./stations";
import { drawTimeline, timeline, type HeartRateSample, type Timeline, type TimelineCanvas } from "./timeline";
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
  /** The race as one bar. Null when every time is zero. */
  timeline: Timeline | null;
  /** True for the invented race of the page, so that nobody takes its card for a real one. */
  invented: boolean;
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
export function cardModel(
  segments: readonly Segment[],
  plan: Plan,
  { heartRate = [], invented = false }: { heartRate?: readonly HeartRateSample[]; invented?: boolean } = {},
): CardModel {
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
    timeline: timeline(actual, segments[0]!.start, heartRate),
    invented,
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

/** "Run 3", or the name of the station. `stations` holds the 8 names in race order. */
export function segmentLabel(
  language: Language,
  row: Pick<CardRow, "kind" | "index">,
  stations: readonly string[] = stationNames(language),
): string {
  if (row.kind === "run") return t(language, "segmentRun", { n: row.index });
  return stations[row.index - 1] ?? t(language, "segmentStation", { n: row.index });
}

/** "0:54 slower than the target", in words. */
export function differenceText(language: Language, diffSeconds: number): string {
  const rounded = Math.round(diffSeconds);
  if (rounded === 0) return t(language, "onTarget");
  const time = formatDuration(rounded);
  return t(language, rounded < 0 ? "fasterThanTarget" : "slowerThanTarget", { time });
}

/** The few canvas calls the card uses. A CanvasRenderingContext2D has them all. */
export interface CardCanvas extends TimelineCanvas {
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
  /** The runs of the bar. The stations have the tone of `ahead`, which is the accent of the page. */
  run: "#389a73",
} as const;

const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MARGIN = 40;
const FULL = CARD_WIDTH - 2 * MARGIN;
const TILE_GAP = 30;
const TILE = (FULL - TILE_GAP) / 2;
const TILE_PADDING = 20;
// The table. The runs show only their number, so the names of the stations
// get the room. The columns of the times have these widths, which a long time in
// a wide font passes ("59:59", "+59:59"): then they grow, and the names give way.
const RUNS = 270;
const STATIONS_LEFT = MARGIN + RUNS + 40;
/** The least space between the runs and the stations when the runs grow. */
const TABLE_GAP = 24;
const DIFF = 123;
const TIME = 103;
const CELL_GAP = 8;
/** A sample of the legend and the space before its name. */
const LEGEND_SAMPLE = 38;

function diffColour(seconds: number): string {
  const rounded = Math.round(seconds);
  if (rounded < 0) return CARD_COLOURS.ahead;
  if (rounded > 0) return CARD_COLOURS.behind;
  return CARD_COLOURS.ink;
}

/**
 * Writes `text` so it fits in `maxWidth`, shrinking the font from `size`
 * down to MIN_FONT_PX if needed, and then cutting the text. `x` is the left
 * edge, or the right edge when `align` is "right".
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
  let shown = value;
  for (let kept = [...value]; kept.length > 1 && ctx.measureText(shown).width > options.maxWidth; ) {
    kept = kept.slice(0, -1);
    shown = `${kept.join("").trimEnd()}\u2026`;
  }
  ctx.fillStyle = options.colour;
  ctx.textAlign = options.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(shown, x, y);
}

/** The words of `value` in as few lines of `maxWidth` as they need, at MIN_FONT_PX. */
function wrap(ctx: CardCanvas, value: string, weight: number, maxWidth: number): string[] {
  ctx.font = `${weight} ${MIN_FONT_PX}px ${FONT_FAMILY}`;
  const lines: string[] = [];
  for (const word of value.split(" ")) {
    const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
    if (lines.length > 0 && ctx.measureText(longer).width <= maxWidth) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** The width of a column of the table: `least`, or what its widest text needs at MIN_FONT_PX. */
function columnWidth(ctx: CardCanvas, values: readonly string[], weight: number, least: number): number {
  ctx.font = `${weight} ${MIN_FONT_PX}px ${FONT_FAMILY}`;
  return Math.max(least, ...values.map((value) => ctx.measureText(value).width));
}

/** What the parts of the bar mean: a sample of each one, in its colour and shape, and its name. */
function drawLegend(ctx: CardCanvas, { heartRate }: Timeline, language: Language, y: number): void {
  // Like the bar, the blocks stand on a line and a run is lower. The heart rate goes through the middle of the text.
  const entries: Array<{ name: string; colour: string; top: number; height: number }> = [
    { name: t(language, "legendRuns"), colour: CARD_COLOURS.run, top: y - 18, height: 18 },
    { name: t(language, "legendStations"), colour: CARD_COLOURS.ahead, top: y - 30, height: 30 },
  ];
  // Readings too far apart give an average but no line.
  if (heartRate && heartRate.lines.length > 0) {
    entries.push({ name: t(language, "legendPulse", { average: heartRate.average }), colour: CARD_COLOURS.ink, top: y - 15, height: 5 });
  }
  ctx.font = `400 ${MIN_FONT_PX}px ${FONT_FAMILY}`;
  const widths = entries.map(({ name }) => LEGEND_SAMPLE + ctx.measureText(name).width);
  const gap = Math.min(44, (FULL - widths.reduce((a, b) => a + b, 0)) / (entries.length - 1));
  let x = MARGIN;
  entries.forEach(({ name, colour, top, height }, i) => {
    ctx.fillStyle = colour;
    ctx.fillRect(x, top, LEGEND_SAMPLE - 10, height);
    text(ctx, name, x + LEGEND_SAMPLE, y, { size: MIN_FONT_PX, colour: CARD_COLOURS.muted, maxWidth: FULL });
    x += widths[i]! + gap;
  });
}

/** The minutes of the race under the bar, so that its width reads as time. */
function drawMinutes(ctx: CardCanvas, { ticks }: Timeline, box: { x: number; y: number; width: number; height: number }): void {
  const bottom = box.y + box.height;
  ctx.font = `400 ${MIN_FONT_PX}px ${FONT_FAMILY}`;
  ctx.textBaseline = "alphabetic";
  for (const { minutes, at } of ticks) {
    const label = minutes === 0 ? "0" : `${minutes} min`;
    const half = ctx.measureText(label).width / 2;
    const x = box.x + at * box.width;
    ctx.fillStyle = CARD_COLOURS.muted;
    ctx.fillRect(x, bottom + 3, 3, 8);
    // Centred under its mark, but never past the ends of the bar.
    ctx.textAlign = "left";
    ctx.fillText(label, Math.min(Math.max(x - half, box.x), box.x + box.width - 2 * half), bottom + 42);
  }
}

/**
 * Paints the card. The canvas must be CARD_WIDTH x CARD_HEIGHT pixels.
 * `stations` holds the names of the 8 stations in race order.
 */
export function drawCard(
  ctx: CardCanvas,
  model: CardModel,
  language: Language,
  stations: readonly string[] = stationNames(language),
): void {
  ctx.fillStyle = CARD_COLOURS.background;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Header: finish time and the target it is compared with, with the name of the page on the right.
  const sideWidth = 380;
  const right = CARD_WIDTH - MARGIN;
  text(ctx, t(language, "finishTime"), MARGIN, 76, { size: 40, colour: CARD_COLOURS.muted, maxWidth: FULL - sideWidth });
  text(ctx, t(language, "appTitle"), right, 76, { size: 40, weight: 600, colour: CARD_COLOURS.muted, maxWidth: sideWidth, align: "right" });
  if (model.invented) {
    text(ctx, t(language, "exampleCard"), right, 131, { size: 36, weight: 600, colour: CARD_COLOURS.ink, maxWidth: sideWidth, align: "right" });
  }
  text(ctx, formatDuration(model.finishSeconds), MARGIN, 184, { size: 120, weight: 700, colour: CARD_COLOURS.ink, maxWidth: FULL - sideWidth });
  text(ctx, `${differenceText(language, model.diffSeconds)} (${formatDuration(model.plannedSeconds)})`, MARGIN, 250, {
    size: 44,
    weight: 600,
    colour: diffColour(model.diffSeconds),
    maxWidth: FULL,
  });

  // The race as one bar, to scale, with the heart rate over it, what each part
  // means above and the minutes below.
  if (model.timeline) {
    drawLegend(ctx, model.timeline, language, 306);
    const box = { x: MARGIN, y: 326, width: FULL, height: 180 };
    drawTimeline(ctx, model.timeline, box, {
      run: CARD_COLOURS.run,
      station: CARD_COLOURS.ahead,
      pulse: CARD_COLOURS.ink,
      number: CARD_COLOURS.ink,
      font: `600 ${MIN_FONT_PX}px ${FONT_FAMILY}`,
    });
    drawMinutes(ctx, model.timeline, box);
  }

  // Two tiles: strongest and weakest segment.
  const tileTop = 566;
  const tileHeight = 154;
  const tiles: Array<[string, CardRow]> = [
    [t(language, "strongest"), model.strongest],
    [t(language, "weakest"), model.weakest],
  ];
  tiles.forEach(([label, row], i) => {
    const left = MARGIN + i * (TILE + TILE_GAP);
    const x = left + TILE_PADDING;
    const maxWidth = TILE - 2 * TILE_PADDING;
    ctx.fillStyle = CARD_COLOURS.tile;
    ctx.fillRect(left, tileTop, TILE, tileHeight);
    text(ctx, label, x, tileTop + 42, { size: 36, colour: CARD_COLOURS.muted, maxWidth });
    text(ctx, segmentLabel(language, row, stations), x, tileTop + 92, { size: 48, weight: 700, colour: CARD_COLOURS.ink, maxWidth });
    text(ctx, formatDiff(row.diffSeconds), x, tileTop + 138, {
      size: 40,
      weight: 600,
      colour: diffColour(row.diffSeconds),
      maxWidth,
    });
  });

  // The 16 splits: runs on the left, stations on the right. Each row shows
  // the segment, its time and its difference from the plan. The heading of the
  // runs says that they hold the walk through the transition area, so nobody
  // reads them as 1 km times.
  const tableTop = 764;
  text(ctx, t(language, "differenceFromTarget"), MARGIN, tableTop, { size: 36, colour: CARD_COLOURS.muted, maxWidth: FULL });
  ctx.fillStyle = CARD_COLOURS.rule;
  ctx.fillRect(MARGIN, tableTop + 14, FULL, 3);
  const headingY = tableTop + 94;
  const heading = { size: MIN_FONT_PX, weight: 600, colour: CARD_COLOURS.muted };
  const lines = wrap(ctx, t(language, "runsColumn"), heading.weight, RUNS);
  lines.forEach((line, i) =>
    text(ctx, line, MARGIN, headingY - 42 * (lines.length - 1 - i), { ...heading, maxWidth: RUNS }),
  );
  const columns = (kind: CardRow["kind"]) => {
    const rows = model.rows.filter((row) => row.kind === kind);
    return {
      time: columnWidth(ctx, rows.map((row) => formatDuration(row.actualSeconds)), 600, TIME),
      diff: columnWidth(ctx, rows.map((row) => formatDiff(row.diffSeconds)), 400, DIFF),
    };
  };
  const widths = { run: columns("run"), station: columns("station") };
  const runsRight = MARGIN + RUNS + (widths.run.time - TIME) + (widths.run.diff - DIFF);
  const stationsLeft = Math.max(STATIONS_LEFT, runsRight + TABLE_GAP);
  text(ctx, t(language, "stationsColumn"), stationsLeft, headingY, { ...heading, maxWidth: right - stationsLeft });
  const rowHeight = 57;
  for (const row of model.rows) {
    const run = row.kind === "run";
    const { time, diff } = widths[row.kind];
    const left = run ? MARGIN : stationsLeft;
    const rowRight = run ? runsRight : right;
    const timeRight = rowRight - diff - CELL_GAP;
    const y = headingY + row.index * rowHeight;
    text(ctx, run ? String(row.index) : segmentLabel(language, row, stations), left, y, {
      size: 40,
      colour: run ? CARD_COLOURS.muted : CARD_COLOURS.ink,
      maxWidth: timeRight - time - CELL_GAP - left,
    });
    text(ctx, formatDuration(row.actualSeconds), timeRight, y, {
      size: 40,
      weight: 600,
      colour: CARD_COLOURS.ink,
      maxWidth: time,
      align: "right",
    });
    text(ctx, formatDiff(row.diffSeconds), rowRight, y, {
      size: 40,
      colour: diffColour(row.diffSeconds),
      maxWidth: diff,
      align: "right",
    });
  }
}

/**
 * The drawing as a PNG image. `canvas.toBlob` would be the usual way, but Chrome
 * does it when it is idle: after typing in a field, that took 6.7 seconds.
 */
export function pngOf(canvas: HTMLCanvasElement): Blob {
  const bytes = atob(canvas.toDataURL("image/png").split(",")[1] ?? "");
  return new Blob([Uint8Array.from(bytes, (character) => character.charCodeAt(0))], { type: "image/png" });
}

/** Makes a canvas element with the card drawn on it. Browser only. */
export function renderCard(
  model: CardModel,
  language: Language,
  stations: readonly string[] = stationNames(language),
  doc: Document = document,
): HTMLCanvasElement {
  const canvas = doc.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new CardError("This browser cannot draw the card.");
  drawCard(ctx, model, language, stations);
  return canvas;
}
