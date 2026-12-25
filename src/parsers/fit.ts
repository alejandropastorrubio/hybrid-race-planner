// FIT parser. FIT is the binary format most watches record in. This is a
// minimal decoder of our own: it reads only what an Activity needs (record,
// lap, set and split messages) and skips everything else by size, so it needs
// no dependency and no copy of the full FIT profile.
//
// The file layout follows the FIT protocol published by Garmin in the FIT SDK:
// a 12- or 14-byte header, then records, then a 2-byte CRC. Each record is a
// definition message (field numbers, sizes and types for one local message
// type) or a data message laid out by the last definition for its local type.
//
// Button presses are normally laps. A watch in its HIIT mode writes no laps:
// the presses are the starts and ends of its sets and splits instead. When a
// file has no usable laps, those become the laps (see lapsFromMarks).

import { ParseError, type Activity, type Lap, type Point } from "../types";

/** For the text of an error. */
const FIT = { format: "FIT" } as const;

/** Seconds between the Unix epoch and the FIT epoch, 1989-12-31T00:00:00Z. */
export const FIT_EPOCH_OFFSET_S = 631_065_600;

// Global message numbers.
const MESG_FILE_ID = 0;
const MESG_LAP = 19;
const MESG_RECORD = 20;
const MESG_SET = 225;
const MESG_SPLIT = 312;

// Field numbers.
const FIELD_TIMESTAMP = 253;
const FILE_ID_TYPE = 0;
const FILE_TYPE_ACTIVITY = 4;
const RECORD_LAT = 0;
const RECORD_LONG = 1;
const RECORD_HEART_RATE = 3;
const RECORD_DISTANCE = 5;
const LAP_START_TIME = 2;
const LAP_TOTAL_ELAPSED_TIME = 7;
const SET_DURATION = 0;
const SET_START_TIME = 6;
/** A set keeps its timestamp in field 254, not in 253 like other messages. */
const SET_TIMESTAMP = 254;
const SPLIT_TYPE = 0;
const SPLIT_TOTAL_ELAPSED_TIME = 1;
const SPLIT_START_TIME = 9;
const SPLIT_END_TIME = 27;

/**
 * Split types that follow a button press or a workout step: the intervals (3
 * to 8), run and rest (12, 13) and workout round (14). The watch writes others
 * by itself, such as run/walk detection (17, 18, 22), and those mark nothing.
 */
const PRESSED_SPLIT_TYPES = new Set([3, 4, 5, 6, 7, 8, 12, 13, 14]);

/**
 * Marks closer together than this are one press. In HIIT mode a press often
 * leaves a rest of a few seconds before the next set starts. No run or station
 * is this short.
 */
export const SHORT_PIECE_SECONDS = 10;

const SEMICIRCLES_TO_DEGREES = 180 / 2 ** 31;

interface FieldDef {
  number: number;
  size: number;
  baseType: number;
}

interface Definition {
  global: number;
  littleEndian: boolean;
  fields: FieldDef[];
  /** Total size of developer fields, which are skipped. */
  devSize: number;
}

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800,
  0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];

/** The FIT CRC-16 of `bytes`, as defined in the FIT protocol. */
export function fitCrc(bytes: Uint8Array, crc = 0): number {
  for (const byte of bytes) {
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf]!;
  }
  return crc;
}

/**
 * Reads one numeric value of a base type, or undefined when the field holds
 * the type's "invalid" value or is not a single number of that type.
 */
