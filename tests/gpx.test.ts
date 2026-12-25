import { describe, expect, it } from "vitest";
import { haversineMetres, parseGpx } from "../src/parsers/gpx";
import { ParseError } from "../src/types";

const encode = (text: string): ArrayBuffer => {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

// A short handwritten activity: three points 0.001 degrees of latitude apart
// along a meridian, ten seconds apart, with a Garmin heart-rate extension on two.
const SMALL_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="handwritten test"
     xmlns="http://www.topografix.com/GPX/1/1"
     xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata><time>2026-03-01T09:00:00Z</time></metadata>
  <trk>
    <name>Test race</name>
    <trkseg>
      <trkpt lat="51.5000" lon="-0.1200">
        <ele>20.0</ele>
        <time>2026-03-01T09:00:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>120</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <!-- <trkpt lat="0" lon="0"><time>2026-03-01T08:00:00Z</time></trkpt> -->
      <trkpt lat='51.5010' lon='-0.1200'>
        <time>2026-03-01T09:00:10Z</time>
      </trkpt>
    </trkseg>
    <trkseg>
      <trkpt lon="-0.1200" lat="51.5020">
        <time>2026-03-01T09:00:20.500Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>151</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
    </trkseg>
  </trk>
</gpx>
`;

// 0.001 degrees of latitude on a sphere of radius 6,371,008.8 m.
const STEP_M = (0.001 * Math.PI * 6_371_008.8) / 180;

describe("haversineMetres", () => {
  it("is zero for the same point", () => {
    expect(haversineMetres(51.5, -0.12, 51.5, -0.12)).toBe(0);
  });

  it("matches the arc length along a meridian", () => {
    expect(haversineMetres(51.5, -0.12, 51.501, -0.12)).toBeCloseTo(STEP_M, 6);
  });

  it("gives a quarter of the circumference from the equator to the pole", () => {
    expect(haversineMetres(0, 0, 90, 0)).toBeCloseTo((Math.PI * 6_371_008.8) / 2, 3);
  });
});

describe("parseGpx", () => {
  it("reads times from the first point, positions and heart rate", () => {
    const activity = parseGpx(encode(SMALL_GPX));
    expect(activity.laps).toEqual([]);
    expect(activity.points.map((p) => p.time)).toEqual([0, 10, 20.5]);
    expect(activity.points[0]).toMatchObject({ latitude: 51.5, longitude: -0.12, heartRate: 120 });
    expect(activity.points[1]?.heartRate).toBeUndefined();
    expect(activity.points[2]?.heartRate).toBe(151);
  });

  it("computes cumulative distance from coordinates across track segments", () => {
    const distances = parseGpx(encode(SMALL_GPX)).points.map((p) => p.distance ?? NaN);
    expect(distances[0]).toBe(0);
    expect(distances[1]).toBeCloseTo(STEP_M, 3);
    expect(distances[2]).toBeCloseTo(2 * STEP_M, 3);
    // About 111 m per thousandth of a degree, as a sanity check on units.
    expect(distances[2]).toBeGreaterThan(222);
    expect(distances[2]).toBeLessThan(223);
  });

  it("ignores points inside XML comments", () => {
    expect(parseGpx(encode(SMALL_GPX)).points).toHaveLength(3);
  });

  it("ignores points inside CDATA text", () => {
    const text = SMALL_GPX.replace("Test race", '<![CDATA[<trkpt lat="0" lon="0"></trkpt>]]>');
    expect(parseGpx(encode(text))).toEqual(parseGpx(encode(SMALL_GPX)));
  });

  it.each(["Run & lift", "Run&nbsp;1", "Run &amp lift", "100% &"])("reads a file with the unescaped name %j", (name) => {
    expect(parseGpx(encode(SMALL_GPX.replace("Test race", name)))).toEqual(parseGpx(encode(SMALL_GPX)));
  });

  it("sorts points that are out of order", () => {
    const text = SMALL_GPX.replace("09:00:10Z", "08:59:50Z");
    const points = parseGpx(encode(text)).points;
    expect(points.map((p) => p.time)).toEqual([0, 10, 30.5]);
    expect(points[0]?.latitude).toBe(51.501);
  });

  it("accepts a namespace prefix on GPX elements and a byte order mark", () => {
    const text =
      "\uFEFF" +
      `<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:trk><g:trkseg>
        <g:trkpt lat="1" lon="2"><g:time>2026-03-01T09:00:00Z</g:time></g:trkpt>
      </g:trkseg></g:trk></g:gpx>`;
    expect(parseGpx(encode(text)).points).toEqual([
      { time: 0, distance: 0, latitude: 1, longitude: 2 },
    ]);
  });

  it.each(["ISO-8859-1", "windows-1252"])("reads a file declared %s", (encoding) => {
    const text = SMALL_GPX.replace("UTF-8", encoding).replace("Test race", "Cursa de Sant Andreu, 1a edici\u00F3");
    // For the letters used here, the code point is the byte in both encodings.
    const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
    expect(parseGpx(bytes.buffer)).toEqual(parseGpx(encode(SMALL_GPX)));
  });

  it("reads a file that declares UTF-16 but is saved as UTF-8", () => {
    expect(parseGpx(encode(SMALL_GPX.replace("UTF-8", "utf-16")))).toEqual(parseGpx(encode(SMALL_GPX)));
  });

  it.each([
    ["one NUL byte", "\0"],
    ["a block of NUL bytes", "\0".repeat(512)],
    ["NUL bytes and a line break", "\0\0\r\n"],
  ])("ignores %s after the closing tag", (_name, padding) => {
    expect(parseGpx(encode(SMALL_GPX + padding))).toEqual(parseGpx(encode(SMALL_GPX)));
  });

  it("still calls a truncated file incomplete when its end is filled with NUL bytes", () => {
    const text = SMALL_GPX.slice(0, SMALL_GPX.indexOf("</trkseg>")) + "\0".repeat(512);
    expect(() => parseGpx(encode(text))).toThrow(/incomplete/);
  });

  it("calls a file incomplete wherever it is cut", () => {
    const whole = SMALL_GPX.trimEnd();
    for (let cut = whole.indexOf("creator"); cut < whole.length; cut++) {
      expect(() => parseGpx(encode(whole.slice(0, cut))), `cut at ${cut}`).toThrow(/incomplete/);
    }
  });

  it("rejects text that is neither UTF-8 nor in the encoding it declares", () => {
    const latin1 = (encoding: string) =>
      Uint8Array.from(
        SMALL_GPX.replace("UTF-8", encoding).replace("Test race", "edici\u00F3"),
        (character) => character.charCodeAt(0),
      ).buffer;
    expect(() => parseGpx(latin1("UTF-8"))).toThrow(/not readable text/);
    expect(() => parseGpx(latin1("no-such-encoding"))).toThrow(/not readable text/);
  });

  const broken: Array<[string, string, RegExp]> = [
    ["an empty file", "", /not a GPX file/],
    ["a TCX file", "<TrainingCenterDatabase></TrainingCenterDatabase>", /not a GPX file/],
    ["a truncated file", SMALL_GPX.slice(0, SMALL_GPX.indexOf("</trkseg>")), /incomplete/],
    ["a file with no track points", `<gpx version="1.1"><trk><trkseg></trkseg></trk></gpx>`, /no track points/],
    [
      "a route with no times",
      `<gpx><trk><trkseg><trkpt lat="1" lon="2"></trkpt></trkseg></trk></gpx>`,
      /point 1 .*no time/,
    ],
    [
      "a point without longitude",
      `<gpx><trk><trkseg><trkpt lat="1"><time>2026-03-01T09:00:00Z</time></trkpt></trkseg></trk></gpx>`,
      /point 1 .*no valid position/,
    ],
    [
      "a point with an empty latitude",
      `<gpx><trk><trkseg><trkpt lat="" lon="2"><time>2026-03-01T09:00:00Z</time></trkpt></trkseg></trk></gpx>`,
      /no valid position/,
    ],
    [
      "a latitude out of range",
      `<gpx><trk><trkseg><trkpt lat="91" lon="2"><time>2026-03-01T09:00:00Z</time></trkpt></trkseg></trk></gpx>`,
      /no valid position/,
    ],
    [
      "an unreadable time",
      `<gpx><trk><trkseg><trkpt lat="1" lon="2"><time>yesterday</time></trkpt></trkseg></trk></gpx>`,
      /time that cannot be read/,
    ],
    [
      "an unclosed track point",
      `<gpx><trk><trkseg><trkpt lat="1" lon="2"><time>2026-03-01T09:00:00Z</time>
        <trkpt lat="1" lon="2"><time>2026-03-01T09:00:01Z</time></trkpt></trkseg></trk></gpx>`,
      /damaged/,
    ],
  ];

  it.each(broken)("rejects %s with a clear ParseError", (_name, text, message) => {
    expect(() => parseGpx(encode(text))).toThrow(ParseError);
    expect(() => parseGpx(encode(text))).toThrow(message);
  });

  it("rejects bytes that are not UTF-8 text", () => {
    const bytes = new Uint8Array([0x0e, 0x10, 0xff, 0xfe, 0x00, 0x80]);
    expect(() => parseGpx(bytes.buffer)).toThrow(/not readable text/);
  });
});
