// The race at a glance: the 16 pieces on one bar, to scale, with the heart
// rate over it when the file has one.
//
// `timeline` does the arithmetic and is plain data, so it is easy to test.
// `drawTimeline` paints it on the card's canvas and `timelineSvg` on the page.
//
// Runs and stations differ in tone and also in height, and each station has its
// number on top, so the bar can be read without telling the colours apart. The
// heart rate has a band of its own above the bar. It shares the bar's time, not
// its height, so nobody reads a pulse off a station.

import { raceOrder, type SegmentKind } from "./types";

/** One heart rate reading. */
export interface HeartRateSample {
  /** Seconds from the start of the activity. */
  time: number;
  /** Beats per minute. */
  bpm: number;
}

export interface TimelinePiece {
  kind: SegmentKind;
  /** 1 to 8. */
  index: number;
  seconds: number;
  /** Where it starts, from 0 (the start of the race) to 1 (the finish). */
  from: number;
  /** Its part of the race, from 0 to 1. */
  part: number;
}

export interface HeartRateLine {
  /** Beats per minute, over the readings of the race. */
  highest: number;
  average: number;
  /** One line for each stretch without a gap. `x` goes from 0 to 1 in time, `y` from 0 (bottom) to 1 (top). */
  lines: Array<Array<{ x: number; y: number }>>;
}

export interface Timeline {
  pieces: TimelinePiece[];
  totalSeconds: number;
  /** Whole minutes to write under the bar, with their place from 0 to 1. */
  ticks: Array<{ minutes: number; at: number }>;
  heartRate: HeartRateLine | null;
}

/** Points of the heart rate line. More would not be seen at phone size. */
const LINE_POINTS = 120;
/** Without a reading for this long, the line stops instead of guessing. */
const GAP_SECONDS = 60;
/**
 * Part of the line that may lie at the bottom edge. The pulse starts the race
 * far below the rest, and on a scale that shows it whole nothing else moves.
 */
const LOW_PART = 0.05;
/** The least the scale covers, so that a steady pulse does not look like a mountain range. */
const LEAST_BEATS = 20;
// 16 pieces of just under an hour, the most the page takes, are 16 hours.
const TICK_MINUTES = [5, 10, 15, 20, 30, 60, 120, 240];
const MOST_TICKS = 5;

/**
 * The bar for 16 times in race order. `start` is where the race starts in the
 * activity, so that the heart rate lines up. Null when the times add up to nothing.
 */
export function timeline(seconds: readonly number[], start = 0, samples: readonly HeartRateSample[] = []): Timeline | null {
  const order = raceOrder();
  if (seconds.length !== order.length || seconds.some((value) => !Number.isFinite(value) || value < 0)) return null;
  const totalSeconds = seconds.reduce((a, b) => a + b, 0);
  if (totalSeconds <= 0) return null;
  let time = 0;
  const pieces = order.map(({ kind, index }, i) => {
    const piece = { kind, index, seconds: seconds[i]!, from: time / totalSeconds, part: seconds[i]! / totalSeconds };
    time += seconds[i]!;
    return piece;
  });
  return { pieces, totalSeconds, ticks: ticks(totalSeconds), heartRate: heartRateLine(samples, start, totalSeconds) };
}

function ticks(totalSeconds: number): Timeline["ticks"] {
  const total = totalSeconds / 60;
  const step = TICK_MINUTES.find((minutes) => total / minutes <= MOST_TICKS) ?? 240;
  const list: Timeline["ticks"] = [];
  for (let minutes = 0; minutes < total; minutes += step) list.push({ minutes, at: minutes / total });
  return list;
}