function readValue(
  view: DataView,
  offset: number,
  field: FieldDef,
  littleEndian: boolean,
): number | undefined {
  const type = field.baseType & 0x1f;
  const size = [1, 1, 1, 2, 2, 4, 4, -1, 4, 8, 1, 2, 4, 1][type];
  if (size === undefined || size !== field.size) return undefined;
  let value: number;
  let invalid: number;
  switch (type) {
    case 0: // enum
    case 2: // uint8
    case 13: // byte
      value = view.getUint8(offset);
      invalid = 0xff;
      break;
    case 1: // sint8
      value = view.getInt8(offset);
      invalid = 0x7f;
      break;
    case 3: // sint16
      value = view.getInt16(offset, littleEndian);
      invalid = 0x7fff;
      break;
    case 4: // uint16
      value = view.getUint16(offset, littleEndian);
      invalid = 0xffff;
      break;
    case 5: // sint32
      value = view.getInt32(offset, littleEndian);
      invalid = 0x7fffffff;
      break;
    case 6: // uint32
      value = view.getUint32(offset, littleEndian);
      invalid = 0xffffffff;
      break;
    case 8: // float32
      value = view.getFloat32(offset, littleEndian);
      return Number.isFinite(value) ? value : undefined;
    case 9: // float64
      value = view.getFloat64(offset, littleEndian);
      return Number.isFinite(value) ? value : undefined;
    case 10: // uint8z
      value = view.getUint8(offset);
      invalid = 0;
      break;
    case 11: // uint16z
      value = view.getUint16(offset, littleEndian);
      invalid = 0;
      break;
    case 12: // uint32z
      value = view.getUint32(offset, littleEndian);
      invalid = 0;
      break;
    default:
      return undefined;
  }
  return value === invalid ? undefined : value;
}

interface RawRecord {
  timestamp: number;
  latitude?: number;
  longitude?: number;
  heartRate?: number;
  distance?: number;
}

/** A lap, set or split as the file has it, in FIT seconds. */
interface RawLap {
  start?: number;
  end?: number;
  elapsed?: number;
}

/** Everything decoded from the file, before it becomes an Activity. */
interface Decoded {
  records: RawRecord[];
  laps: RawLap[];
  /** Sets and pressed splits: the marks of a file without laps. */
  marks: RawLap[];
  fileType?: number;
}

/** Reads a FIT activity file into an Activity. Throws a ParseError when it cannot. */
export function parseFit(file: ArrayBuffer): Activity {
  const bytes = new Uint8Array(file);
  const view = new DataView(file);
  const decoded: Decoded = { records: [], laps: [], marks: [] };

  let fileStart = 0;
  // A FIT file may hold several FIT files one after another (chained).
  do {
    fileStart = decodeOne(bytes, view, fileStart, decoded);
  } while (fileStart < bytes.length);
  const { records, fileType } = decoded;

  if (fileType !== undefined && fileType !== FILE_TYPE_ACTIVITY) {
    throw new ParseError(
      "not-an-activity",
      "This FIT file is not a recorded activity. It may be a course, a workout or settings.",
      FIT,
    );
  }
  if (records.length === 0) {
    throw new ParseError("no-samples", "This FIT file has no recorded samples.", FIT);
  }

  records.sort((a, b) => a.timestamp - b.timestamp);
  let lapList = intervals(decoded.laps);
  let lapSource: Activity["lapSource"];
  // One lap over the whole activity is what a watch writes when nobody pressed.
  if (lapList.filter((lap) => lap.end > lap.start).length < 2) {
    const marked = lapsFromMarks(intervals(decoded.marks), records[0]!.timestamp, records.at(-1)!.timestamp);
    if (marked.length >= 2) {
      lapList = marked;
      lapSource = "sets";
    }
  }

  // The activity starts at the first sample or the first lap, whichever is earlier.
  const origin = Math.min(records[0]!.timestamp, lapList[0]?.start ?? Infinity);

  const points: Point[] = records.map((r) => {
    const point: Point = { time: r.timestamp - origin };
    if (r.distance !== undefined) point.distance = r.distance;
    if (r.heartRate !== undefined) point.heartRate = r.heartRate;
    if (r.latitude !== undefined && r.longitude !== undefined) {
      point.latitude = r.latitude;
      point.longitude = r.longitude;
    }
    return point;
  });
  const laps: Lap[] = lapList.map((lap) => ({ start: lap.start - origin, end: lap.end - origin }));
  return lapSource ? { points, laps, lapSource } : { points, laps };
}

