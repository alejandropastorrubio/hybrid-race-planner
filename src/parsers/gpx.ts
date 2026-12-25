// GPX parser. GPX 1.1 files from watches hold track points with a position,
// a time and sometimes a heart rate in a Garmin TrackPointExtension. GPX has
// no laps, so the activity always has an empty lap list and the splits have
// to be found from pace (H7).

import { ParseError, type Activity, type Point } from "../types";
import {
  XmlError,
  descendantsNamed,
  hasOpeningTag,
  hasOpeningTagInBytes,
  localName,
  parseXml,
  readXmlText,
  textAt,
  type XmlElement,
} from "./xml";

/** For the text of an error. */
const GPX = { format: "GPX" } as const;

/** Mean radius of the Earth in metres (IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance in metres between two positions given in degrees. */
export function haversineMetres(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The root <gpx> element. Throws a ParseError when there is none. */
function readRoot(file: ArrayBuffer): XmlElement {
  let text: string;
  try {
    text = readXmlText(file);
  } catch (error) {
    if (error instanceof XmlError) {
      const code = hasOpeningTagInBytes(file, "gpx") ? "damaged" : "wrong-format";
      throw new ParseError(code, "This file is not a GPX file: it is not readable text.", GPX);
    }
    throw error;
  }
  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    if (!hasOpeningTag(text, "gpx")) {
      throw new ParseError(text.trim() === "" ? "empty" : "wrong-format", "This file is not a GPX file.", GPX);
    }
    if (error.truncated) {
      throw new ParseError("incomplete", "This GPX file is incomplete: it ends before the closing </gpx>.", GPX);
    }
    throw new ParseError("damaged", `This GPX file is damaged and cannot be read. ${error.message}`, GPX);
  }
  if (localName(root) !== "gpx") throw new ParseError("wrong-format", "This file is not a GPX file.", GPX);
  return root;
}

/** A coordinate in degrees, or undefined when it is missing, not a number or out of range. */
function readDegrees(text: string | undefined, limit: number): number | undefined {
  if (text === undefined || text.trim() === "") return undefined;
  const value = Number(text);
  return Math.abs(value) <= limit ? value : undefined;
}

interface RawPoint {
  epochMs: number;
  latitude: number;
  longitude: number;
  heartRate?: number;
}

function readTrackPoint(element: XmlElement, number: number): RawPoint {
  const latitude = readDegrees(element.attributes.lat, 90);
  const longitude = readDegrees(element.attributes.lon, 180);
  if (latitude === undefined || longitude === undefined) {
    throw new ParseError("no-position", `Track point ${number} of this GPX file has no valid position.`, {
      ...GPX,
      n: number,
    });
  }
  const time = textAt(element, "time");
  if (!time) {
    throw new ParseError(
      "no-time",
      `Track point ${number} of this GPX file has no time. A recorded activity is needed, not a planned route.`,
      GPX,
    );
  }
  const epochMs = Date.parse(time);
  if (Number.isNaN(epochMs)) {
    throw new ParseError("bad-time", `Track point ${number} of this GPX file has a time that cannot be read.`, GPX);
  }
  const point: RawPoint = { epochMs, latitude, longitude };
  // The heart rate sits in an extension, at a depth that depends on the watch.
  const heartRate = Number(descendantsNamed(element, "hr")[0]?.text);
  if (Number.isFinite(heartRate) && heartRate > 0) point.heartRate = heartRate;
  return point;
}

/** Reads a GPX file into an Activity. Throws a ParseError when it cannot. */
export function parseGpx(file: ArrayBuffer): Activity {
  const raw = descendantsNamed(readRoot(file), "trkpt").map((element, i) => readTrackPoint(element, i + 1));
  if (raw.length === 0) throw new ParseError("no-samples", "This GPX file has no track points.", GPX);

  // Watches write points in order, but a stable sort costs little and keeps
  // the promise that points are sorted by time.
  raw.sort((a, b) => a.epochMs - b.epochMs);
  const startMs = raw[0]!.epochMs;

  // Distance is summed over consecutive points across all track segments:
  // a segment break usually means the signal was lost while the athlete kept moving.
  const points: Point[] = [];
  let distance = 0;
  raw.forEach((p, i) => {
    if (i > 0) {
      const prev = raw[i - 1]!;
      distance += haversineMetres(prev.latitude, prev.longitude, p.latitude, p.longitude);
    }
    const point: Point = {
      time: (p.epochMs - startMs) / 1000,
      distance,
      latitude: p.latitude,
      longitude: p.longitude,
    };
    if (p.heartRate !== undefined) point.heartRate = p.heartRate;
    points.push(point);
  });

  return { points, laps: [] };
}