function heartRateLine(samples: readonly HeartRateSample[], start: number, totalSeconds: number): HeartRateLine | null {
  // Some watches write 0 while they look for the pulse.
  const inRace = samples.filter(({ time, bpm }) => bpm > 0 && time >= start && time <= start + totalSeconds);
  if (inRace.length < 2) return null;

  // The mean of the readings in each small stretch of the race.
  const stretch = totalSeconds / LINE_POINTS;
  const lines: Array<Array<{ x: number; bpm: number }>> = [];
  let group: HeartRateSample[] = [];
  let groupStretch = -1;
  let previous = -Infinity;
  const closeGroup = () => {
    if (group.length === 0) return;
    lines.at(-1)!.push({ x: (mean(group.map(({ time }) => time)) - start) / totalSeconds, bpm: mean(group.map(({ bpm }) => bpm)) });
    group = [];
  };
  for (const sample of inRace) {
    const at = Math.min(LINE_POINTS - 1, Math.floor((sample.time - start) / stretch));
    if (sample.time - previous > GAP_SECONDS) {
      closeGroup();
      lines.push([]);
    } else if (at !== groupStretch) {
      closeGroup();
    }
    group.push(sample);
    groupStretch = at;
    previous = sample.time;
  }
  closeGroup();

  const levels = lines.flat().map(({ bpm }) => bpm).sort((a, b) => a - b);
  let [bottom, top] = [levels[Math.floor(LOW_PART * levels.length)]!, levels.at(-1)!];
  const missing = Math.max(0, LEAST_BEATS - (top - bottom)) / 2;
  [bottom, top] = [bottom - missing, top + missing];
  const height = (bpm: number) => Math.max(0, (bpm - bottom) / (top - bottom));
  return {
    highest: Math.round(inRace.reduce((most, { bpm }) => Math.max(most, bpm), 0)),
    average: Math.round(mean(inRace.map(({ bpm }) => bpm))),
    // One point alone draws nothing.
    lines: lines.filter((line) => line.length > 1).map((line) => line.map(({ x, bpm }) => ({ x, y: height(bpm) }))),
  };
}

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export interface TimelineFacts {
  runSeconds: number;
  stationSeconds: number;
  longestRun: TimelinePiece;
  longestStation: TimelinePiece;
}

/** What the picture shows, for the text that says the same. */
export function timelineFacts({ pieces }: Timeline): TimelineFacts {
  const of = (kind: SegmentKind) => pieces.filter((piece) => piece.kind === kind);
  const total = (list: TimelinePiece[]) => list.reduce((a, { seconds }) => a + seconds, 0);
  const longest = (list: TimelinePiece[]) => list.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  const [runs, stations] = [of("run"), of("station")];
  return {
    runSeconds: total(runs),
    stationSeconds: total(stations),
    longestRun: longest(runs),
    longestStation: longest(stations),
  };
}

// Sizes on the card, as parts of the height of the picture. From the top: the
// heart rate, the numbers of the stations, the bar.
const PULSE_BAND = 0.38;
const WITH_PULSE = { numbers: 0.6, station: 0.35, run: 0.2 };
/** Without heart rate the bar takes its room. */
const WITHOUT_PULSE = { numbers: 0.22, station: 0.72, run: 0.42 };

/** The canvas calls the picture uses. A CanvasRenderingContext2D has them all. */
export interface TimelineCanvas {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
}

export interface TimelineStyle {
  run: string;
  station: string;
  pulse: string;
  number: string;
  /** Font of the station numbers, in canvas form. */
  font: string;
}