/** The laps, sets or splits whose start and end are known, sorted by start. */
function intervals(raw: RawLap[]): Lap[] {
  return raw
    .map((lap) => {
      const end = lap.end ?? (lap.start !== undefined && lap.elapsed !== undefined ? lap.start + lap.elapsed : undefined);
      const start = lap.start ?? (end !== undefined && lap.elapsed !== undefined ? end - lap.elapsed : undefined);
      return start !== undefined && end !== undefined && end >= start ? { start, end } : undefined;
    })
    .filter((lap): lap is Lap => lap !== undefined)
    .sort((a, b) => a.start - b.start);
}

/**
 * Laps from sets and splits. Every start and end between the first and the
 * last sample is a mark, and each lap goes from one mark to the next. A mark
 * within a few seconds of the one before is the same press, and the first one
 * counts: the athlete presses on arriving, and the watch adds a short rest.
 */
function lapsFromMarks(marked: Lap[], first: number, last: number): Lap[] {
  const times = marked
    .filter(({ start, end }) => end > first && start < last)
    .flatMap(({ start, end }) => [Math.max(start, first), Math.min(end, last)])
    .sort((a, b) => a - b);
  const presses: number[] = [];
  for (const time of times) {
    const previous = presses.at(-1);
    if (previous === undefined || time - previous >= SHORT_PIECE_SECONDS) presses.push(time);
  }
  return presses.slice(1).map((end, i) => ({ start: presses[i]!, end }));
}

