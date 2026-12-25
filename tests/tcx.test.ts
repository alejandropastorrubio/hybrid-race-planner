import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTcx } from "../src/parsers/tcx";
import { ParseError, type Parser } from "../src/types";

// Handwritten files. The namespaces and extension prefix match what Garmin exports.
const HEADER = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"
  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">`;

function trackpoint(time: string, extra = ""): string {
  return `<Trackpoint><Time>${time}</Time>${extra}</Trackpoint>`;
}

const TWO_LAPS = `${HEADER}
<Activities>
  <Activity Sport="Other">
    <Id>2026-03-01T09:00:00.000Z</Id>
    <Lap StartTime="2026-03-01T09:00:00.000Z">
      <TotalTimeSeconds>240.0</TotalTimeSeconds>
      <DistanceMeters>1000.0</DistanceMeters>
      <Track>
        ${trackpoint(
          "2026-03-01T09:00:00.000Z",
          `<Position><LatitudeDegrees>51.5246</LatitudeDegrees><LongitudeDegrees>-0.1340</LongitudeDegrees></Position>
           <DistanceMeters>0.0</DistanceMeters><HeartRateBpm><Value>120</Value></HeartRateBpm>
           <Extensions><ns3:TPX><ns3:Speed>4.1</ns3:Speed></ns3:TPX></Extensions>`,
        )}
        ${trackpoint(
          "2026-03-01T09:04:00.000Z",
          "<DistanceMeters>1000.0</DistanceMeters><HeartRateBpm><Value>165</Value></HeartRateBpm>",
        )}
      </Track>
    </Lap>
    <Lap StartTime="2026-03-01T09:04:00.000Z">
      <TotalTimeSeconds>300.5</TotalTimeSeconds>
      <Track>
        ${trackpoint("2026-03-01T09:06:30.000Z", "<HeartRateBpm><Value>172</Value></HeartRateBpm>")}
        ${trackpoint("2026-03-01T09:09:00.500Z", "<DistanceMeters>1001.0</DistanceMeters>")}
      </Track>
    </Lap>
  </Activity>
</Activities>
</TrainingCenterDatabase>`;

function bytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
}

function activityWith(laps: string): string {
  return `${HEADER}<Activities><Activity Sport="Running"><Id>x</Id>${laps}</Activity></Activities></TrainingCenterDatabase>`;
}

