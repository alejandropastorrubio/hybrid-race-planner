import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { changedBox, decodePng, encodeApng, type Frame } from "../scripts/apng";

const SIZE = { width: 4, height: 3 };

/** A picture of 4 x 3 in one colour, with some pixels painted over. */
function picture(colour: number[], painted: Array<[x: number, y: number, colour: number[]]> = []): Uint8Array {
  const rgb = new Uint8Array(SIZE.width * SIZE.height * 3);
  for (let at = 0; at < rgb.length; at += 3) rgb.set(colour, at);
  for (const [x, y, other] of painted) rgb.set(other, 3 * (y * SIZE.width + x));
  return rgb;
}
const frame = (rgb: Uint8Array, milliseconds = 100): Frame => ({ ...SIZE, rgb, milliseconds });

interface Chunk {
  type: string;
  body: Buffer;
}
function chunksOf(file: Buffer): Chunk[] {
  const chunks: Chunk[] = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    chunks.push({ type: file.toString("latin1", at + 4, at + 8), body: file.subarray(at + 8, at + 8 + length) });
    at += length + 12;
  }
  return chunks;
}

const WHITE = [255, 255, 255];
const RED = [200, 0, 0];

describe("changedBox", () => {
  it("is the smallest rectangle around the pixels that differ", () => {
    const before = { ...SIZE, rgb: picture(WHITE) };
    const after = { ...SIZE, rgb: picture(WHITE, [[1, 0, RED], [3, 2, RED]]) };
    expect(changedBox(before, after)).toEqual({ x: 1, y: 0, width: 3, height: 3 });
    expect(changedBox(before, { ...SIZE, rgb: picture(WHITE, [[2, 1, [255, 255, 254]]]) })).toEqual({ x: 2, y: 1, width: 1, height: 1 });
  });

  it("is null when nothing changed", () => {
    expect(changedBox({ ...SIZE, rgb: picture(RED) }, { ...SIZE, rgb: picture(RED) })).toBeNull();
  });
});

describe("encodeApng", () => {
  const file = encodeApng(
    [frame(picture(WHITE), 500), frame(picture(WHITE), 250), frame(picture(WHITE, [[2, 1, RED]]), 70), frame(picture(RED), 1000)],
    3,
  );
  const chunks = chunksOf(file);
  const controls = chunks.filter(({ type }) => type === "fcTL").map(({ body }) => body);

  it("has the chunks of the format in order, numbered one after another", () => {
    expect(chunks.map(({ type }) => type)).toEqual(["IHDR", "acTL", "PLTE", "fcTL", "IDAT", "fcTL", "fdAT", "fcTL", "fdAT", "IEND"]);
    const numbered = chunks.filter(({ type }) => type === "fcTL" || type === "fdAT");
    expect(numbered.map(({ body }) => body.readUInt32BE(0))).toEqual([0, 1, 2, 3, 4]);
  });

  it("says how many frames there are and how often it plays", () => {
    const animation = chunks.find(({ type }) => type === "acTL")!.body;
    expect([animation.readUInt32BE(0), animation.readUInt32BE(4)]).toEqual([3, 3]);
  });

  it("adds the time of a frame that repeats to the one before", () => {
    expect(controls.map((body) => body.readUInt16BE(20) / body.readUInt16BE(22))).toEqual([0.75, 0.07, 1]);
  });

  it("stores only the part that changed", () => {
    const boxes = controls.map((body) => [1, 2, 3, 4].map((field) => body.readUInt32BE(4 * field)));
    expect(boxes).toEqual([[4, 3, 0, 0], [1, 1, 2, 1], [4, 3, 0, 0]]);
  });

  it("refuses frames of different sizes, and none at all", () => {
    expect(() => encodeApng([], 1)).toThrow();
    expect(() => encodeApng([frame(picture(WHITE)), { width: 1, height: 1, rgb: new Uint8Array(3), milliseconds: 1 }], 1)).toThrow();
  });

  it("keeps the most used colours exact when there are more than 256", () => {
    const [width, height] = [40, 40];
    const rgb = new Uint8Array(width * height * 3).fill(250);
    for (let i = 0; i < 400; i++) rgb.set([i % 200, 10 + Math.floor(i / 200), 0], 3 * i);
    const palette = chunksOf(encodeApng([{ width, height, rgb, milliseconds: 1 }], 1)).find(({ type }) => type === "PLTE")!.body;
    expect(palette.length).toBe(3 * 256);
    expect([...palette.subarray(0, 3)]).toEqual([250, 250, 250]);
  });
});

describe("decodePng", () => {
  /** A PNG of one line per filter, written here by hand so that nothing depends on a browser. */
  function png(colourType: number, width: number, lines: number[][]): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(lines.length, 4);
    header.set([8, colourType, 0, 0, 0], 8);
    const chunk = (type: string, body: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(body.length);
      return Buffer.concat([length, Buffer.from(type, "latin1"), body, Buffer.alloc(4)]);
    };
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(lines.flat()))), chunk("IEND", Buffer.alloc(0))]);
  }

  it("undoes each of the five filters", () => {
    const file = png(2, 2, [
      [0, 10, 20, 30, 40, 50, 60],
      [1, 10, 20, 30, 30, 30, 30],
      [2, 0, 0, 0, 0, 0, 0],
      [3, 5, 10, 15, 15, 15, 15],
      [4, 0, 0, 0, 0, 0, 0],
    ]);
    const line = [10, 20, 30, 40, 50, 60];
    expect([...decodePng(file).rgb]).toEqual([...line, ...line, ...line, ...line, ...line]);
  });

  it("drops the transparency", () => {
    expect([...decodePng(png(6, 2, [[0, 1, 2, 3, 255, 4, 5, 6, 255]])).rgb]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("refuses what it cannot read", () => {
    expect(() => decodePng(Buffer.from("GIF89a"))).toThrow("not a PNG");
    expect(() => decodePng(png(0, 1, [[0, 1]]))).toThrow("not supported");
    expect(() => decodePng(png(2, 2, [[0, 1, 2, 3]]))).toThrow("damaged");
    expect(() => decodePng(png(2, 1, [[9, 1, 2, 3]]))).toThrow("damaged");
  });
});