/** Paints the picture in a box of the canvas. */
export function drawTimeline(
  ctx: TimelineCanvas,
  { pieces, heartRate }: Timeline,
  box: { x: number; y: number; width: number; height: number },
  style: TimelineStyle,
): void {
  const bottom = box.y + box.height;
  const pulse = heartRate?.lines ?? [];
  const sizes = pulse.length > 0 ? WITH_PULSE : WITHOUT_PULSE;
  for (const { kind, index, from, part } of pieces) {
    const height = sizes[kind] * box.height;
    const x = box.x + from * box.width;
    // Two pixels of background between pieces, unless the piece is too short for them.
    const width = Math.max(1, part * box.width - 2);
    if (part === 0) continue;
    ctx.fillStyle = style[kind];
    ctx.fillRect(x, bottom - height, width, height);
    if (kind === "run") continue;
    ctx.font = style.font;
    ctx.fillStyle = style.number;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(String(index), x + width / 2, box.y + sizes.numbers * box.height);
  }
  for (const line of pulse) {
    ctx.strokeStyle = style.pulse;
    ctx.lineWidth = 5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    line.forEach(({ x, y }, i) => {
      const [px, py] = [box.x + x * box.width, box.y + (1 - y) * PULSE_BAND * box.height];
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
}

// Sizes of the minutes on the page at 320 pixels, the narrowest phones, as
// parts of the picture: one character, and the least space between two labels.
const CHARACTER = 0.0285;
const SPACE = 0.0125;

export interface TickLabel {
  text: string;
  /** The place of its minute, from 0 to 1. */
  at: number;
  /** "middle" under its minute. "start" and "end" are against that end of the picture, where the middle does not fit. */
  anchor: "start" | "middle" | "end";
}

/** The minutes to write under the bar of the page. One that would touch the label before it on the narrowest phones is left out. */
export function tickLabels(ticks: Timeline["ticks"]): TickLabel[] {
  const labels: TickLabel[] = [];
  let free = 0;
  for (const { minutes, at } of ticks) {
    const text = minutes === 0 ? "0" : `${minutes} min`;
    const width = text.length * CHARACTER;
    const anchor = minutes === 0 ? "start" : at + width / 2 > 1 ? "end" : "middle";
    const left = { start: 0, middle: at - width / 2, end: 1 - width }[anchor];
    if (left < free) continue;
    free = left + width + SPACE;
    labels.push({ text, at, anchor });
  }
  return labels;
}

const SVG = "http://www.w3.org/2000/svg";

/**
 * The picture for the page. Places are percentages, so it follows the width of
 * the screen while the text keeps its size. The colours come from the style
 * sheet, by class: `run`, `station`, `pulse` and `tick`.
 */
export function timelineSvg({ pieces, ticks, heartRate }: Timeline, label: string, doc: Document = document): SVGSVGElement {
  const make = (name: string, attributes: Record<string, string | number>, text?: string): SVGElement => {
    const node = doc.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const percent = (value: number) => `${(100 * value).toFixed(3)}%`;
  // Without heart rate the bar moves up and the picture is shorter.
  const pulse = heartRate && heartRate.lines.length > 0 ? 56 : 0;
  const bar = { top: pulse + 20, station: 48, run: 28 };
  const bottom = bar.top + bar.station;
  const svg = make("svg", { role: "img", "aria-label": label, width: "100%", height: bottom + 22 }) as SVGSVGElement;

  if (pulse > 0) {
    // A box of its own stretches the line to the width; the stroke does not stretch.
    const band = make("svg", { x: 0, y: 3, width: "100%", height: pulse - 6, viewBox: "0 0 1000 100", preserveAspectRatio: "none", overflow: "visible" });
    for (const line of heartRate!.lines) {
      const points = line.map(({ x, y }) => `${(1000 * x).toFixed(1)},${(100 * (1 - y)).toFixed(1)}`).join(" ");
      band.append(make("polyline", { class: "pulse", points, "vector-effect": "non-scaling-stroke" }));
    }
    svg.append(band);
  }
  for (const { kind, index, from, part } of pieces) {
    if (part === 0) continue;
    svg.append(make("rect", { class: kind, x: percent(from), y: bottom - bar[kind], width: percent(part), height: bar[kind] }));
    if (kind === "station") svg.append(make("text", { class: "number", x: percent(from + part / 2), y: bar.top - 5, "text-anchor": "middle" }, String(index)));
  }
  for (const { text, at, anchor } of tickLabels(ticks)) {
    // The mark is at the minute even when its label is not.
    svg.append(make("line", { x1: percent(at), x2: percent(at), y1: bottom + 1, y2: bottom + 5 }));
    svg.append(make("text", { class: "tick", x: anchor === "end" ? "100%" : percent(at), y: bottom + 18, "text-anchor": anchor }, text));
  }
  return svg;
}