describe("parseTcx", () => {
  it("has the shared parser shape", () => {
    const parser: Parser = parseTcx;
    expect(typeof parser).toBe("function");
  });

  it("reads laps, heart rate, distance and position", () => {
    const activity = parseTcx(bytes(TWO_LAPS));
    expect(activity.laps).toEqual([
      { start: 0, end: 240 },
      { start: 240, end: 540.5 },
    ]);
    expect(activity.points).toEqual([
      { time: 0, distance: 0, heartRate: 120, latitude: 51.5246, longitude: -0.134 },
      { time: 240, distance: 1000, heartRate: 165 },
      { time: 390, heartRate: 172 },
      { time: 540.5, distance: 1001 },
    ]);
  });

  it("accepts a byte order mark and time zone offsets", () => {
    const text =
      "\uFEFF" +
      activityWith(`<Lap StartTime="2026-03-01T10:00:00+01:00"><TotalTimeSeconds>60</TotalTimeSeconds><Track>
        ${trackpoint("2026-03-01T09:00:00Z")}${trackpoint("2026-03-01T10:00:30+01:00")}
      </Track></Lap>`);
    const activity = parseTcx(bytes(text));
    expect(activity.points.map((p) => p.time)).toEqual([0, 30]);
    expect(activity.laps).toEqual([{ start: 0, end: 60 }]);
  });

  it("reads times without a zone as UTC", () => {
    const text = activityWith(`<Lap StartTime="2026-03-01T09:00:00Z"><Track>
      ${trackpoint("2026-03-01T09:00:00")}${trackpoint("2026-03-01T09:00:10.5")}
    </Track></Lap>`);
    const activity = parseTcx(bytes(text));
    expect(activity.points.map((p) => p.time)).toEqual([0, 10.5]);
    expect(activity.laps).toEqual([{ start: 0, end: 10.5 }]);
  });

  it("ends the last lap at its last sample when the watch was paused", () => {
    const text = activityWith(`<Lap StartTime="2026-03-01T09:00:00Z"><TotalTimeSeconds>50</TotalTimeSeconds><Track>
      ${trackpoint("2026-03-01T09:00:00Z")}${trackpoint("2026-03-01T09:01:20Z")}
    </Track></Lap>`);
    expect(parseTcx(bytes(text)).laps).toEqual([{ start: 0, end: 80 }]);
  });

  it("sorts samples and laps by time and starts at the earliest one", () => {
    const text = activityWith(`
      <Lap StartTime="2026-03-01T09:01:00Z"><TotalTimeSeconds>60</TotalTimeSeconds><Track>
        ${trackpoint("2026-03-01T09:01:30Z")}${trackpoint("2026-03-01T09:01:10Z")}
      </Track></Lap>
      <Lap StartTime="2026-03-01T09:00:00Z"><TotalTimeSeconds>60</TotalTimeSeconds><Track>
        ${trackpoint("2026-03-01T09:00:05Z")}
      </Track></Lap>`);
    const activity = parseTcx(bytes(text));
    expect(activity.points.map((p) => p.time)).toEqual([5, 70, 90]);
    expect(activity.laps).toEqual([
      { start: 0, end: 60 },
      { start: 60, end: 120 },
    ]);
  });

  it("keeps a sample but drops fields that are not numbers or out of range", () => {
    const text = activityWith(`<Lap StartTime="2026-03-01T09:00:00Z"><Track>
      ${trackpoint(
        "2026-03-01T09:00:00Z",
        `<DistanceMeters>abc</DistanceMeters><HeartRateBpm><Value>0</Value></HeartRateBpm>
         <Position><LatitudeDegrees>95</LatitudeDegrees><LongitudeDegrees>0</LongitudeDegrees></Position>`,
      )}
    </Track></Lap>`);
    expect(parseTcx(bytes(text)).points).toEqual([{ time: 0 }]);
  });

  it("reads a Latin-1 file and ignores NUL bytes after the closing tag", () => {
    const text = TWO_LAPS.replace("UTF-8", "ISO-8859-1").replace("</Activities>", "</Activities><!-- edici\u00F3 -->");
    const latin1 = Uint8Array.from(text + "\0\0", (character) => character.charCodeAt(0));
    expect(parseTcx(latin1.buffer)).toEqual(parseTcx(bytes(TWO_LAPS)));
  });

  it("reads a file with one lap and one sample", () => {
    const text = activityWith(`<Lap StartTime="2026-03-01T09:00:00Z"><Track>${trackpoint("2026-03-01T09:00:00Z")}</Track></Lap>`);
    const activity = parseTcx(bytes(text));
    expect(activity.laps).toEqual([{ start: 0, end: 0 }]);
    expect(activity.points).toHaveLength(1);
  });

  it.each([
    ["an empty file", "", "This file is empty."],
    ["bytes that are not text", new Uint8Array([0xff, 0xfe, 0x00, 0xd8]), "it is not text"],
    ["a truncated file", TWO_LAPS.slice(0, 600), "damaged"],
    ["a GPX file", '<?xml version="1.0"?><gpx version="1.1"><trk/></gpx>', "This file is not a TCX file."],
    ["a TCX file without an activity", `${HEADER}<Activities/></TrainingCenterDatabase>`, "no activity"],
    ["an activity without samples", activityWith('<Lap StartTime="2026-03-01T09:00:00Z"/>'), "no recorded samples"],
    [
      "a sample with a bad time",
      activityWith(`<Lap StartTime="2026-03-01T09:00:00Z"><Track>${trackpoint("yesterday")}</Track></Lap>`),
      'a sample with a time that cannot be read: "yesterday"',
    ],
    [
      "a lap without a start time",
      activityWith(`<Lap><Track>${trackpoint("2026-03-01T09:00:00Z")}</Track></Lap>`),
      "a lap with a time that cannot be read",
    ],
  ])("gives a clear error for %s", (_name, content, message) => {
    const file = typeof content === "string" ? bytes(content) : content.buffer;
    expect(() => parseTcx(file)).toThrow(ParseError);
    expect(() => parseTcx(file)).toThrow(message);
  });
});

describe("parseTcx on the synthetic race files", () => {
  const dir = new URL("./fixtures/synthetic/", import.meta.url);
  const read = (name: string): ArrayBuffer => {
    const data = readFileSync(new URL(name, dir));
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  };

  it.each(["race-fast", "race-steady", "simulation"])("reads %s exactly as it was written", (scenario) => {
    const truth = JSON.parse(readFileSync(new URL(`${scenario}.truth.json`, dir), "utf8")) as {
      totalSeconds: number;
      lapsInTcx: Array<{ start: number; end: number }>;
    };
    for (const variant of ["laps", "nolaps"]) {
      const activity = parseTcx(read(`${scenario}.${variant}.tcx`));
      expect(activity.laps).toEqual(variant === "laps" ? truth.lapsInTcx : [{ start: 0, end: truth.totalSeconds }]);
      expect(activity.points.at(-1)?.time).toBe(truth.totalSeconds);
      expect(activity.points.every((p) => p.heartRate !== undefined && p.distance !== undefined)).toBe(true);
    }
  });
});
