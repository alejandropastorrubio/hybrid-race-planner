// Writes synthetic FIT files shaped like a race recorded in a watch's HIIT
// mode: no laps, a distance that stays at zero, no positions, and the button
// presses kept as sets and splits. The true splits go next to each file.
//
//   node --experimental-strip-types scripts/make-hiit-file.ts [--seed 2026] [--out tests/fixtures/hiit]
//
// The same seed always gives byte-identical files. The races are the simulated
// ones of make-race-files.ts, so nothing here comes from a real athlete. The
// shape is the one described in docs/decisions/2026-12-24-real-watch-file.md.
// How long the short rests last and how often they appear are assumptions.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { SegmentKind } from "../src/types";
import { DEFAULT_SEED, SCENARIOS, mulberry32, scenarioSeed, simulate, type Scenario, type TrueSegment } from "./make-race-files.ts";

// ---------------------------------------------------------------------------
// FIT writer

/** Field number, size in bytes and FIT base type. */
export type FitField = [number: number, size: number, baseType: number];

const ENUM = 0x00;
const UINT8 = 0x02;
const UINT16 = 0x84;
const SINT32 = 0x85;
const UINT32 = 0x86;

/** CRC-16/ARC one bit at a time. Written apart from the parser's version, so each checks the other. */
function crc16(bytes: Iterable<number>): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/** A small FIT writer, enough to make synthetic activity files. */
export class FitWriter {
  private data: number[] = [];
  private defs = new Map<number, { fields: FitField[]; bigEndian: boolean; devSizes: number[] }>();

  /** Says how the messages of a local type are laid out. `global` is the FIT message number. */
  define(local: number, global: number, fields: FitField[], opts: { bigEndian?: boolean; devSizes?: number[] } = {}) {
    const bigEndian = opts.bigEndian ?? false;
    const devSizes = opts.devSizes ?? [];
    this.data.push(0x40 | (devSizes.length ? 0x20 : 0) | local, 0, bigEndian ? 1 : 0);
    this.data.push(...(bigEndian ? [global >> 8, global & 0xff] : [global & 0xff, global >> 8]));
    this.data.push(fields.length);
    for (const f of fields) this.data.push(...f);
    if (devSizes.length) {
      this.data.push(devSizes.length);
      devSizes.forEach((size, i) => this.data.push(i, size, 0));
    }
    this.defs.set(local, { fields, bigEndian, devSizes });
    return this;
  }

  /** One data message. `compressed` writes a compressed timestamp header with that 5-bit offset. */
  message(local: number, values: number[], compressed?: number) {
    const def = this.defs.get(local)!;
    this.data.push(compressed === undefined ? local : 0x80 | (local << 5) | compressed);
    def.fields.forEach(([, size, baseType], i) => {
      const buf = new DataView(new ArrayBuffer(size));
      const v = values[i]!;
      const le = !def.bigEndian;
      if (size === 1) buf.setUint8(0, v);
      else if (size === 2) buf.setUint16(0, v, le);
      else if (baseType === SINT32) buf.setInt32(0, v, le);
      else buf.setUint32(0, v, le);
      this.data.push(...new Uint8Array(buf.buffer));
    });
    for (const size of def.devSizes) this.data.push(...new Array<number>(size).fill(0xab));
    return this;
  }

  bytes(headerSize: 12 | 14 = 14): Uint8Array {
    const header = new Uint8Array(headerSize);
    const view = new DataView(header.buffer);
    header[0] = headerSize;
    header[1] = 0x20;
    view.setUint16(2, 2100, true);
    view.setUint32(4, this.data.length, true);
    header.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    if (headerSize === 14) view.setUint16(12, crc16(header.subarray(0, 12)), true);
    const body = new Uint8Array([...header, ...this.data, 0, 0]);
    new DataView(body.buffer).setUint16(body.length - 2, crc16(body.subarray(0, body.length - 2)), true);
    return body;
  }
}

// ---------------------------------------------------------------------------
// The race as the watch saw it

type SegmentName = { kind: SegmentKind; index: number };

export interface HiitScenario {
  /** Used in file names. */
  id: string;
  description: string;
  race: Scenario;
  /** Segments whose end the athlete forgot to press. */
  missedPressAfter: readonly SegmentName[];
  /** Segments with one press too many, somewhere in the middle. */
  extraPressIn: readonly SegmentName[];
}

const race = (id: string): Scenario => SCENARIOS.find((s) => s.id === id)!;

export const HIIT_SCENARIOS: readonly HiitScenario[] = [
  {
    id: "hiit-every-press",
    description: "HIIT mode, every press made.",
    race: race("race-fast"),
    missedPressAfter: [],
    extraPressIn: [],
  },
  {
    id: "hiit-missed-and-extra",
    description: "HIIT mode, one press missed and one extra: 16 pieces, but not the 16 segments.",
    race: race("race-steady"),
    missedPressAfter: [{ kind: "station", index: 3 }],
    extraPressIn: [{ kind: "run", index: 6 }],
  },
];

/** The share of presses that leave a short rest, and how long it can last. */
const SHORT_REST_SHARE = 0.7;
const SHORT_REST_SECONDS = [1, 6] as const;

export interface HiitSet {
  /** False for the short rest a press leaves. */
  active: boolean;
  start: number;
  end: number;
}

