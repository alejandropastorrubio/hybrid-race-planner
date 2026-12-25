// GPX parser. GPX 1.1 files from watches hold track points with a position,
// a time and sometimes a heart rate in a Garmin TrackPointExtension. GPX has
// no laps, so the activity always has an empty lap list and the splits have
// to be found from pace (H7).
//
// The parser scans the XML text instead of using DOMParser, so it runs the
// same in the browser and in Node tests with no extra dependency. It only
// reads the elements it needs and checks enough structure to reject broken
// or truncated files with a clear message.

import { ParseError, type Activity, type Point } from "../types";
import { XmlError, readXmlText } from "./xml";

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

// An optional namespace prefix such as "gpx:" or "gpxtpx:".
const PREFIX = String.raw`(?:[A-Za-z_][\w.-]*:)?`;
const TRKPT_OPEN = new RegExp(String.raw`<${PREFIX}trkpt\b`, "g");
const TRKPT = new RegExp(
  String.raw`<${PREFIX}trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/${PREFIX}trkpt\s*>)`,
  "g",
);
const TIME = new RegExp(String.raw`<${PREFIX}time\s*>([^<]*)<\/${PREFIX}time\s*>`);
const HEART_RATE = new RegExp(String.raw`<${PREFIX}hr\s*>([^<]*)<\/${PREFIX}hr\s*>`);

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(String.raw`\b${name}\s*=\s*(?:"([^"]*)"|'([^']*)')`).exec(
    attributes,
  );
  return match ? (match[1] ?? match[2]) : undefined;
}

function decode(file: ArrayBuffer): string {
  try {
    return readXmlText(file);
  } catch (error) {
    if (error instanceof XmlError) {
      throw new ParseError("This file is not a GPX file: it is not readable text.");
    }
    throw error;
  }
}

interface RawPoint {
  epochMs: number;
  latitude: number;
  longitude: number;
  heartRate?: number;
}

/** Reads a GPX file into an Activity. Throws a ParseError when it cannot. */
export function parseGpx(file: ArrayBuffer): Activity {
  // Comments could hide or fake elements, so drop them first.
  const text = decode(file).replace(/<!--[\s\S]*?-->/g, "");

  if (!new RegExp(String.raw`<${PREFIX}gpx\b`).test(text)) {
    throw new ParseError("This file is not a GPX file.");
  }
  if (!new RegExp(String.raw`<\/${PREFIX}gpx\s*>\s*$`).test(text)) {
    throw new ParseError("This GPX file is incomplete: it ends before the closing </gpx>.");
  }

  const raw: RawPoint[] = [];
  let found = 0;
  for (const match of text.matchAll(TRKPT)) {
    found++;
    const number = found;
    const attributes = match[1] ?? "";
    const body = match[2] ?? "";
    const latitude = Number(attribute(attributes, "lat"));
    const longitude = Number(attribute(attributes, "lon"));
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      attribute(attributes, "lat")?.trim() === "" ||
      attribute(attributes, "lon")?.trim() === "" ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      throw new ParseError(`Track point ${number} of this GPX file has no valid position.`);
    }
    const timeText = TIME.exec(body)?.[1]?.trim();
    if (!timeText) {
      throw new ParseError(
        `Track point ${number} of this GPX file has no time. A recorded activity is needed, not a planned route.`,
      );
    }
    const epochMs = Date.parse(timeText);
    if (Number.isNaN(epochMs)) {
      throw new ParseError(`Track point ${number} of this GPX file has a time that cannot be read.`);
    }
    const point: RawPoint = { epochMs, latitude, longitude };
    const hrText = HEART_RATE.exec(body)?.[1]?.trim();
    if (hrText) {
      const heartRate = Number(hrText);
      if (Number.isFinite(heartRate) && heartRate > 0) point.heartRate = heartRate;
    }
    raw.push(point);
  }

  const opened = text.match(TRKPT_OPEN)?.length ?? 0;
  if (opened !== found) {
    throw new ParseError("This GPX file is damaged: a track point is not closed properly.");
  }
  if (raw.length === 0) {
    throw new ParseError("This GPX file has no track points.");
  }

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
