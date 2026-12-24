import { describe, expect, it } from "vitest";
import { FIT_EPOCH_OFFSET_S, fitCrc, parseFit } from "../src/parsers/fit";
import { ParseError } from "../src/types";

// A small FIT writer, enough to make synthetic activity files for the tests.
// Base types: 0x00 enum, 0x02 uint8, 0x84 uint16, 0x85 sint32, 0x86 uint32.
type Field = [number: number, size: number, baseType: number];

class FitWriter {
  private data: number[] = [];
  private defs = new Map<number, { fields: Field[]; bigEndian: boolean; devSizes: number[] }>();

  define(local: number, global: number, fields: Field[], opts: { bigEndian?: boolean; devSizes?: number[] } = {}) {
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
      else if (baseType === 0x85) buf.setInt32(0, v, le);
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
    if (headerSize === 14) view.setUint16(12, fitCrc(header.subarray(0, 12)), true);
    const body = new Uint8Array([...header, ...this.data, 0, 0]);
    new DataView(body.buffer).setUint16(body.length - 2, fitCrc(body.subarray(0, body.length - 2)), true);
    return body;
  }
}

const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

// 2026-03-01T09:00:00Z in FIT seconds.
const T0 = Date.UTC(2026, 2, 1, 9) / 1000 - FIT_EPOCH_OFFSET_S;
const deg = (d: number) => Math.round((d * 2 ** 31) / 180);

const FILE_ID: Field[] = [[0, 1, 0x00]];
const RECORD: Field[] = [
  [253, 4, 0x86],
  [0, 4, 0x85],
  [1, 4, 0x85],
  [3, 1, 0x02],
  [5, 4, 0x86],
];
const LAP: Field[] = [
  [253, 4, 0x86],
  [2, 4, 0x86],
  [7, 4, 0x86],
];

/** Three samples 5 s apart, two laps, an activity file. */
function smallActivity(): FitWriter {
  return new FitWriter()
    .define(0, 0, FILE_ID)
    .message(0, [4])
    .define(1, 20, RECORD)
    .message(1, [T0, deg(51.5), deg(-0.12), 120, 0])
    .message(1, [T0 + 5, deg(51.5001), deg(-0.12), 0xff, 1250])
    .message(1, [T0 + 10, deg(51.5002), deg(-0.12), 151, 2575])
    .define(2, 19, LAP)
    .message(2, [T0 + 6, T0, 6000])
    .message(2, [T0 + 10, T0 + 6, 4000]);
}

describe("fitCrc", () => {
  it("matches the CRC-16/ARC check value", () => {
    expect(fitCrc(new TextEncoder().encode("123456789"))).toBe(0xbb3d);
  });
});