export interface HiitFile {
  fit: Uint8Array;
  /** The start, every press and the end, in seconds from the start. What a reader should find. */
  presses: number[];
  sets: HiitSet[];
  segments: TrueSegment[];
}

/** Unix time of the FIT epoch, 1989-12-31T00:00:00Z, in seconds. */
const FIT_EPOCH_SECONDS = Date.UTC(1989, 11, 31) / 1000;

export function makeHiitFile(scenario: HiitScenario, seed: number): HiitFile {
  const sim = simulate(scenario.race, seed);
  // A second stream of random numbers, so the race itself stays the one of make-race-files.ts.
  const rng = mulberry32(seed ^ 0x48494954);
  const seconds = (low: number, high: number) => Math.round((low + (high - low) * rng()) * 1000) / 1000;
  const has = (list: readonly SegmentName[], s: SegmentName) => list.some((x) => x.kind === s.kind && x.index === s.index);

  const end = sim.totalSeconds;
  const middle: number[] = [];
  for (const segment of sim.segments) {
    const length = segment.end - segment.start;
    if (has(scenario.extraPressIn, segment)) middle.push(segment.start + seconds(0.3 * length, 0.7 * length));
    const late = seconds(0, scenario.race.maxPressDelay);
    if (segment.end < end && !has(scenario.missedPressAfter, segment)) middle.push(segment.end + late);
  }
  const presses = [0, ...middle, end];

  const sets: HiitSet[] = [];
  presses.slice(1).forEach((next, i) => {
    let start = presses[i]!;
    if (i > 0 && rng() < SHORT_REST_SHARE) {
      const rest = seconds(...SHORT_REST_SECONDS);
      sets.push({ active: false, start, end: start + rest });
      start += rest;
    }
    sets.push({ active: true, start, end: next });
  });

  const epoch = Date.parse(scenario.race.startTime) / 1000 - FIT_EPOCH_SECONDS;
  const clock = (t: number) => epoch + Math.floor(t);
  const milliseconds = (set: HiitSet) => Math.round((set.end - set.start) * 1000);
  const writer = new FitWriter()
    // file_id: an activity, made by the manufacturer number kept for development.
    .define(0, 0, [[0, 1, ENUM], [1, 2, UINT16], [4, 4, UINT32]])
    .message(0, [4, 255, epoch])
    // record: timestamp, heart rate, distance.
    .define(1, 20, [[253, 4, UINT32], [3, 1, UINT8], [5, 4, UINT32]]);
  for (const sample of sim.samples) writer.message(1, [clock(sample.time), sample.heartRate, 0]);
  // set: timestamp, start time, duration, type (0 rest, 1 active), message index.
  writer.define(2, 225, [[254, 4, UINT32], [6, 4, UINT32], [0, 4, UINT32], [5, 1, UINT8], [10, 2, UINT16]]);
  sets.forEach((set, i) => writer.message(2, [clock(set.end), clock(set.start), milliseconds(set), set.active ? 1 : 0, i]));
  // split: message index, type (3 active, 4 rest), elapsed time, start time, end time.
  writer.define(3, 312, [[254, 2, UINT16], [0, 1, ENUM], [1, 4, UINT32], [9, 4, UINT32], [27, 4, UINT32]]);
  sets.forEach((set, i) => writer.message(3, [i, set.active ? 3 : 4, milliseconds(set), clock(set.start), clock(set.end)]));

  return { fit: writer.bytes(), presses, sets, segments: sim.segments };
}

/** The answer key of one file. */
export function hiitTruth(scenario: HiitScenario, seed: number, file: HiitFile): string {
  const truth = {
    scenario: scenario.id,
    description: `Synthetic file from scripts/make-hiit-file.ts. ${scenario.description}`,
    seed,
    startTime: scenario.race.startTime,
    totalSeconds: file.presses.at(-1),
    segments: file.segments,
    presses: file.presses,
    missedPressAfter: scenario.missedPressAfter,
    extraPressIn: scenario.extraPressIn,
  };
  return JSON.stringify(truth, null, 2) + "\n";
}

/** Every HIIT fixture, keyed by file name. */
export function generateHiit(baseSeed: number = DEFAULT_SEED): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  HIIT_SCENARIOS.forEach((scenario, position) => {
    const seed = scenarioSeed(baseSeed, SCENARIOS.length + position);
    const file = makeHiitFile(scenario, seed);
    files.set(`${scenario.id}.fit`, file.fit);
    files.set(`${scenario.id}.truth.json`, new TextEncoder().encode(hiitTruth(scenario, seed, file)));
  });
  return files;
}

export const HIIT_FIXTURES_DIR = fileURLToPath(new URL("../tests/fixtures/hiit/", import.meta.url));

function main(): void {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: String(DEFAULT_SEED) },
      out: { type: "string", default: HIIT_FIXTURES_DIR },
    },
  });
  const seed = Number(values.seed);
  if (!Number.isInteger(seed) || seed < 0) throw new Error(`--seed must be a whole number, got "${values.seed}".`);
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  for (const [name, content] of generateHiit(seed)) {
    writeFileSync(join(out, name), content);
    console.log(`${join(out, name)}  ${content.length} bytes`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
