// Reads a Garmin Training Center (TCX) file into an Activity.
// Format reference: the TrainingCenterDatabase v2 schema,
// https://www8.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd
//
// Choices:
// - Only the first <Activity> is read. A race is recorded as one activity.
// - Time zero is the earliest lap start or sample, so no time is negative.
// - A lap ends where the next one starts. The last lap ends at its start plus
//   TotalTimeSeconds, or at its last sample if that is later. TotalTimeSeconds
//   leaves out pauses, so using it for every lap would leave gaps between laps.
// - A sample field that is not a number is left out; the sample is kept.

import { ParseError, type Activity, type Lap, type Point } from "../types";
import {
  XmlError,
  childNamed,
  childrenNamed,
  hasOpeningTag,
  hasOpeningTagInBytes,
  localName,
  parseXml,
  readXmlText,
  textAt,
  type XmlElement,
} from "./xml";

/** For the text of an error. */
const TCX = { format: "TCX" } as const;

function readNumber(text: string | undefined): number | undefined {
  if (text === undefined || text === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function readTime(text: string | undefined, where: string): number {
  // Date.parse accepts many shapes; TCX uses ISO 8601, so require that.
  if (text === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(text)) {
    throw new ParseError("bad-time", `This TCX file has ${where} with a time that cannot be read: "${text ?? ""}".`, TCX);
  }
  // A time without a zone is read as UTC, not as the local time of the browser.
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`;
  const milliseconds = Date.parse(zoned);
  if (Number.isNaN(milliseconds)) {
    throw new ParseError("bad-time", `This TCX file has ${where} with a time that cannot be read: "${text}".`, TCX);
  }
  return milliseconds / 1000;
}

interface RawLap {
  start: number;
  totalSeconds: number | undefined;
  points: Point[];
}

function readTrackpoint(trackpoint: XmlElement): Point {
  const point: Point = { time: readTime(textAt(trackpoint, "Time"), "a sample") };
  const distance = readNumber(textAt(trackpoint, "DistanceMeters"));
  if (distance !== undefined && distance >= 0) point.distance = distance;
  const heartRate = readNumber(textAt(trackpoint, "HeartRateBpm", "Value"));
  if (heartRate !== undefined && heartRate > 0) point.heartRate = heartRate;
  const latitude = readNumber(textAt(trackpoint, "Position", "LatitudeDegrees"));
  const longitude = readNumber(textAt(trackpoint, "Position", "LongitudeDegrees"));
  if (
    latitude !== undefined &&
    longitude !== undefined &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  ) {
    point.latitude = latitude;
    point.longitude = longitude;
  }
  return point;
}

function readLap(lap: XmlElement): RawLap {
  const points: Point[] = [];
  for (const track of childrenNamed(lap, "Track")) {
    for (const trackpoint of childrenNamed(track, "Trackpoint")) {
      points.push(readTrackpoint(trackpoint));
    }
  }
  return {
    start: readTime(lap.attributes.StartTime, "a lap"),
    totalSeconds: readNumber(textAt(lap, "TotalTimeSeconds")),
    points,
  };
}

/** Parses a TCX file. Throws a ParseError when it cannot. */
export function parseTcx(file: ArrayBuffer): Activity {
  let text: string;
  try {
    text = readXmlText(file);
  } catch (error) {
    if (error instanceof XmlError) {
      const code = hasOpeningTagInBytes(file, "TrainingCenterDatabase") ? "damaged" : "wrong-format";
      throw new ParseError(code, "This file is not a TCX file: it is not text.", TCX);
    }
    throw error;
  }
  if (text.trim() === "") throw new ParseError("empty", "This file is empty.", TCX);

  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (error) {
    if (error instanceof XmlError) {
      if (!hasOpeningTag(text, "TrainingCenterDatabase")) {
        throw new ParseError("wrong-format", "This file is not a TCX file.", TCX);
      }
      const code = error.truncated ? "incomplete" : "damaged";
      throw new ParseError(code, `This TCX file is damaged and cannot be read. ${error.message}`, TCX);
    }
    throw error;
  }
  if (localName(root) !== "TrainingCenterDatabase") {
    throw new ParseError("wrong-format", "This file is not a TCX file.", TCX);
  }

  const activities = childNamed(root, "Activities");
  const activity = activities && childNamed(activities, "Activity");
  if (!activity) throw new ParseError("no-samples", "This TCX file has no activity in it.", TCX);

  const rawLaps = childrenNamed(activity, "Lap").map(readLap);
  const rawPoints = rawLaps.flatMap((lap) => lap.points);
  if (rawPoints.length === 0) throw new ParseError("no-samples", "This TCX file has no recorded samples.", TCX);

  // A loop, not Math.min(...array): long files can exceed the argument limit.
  let origin = Infinity;
  for (const lap of rawLaps) origin = Math.min(origin, lap.start);
  for (const point of rawPoints) origin = Math.min(origin, point.time);

  const points = rawPoints
    .map((point) => ({ ...point, time: point.time - origin }))
    .sort((a, b) => a.time - b.time);

  const sortedLaps = [...rawLaps].sort((a, b) => a.start - b.start);
  const laps: Lap[] = sortedLaps.map((lap, i) => {
    const start = lap.start - origin;
    const next = sortedLaps[i + 1];
    if (next) return { start, end: next.start - origin };
    const lastSample = lap.points.reduce((latest, point) => Math.max(latest, point.time - origin), start);
    return { start, end: Math.max(start + (lap.totalSeconds ?? 0), lastSample) };
  });

  return { points, laps };
}
