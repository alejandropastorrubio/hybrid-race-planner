// Puts still PNG pictures together into one animated PNG (APNG), with Node's
// own zlib and nothing else. Browsers play it in an <img>; a program that does
// not know the format shows the first frame.
//
// It stays small in two ways: each frame holds only the rectangle that changed
// since the one before, and the colours go in a palette of 256.
//
// Formats: https://www.w3.org/TR/png-3/ (PNG, third edition, with APNG).

import { crc32, deflateSync, inflateSync } from "node:zlib";

/** A picture of `width` x `height` pixels, three bytes each: red, green, blue. */
export interface Picture {
  width: number;
  height: number;
  rgb: Uint8Array;
}

/** A picture and how long it stays, in milliseconds. */
export interface Frame extends Picture {
  milliseconds: number;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Reads a PNG of 8 bits per channel, with or without transparency, as browsers write it. */
export function decodePng(file: Uint8Array): Picture {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (!bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error("This is not a PNG file.");
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, colour, , , interlaced] = body.subarray(8);
      channels = colour === 2 ? 3 : colour === 6 ? 4 : 0;
      if (depth !== 8 || channels === 0 || interlaced !== 0) throw new Error("This kind of PNG file is not supported.");
    } else if (type === "IDAT") {
      data.push(body);
    }
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  if (width === 0 || raw.length !== (stride + 1) * height) throw new Error("This PNG file is damaged.");

  const lines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? lines[y * stride + x - channels]! : 0;
      const up = y > 0 ? lines[(y - 1) * stride + x]! : 0;
      const corner = x >= channels && y > 0 ? lines[(y - 1) * stride + x - channels]! : 0;
      lines[y * stride + x] = raw[y * (stride + 1) + 1 + x]! + predict(filter, left, up, corner);
    }
  }
  if (channels === 3) return { width, height, rgb: lines };
  // Screenshots are opaque, so the transparency is dropped.
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) rgb.set(lines.subarray(4 * i, 4 * i + 3), 3 * i);
  return { width, height, rgb };
}

/** What a PNG filter expects a byte to be, from the bytes around it. */
function predict(filter: number, left: number, up: number, corner: number): number {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) throw new Error("This PNG file is damaged.");
  const guess = left + up - corner;
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

/** The animation as a file. `plays` is how many times it runs; 0 is for ever. The last frame stays. */
export function encodeApng(frames: readonly Frame[], plays: number): Buffer {
  const first = frames[0];
  if (!first) throw new Error("An animation needs a frame.");
  const { width, height } = first;
  if (frames.some((frame) => frame.width !== width || frame.height !== height)) throw new Error("Every frame needs the same size.");

  const palette = paletteOf(frames);
  const parts: Array<{ box: Box; milliseconds: number; data: Buffer }> = [];
  frames.forEach((frame, i) => {
    const box = i === 0 ? { x: 0, y: 0, width, height } : changedBox(frames[i - 1]!, frame);
    // A frame like the one before only makes that one last longer.
    if (!box) parts.at(-1)!.milliseconds += frame.milliseconds;
    else parts.push({ box, milliseconds: frame.milliseconds, data: compress(frame, box, palette) });
  });

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3, 0, 0, 0], 8);
  const animation = Buffer.alloc(8);
  animation.writeUInt32BE(parts.length, 0);
  animation.writeUInt32BE(plays, 4);
  const colours = Buffer.from(palette.colours.flatMap(channels));
  const chunks = [SIGNATURE, chunk("IHDR", header), chunk("acTL", animation), chunk("PLTE", colours)];

  let sequence = 0;
  parts.forEach(({ box, milliseconds, data }, i) => {
    const control = Buffer.alloc(26);
    [sequence++, box.width, box.height, box.x, box.y].forEach((value, field) => control.writeUInt32BE(value, 4 * field));
    control.writeUInt16BE(Math.min(65535, Math.round(milliseconds)), 20);
    control.writeUInt16BE(1000, 22);
    // The last two bytes stay at 0: leave the frame there, and draw over it without mixing.
    chunks.push(chunk("fcTL", control));
    if (i === 0) {
      chunks.push(chunk("IDAT", data));
    } else {
      const number = Buffer.alloc(4);
      number.writeUInt32BE(sequence++);
      chunks.push(chunk("fdAT", Buffer.concat([number, data])));
    }
  });
  return Buffer.concat([...chunks, chunk("IEND", Buffer.alloc(0))]);
}

function chunk(type: string, body: Buffer): Buffer {
  const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const ends = Buffer.alloc(8);
  ends.writeUInt32BE(body.length, 0);
  ends.writeUInt32BE(crc32(named), 4);
  return Buffer.concat([ends.subarray(0, 4), named, ends.subarray(4)]);
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest rectangle with every pixel that differs, or null when none does. */
export function changedBox(before: Picture, after: Picture): Box | null {
  const { width, height } = after;
  let [left, right, top, bottom] = [width, -1, height, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = 3 * (y * width + x);
      if (before.rgb[at] === after.rgb[at] && before.rgb[at + 1] === after.rgb[at + 1] && before.rgb[at + 2] === after.rgb[at + 2]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Each colour of the frames with its number in the palette, and the palette. */
interface Palette {
  colours: number[];
  numbers: Map<number, number>;
}

/**
 * The 256 colours that cover most pixels. Any other colour takes the number of
 * the nearest one: on a page those are only the soft edges of the letters.
 */
function paletteOf(frames: readonly Picture[]): Palette {
  const pixels = new Map<number, number>();
  for (const { rgb } of frames) {
    for (let at = 0; at < rgb.length; at += 3) {
      const colour = colourAt(rgb, at);
      pixels.set(colour, (pixels.get(colour) ?? 0) + 1);
    }
  }
  const byUse = [...pixels].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([colour]) => colour);
  const colours = byUse.slice(0, 256);
  const numbers = new Map(colours.map((colour, number) => [colour, number]));
  for (const colour of byUse.slice(256)) {
    let nearest = 0;
    let least = Infinity;
    colours.forEach((candidate, number) => {
      const distance = channels(colour).reduce((sum, value, i) => sum + (value - channels(candidate)[i]!) ** 2, 0);
      if (distance < least) [nearest, least] = [number, distance];
    });
    numbers.set(colour, nearest);
  }
  return { colours, numbers };
}

const colourAt = (rgb: Uint8Array, at: number) => (rgb[at]! << 16) | (rgb[at + 1]! << 8) | rgb[at + 2]!;
const channels = (colour: number) => [colour >> 16, (colour >> 8) & 255, colour & 255];

/** The pixels of `box`, line by line. Filters do not help on flat colours and text, so there are none. */
function compress(picture: Picture, box: Box, { numbers }: Palette): Buffer {
  const raw = Buffer.alloc((box.width + 1) * box.height);
  let out = 0;
  for (let y = box.y; y < box.y + box.height; y++) {
    out++;
    for (let x = box.x; x < box.x + box.width; x++) {
      raw[out++] = numbers.get(colourAt(picture.rgb, 3 * (y * picture.width + x)))!;
    }
  }
  return deflateSync(raw, { level: 9, memLevel: 9 });
}