/** Decodes the FIT file that starts at `start`. Returns the offset just after it. */
function decodeOne(bytes: Uint8Array, view: DataView, start: number, decoded: Decoded): number {
  const damaged = (what: string) => new ParseError("damaged", `This FIT file is damaged: ${what}.`, FIT);

  if (bytes.length - start < 12) {
    throw start === 0
      ? new ParseError(bytes.length === 0 ? "empty" : "wrong-format", "This file is not a FIT file: it is too short.", FIT)
      : damaged("there are extra bytes at the end");
  }
  const headerSize = bytes[start]!;
  const signature = String.fromCharCode(...bytes.subarray(start + 8, start + 12));
  if ((headerSize !== 12 && headerSize !== 14) || signature !== ".FIT") {
    throw start === 0
      ? new ParseError(signature === ".FIT" ? "damaged" : "wrong-format", "This file is not a FIT file.", FIT)
      : damaged("there are extra bytes at the end");
  }
  if (headerSize === 14 && bytes.length - start >= 14) {
    const headerCrc = view.getUint16(start + 12, true);
    if (headerCrc !== 0 && headerCrc !== fitCrc(bytes.subarray(start, start + 12))) {
      throw damaged("the header check failed");
    }
  }
  const dataSize = view.getUint32(start + 4, true);
  const dataStart = start + headerSize;
  const dataEnd = dataStart + dataSize;
  if (dataEnd + 2 > bytes.length) {
    throw new ParseError("incomplete", "This FIT file is incomplete: it ends before all its data.", FIT);
  }
  const fileCrc = view.getUint16(dataEnd, true);
  if (fileCrc !== fitCrc(bytes.subarray(start, dataEnd))) {
    throw damaged("the check at the end of the file failed");
  }

  const definitions = new Map<number, Definition>();
  let lastTimestamp: number | undefined;
  let offset = dataStart;
  const need = (n: number) => {
    if (offset + n > dataEnd) throw damaged("a message runs past the end of the data");
  };

  while (offset < dataEnd) {
    const header = bytes[offset++]!;
    let local: number;
    let compressedOffset: number | undefined;

    if (header & 0x80) {
      // Compressed timestamp header: a data message with a 5-bit time offset.
      local = (header >> 5) & 0x03;
      compressedOffset = header & 0x1f;
    } else if (header & 0x40) {
      // Definition message.
      local = header & 0x0f;
      need(5);
      const littleEndian = bytes[offset + 1] === 0;
      const global = view.getUint16(offset + 2, littleEndian);
      const count = bytes[offset + 4]!;
      offset += 5;
      need(count * 3);
      const fields: FieldDef[] = [];
      for (let i = 0; i < count; i++) {
        fields.push({ number: bytes[offset]!, size: bytes[offset + 1]!, baseType: bytes[offset + 2]! });
        offset += 3;
      }
      let devSize = 0;
      if (header & 0x20) {
        need(1);
        const devCount = bytes[offset++]!;
        need(devCount * 3);
        for (let i = 0; i < devCount; i++) devSize += bytes[offset + i * 3 + 1]!;
        offset += devCount * 3;
      }
      definitions.set(local, { global, littleEndian, fields, devSize });
      continue;
    } else {
      local = header & 0x0f;
    }

    // Data message.
    const definition = definitions.get(local);
    if (!definition) throw damaged("a message comes before its definition");
    const values = new Map<number, number>();
    for (const field of definition.fields) {
      need(field.size);
      const value = readValue(view, offset, field, definition.littleEndian);
      if (value !== undefined) values.set(field.number, value);
      offset += field.size;
    }
    need(definition.devSize);
    offset += definition.devSize;

    let timestamp = values.get(FIELD_TIMESTAMP);
    if (compressedOffset !== undefined) {
      if (lastTimestamp === undefined) throw damaged("a compressed time comes before any full time");
      // No bitwise maths here: it is signed and 32-bit, and breaks from 2058 on.
      const last5Bits = lastTimestamp % 32;
      timestamp = lastTimestamp - last5Bits + compressedOffset;
      if (compressedOffset < last5Bits) timestamp += 32;
    }
    if (timestamp !== undefined) lastTimestamp = timestamp;

    if (definition.global === MESG_FILE_ID) {
      const type = values.get(FILE_ID_TYPE);
      if (type !== undefined) decoded.fileType ??= type;
    } else if (definition.global === MESG_RECORD && timestamp !== undefined) {
      const record: RawRecord = { timestamp };
      const lat = values.get(RECORD_LAT);
      const long = values.get(RECORD_LONG);
      if (lat !== undefined && long !== undefined) {
        record.latitude = lat * SEMICIRCLES_TO_DEGREES;
        record.longitude = long * SEMICIRCLES_TO_DEGREES;
      }
      const heartRate = values.get(RECORD_HEART_RATE);
      if (heartRate !== undefined && heartRate > 0) record.heartRate = heartRate;
      const distance = values.get(RECORD_DISTANCE);
      if (distance !== undefined) record.distance = distance / 100;
      decoded.records.push(record);
    } else if (definition.global === MESG_LAP) {
      const lap: RawLap = {};
      const lapStart = values.get(LAP_START_TIME);
      if (lapStart !== undefined) lap.start = lapStart;
      if (timestamp !== undefined) lap.end = timestamp;
      const elapsed = values.get(LAP_TOTAL_ELAPSED_TIME);
      if (elapsed !== undefined) lap.elapsed = elapsed / 1000;
      decoded.laps.push(lap);
    } else if (definition.global === MESG_SET) {
      const start = values.get(SET_START_TIME);
      const duration = values.get(SET_DURATION);
      const end = start !== undefined && duration !== undefined ? start + duration / 1000 : values.get(SET_TIMESTAMP);
      decoded.marks.push({ start, end, elapsed: duration === undefined ? undefined : duration / 1000 });
    } else if (definition.global === MESG_SPLIT && PRESSED_SPLIT_TYPES.has(values.get(SPLIT_TYPE) ?? -1)) {
      const elapsed = values.get(SPLIT_TOTAL_ELAPSED_TIME);
      decoded.marks.push({
        start: values.get(SPLIT_START_TIME),
        end: values.get(SPLIT_END_TIME),
        elapsed: elapsed === undefined ? undefined : elapsed / 1000,
      });
    }
  }
  return dataEnd + 2;
}