describe("parseFit", () => {
  it("reads times, positions, heart rate, distance and laps", () => {
    const activity = parseFit(buffer(smallActivity().bytes()));
    expect(activity.points.map((p) => p.time)).toEqual([0, 5, 10]);
    expect(activity.points.map((p) => p.distance)).toEqual([0, 12.5, 25.75]);
    expect(activity.points.map((p) => p.heartRate)).toEqual([120, undefined, 151]);
    expect(activity.points[1]!.latitude).toBeCloseTo(51.5001, 6);
    expect(activity.points[1]!.longitude).toBeCloseTo(-0.12, 6);
    expect(activity.laps).toEqual([
      { start: 0, end: 6 },
      { start: 6, end: 10 },
    ]);
  });

  it("reads a 12-byte header", () => {
    expect(parseFit(buffer(smallActivity().bytes(12))).points).toHaveLength(3);
  });

  it("reads compressed timestamps, including when the 5-bit offset wraps", () => {
    const w = new FitWriter()
      .define(0, 20, RECORD)
      .message(0, [T0 + 30, deg(1), deg(2), 100, 0]) // T0 + 30 ends in some 5-bit value
      .define(1, 20, [[3, 1, 0x02]]);
    const last5 = (T0 + 30) & 0x1f;
    w.message(1, [101], (last5 + 1) & 0x1f) // one second later
      .message(1, [102], (last5 + 3) & 0x1f) // two more
      .message(1, [103], last5); // wraps: 32 - 3 = 29 seconds later
    const points = parseFit(buffer(w.bytes())).points;
    expect(points.map((p) => p.time)).toEqual([0, 1, 3, 32]);
    expect(points.map((p) => p.heartRate)).toEqual([100, 101, 102, 103]);
    expect(points[1]!.latitude).toBeUndefined();
  });

  it("reads big-endian messages and skips developer fields", () => {
    const w = new FitWriter()
      .define(3, 20, RECORD, { bigEndian: true, devSizes: [2, 4] })
      .message(3, [T0, deg(-33.9), deg(151.2), 140, 100000])
      .message(3, [T0 + 1, deg(-33.9), deg(151.2), 141, 100350]);
    const points = parseFit(buffer(w.bytes())).points;
    expect(points.map((p) => p.distance)).toEqual([1000, 1003.5]);
    expect(points.map((p) => p.heartRate)).toEqual([140, 141]);
    expect(points[0]!.latitude).toBeCloseTo(-33.9, 6);
  });

  it("builds a lap from its start and elapsed time when the end is missing", () => {
    const w = smallActivity()
      .define(4, 19, [
        [2, 4, 0x86],
        [7, 4, 0x86],
      ])
      .message(4, [T0 + 10, 2500]);
    expect(parseFit(buffer(w.bytes())).laps.at(-1)).toEqual({ start: 10, end: 12.5 });
  });

  it("starts the clock at the first lap when it begins before the first sample", () => {
    const w = new FitWriter()
      .define(0, 19, LAP)
      .message(0, [T0 + 20, T0, 20000])
      .define(1, 20, RECORD)
      .message(1, [T0 + 4, deg(1), deg(2), 100, 0]);
    const activity = parseFit(buffer(w.bytes()));
    expect(activity.points[0]!.time).toBe(4);
    expect(activity.laps).toEqual([{ start: 0, end: 20 }]);
  });

  it("reads two FIT files chained one after the other", () => {
    const first = smallActivity().bytes();
    const second = new FitWriter()
      .define(0, 20, RECORD)
      .message(0, [T0 + 15, deg(51.5003), deg(-0.12), 155, 3900])
      .bytes(12);
    const points = parseFit(buffer(new Uint8Array([...first, ...second]))).points;
    expect(points.map((p) => p.time)).toEqual([0, 5, 10, 15]);
  });

  const flipped = (() => {
    const b = smallActivity().bytes();
    b[30] = b[30]! ^ 0x01;
    return b;
  })();
  const broken: Array<[string, Uint8Array, RegExp]> = [
    ["an empty file", new Uint8Array(), /not a FIT file: it is too short/],
    ["a text file", new TextEncoder().encode("<gpx>this is not a fit file</gpx>"), /not a FIT file/],
    ["a truncated file", smallActivity().bytes().slice(0, 60), /incomplete/],
    ["a file with a changed byte", flipped, /damaged: the check at the end/],
    [
      "a file with junk after it",
      new Uint8Array([...smallActivity().bytes(), 1, 2, 3]),
      /damaged: there are extra bytes/,
    ],
    [
      "a course file",
      new FitWriter().define(0, 0, FILE_ID).message(0, [6]).define(1, 20, RECORD).message(1, [T0, 0, 0, 1, 0]).bytes(),
      /not a recorded activity/,
    ],
    ["a file with no samples", new FitWriter().define(0, 0, FILE_ID).message(0, [4]).bytes(), /no recorded samples/],
  ];

  it.each(broken)("rejects %s with a clear ParseError", (_name, bytes, message) => {
    expect(() => parseFit(buffer(bytes))).toThrow(ParseError);
    expect(() => parseFit(buffer(bytes))).toThrow(message);
  });

  it("rejects a message with no definition even when the CRC is right", () => {
    const w = new FitWriter().define(0, 20, RECORD);
    const raw = w.bytes();
    // Turn the definition header (0x40) into a data header for local type 0.
    raw[14] = 0x00;
    new DataView(raw.buffer).setUint16(raw.length - 2, fitCrc(raw.subarray(0, raw.length - 2)), true);
    expect(() => parseFit(buffer(raw))).toThrow(/a message comes before its definition/);
  });

  it("rejects a definition that runs past the end of the data", () => {
    const raw = new FitWriter().define(0, 20, RECORD).bytes();
    raw[14 + 5] = 200; // claim 200 fields
    new DataView(raw.buffer).setUint16(raw.length - 2, fitCrc(raw.subarray(0, raw.length - 2)), true);
    expect(() => parseFit(buffer(raw))).toThrow(/runs past the end/);
  });
});
