import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEED,
  FIXTURES_DIR,
  RUN_METRES,
  SCENARIOS,
  STATIONS,
  generateAll,
  scenarioSeed,
  simulate,
} from "../scripts/make-race-files";
import { raceOrder } from "../src/types";

const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);

describe("generateAll", () => {
  it("writes identical files for the same seed", () => {
    expect(generateAll(7)).toEqual(generateAll(7));
  });

  it("writes different files for a different seed", () => {
    const a = generateAll(7);
    const b = generateAll(8);
    expect(a.get("race-fast.laps.tcx")).not.toBe(b.get("race-fast.laps.tcx"));
  });

  it("writes a TCX with laps, a TCX without laps, a GPX and the true splits for each scenario", () => {
    const names = [...generateAll().keys()].sort();
    const expected = SCENARIOS.flatMap((s) => [
      `${s.id}.gpx`,
      `${s.id}.laps.tcx`,
      `${s.id}.nolaps.tcx`,
      `${s.id}.truth.json`,
    ]).sort();
    expect(names).toEqual(expected);
  });

  it("matches the committed fixtures, so they never drift from the script", () => {
    const files = generateAll(DEFAULT_SEED);
    const committed = readdirSync(FIXTURES_DIR);
    expect(committed.sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of files) {
      expect(readFileSync(join(FIXTURES_DIR, name), "utf8"), `${name} is stale: run npm run fixtures`).toBe(content);
    }
  });
});

describe.each(SCENARIOS.map((scenario, position) => ({ scenario, position })))("$scenario.id", ({ scenario, position }) => {
  const sim = simulate(scenario, scenarioSeed(DEFAULT_SEED, position));
  const files = generateAll(DEFAULT_SEED);
  const withLaps = files.get(`${scenario.id}.laps.tcx`)!;
  const withoutLaps = files.get(`${scenario.id}.nolaps.tcx`)!;
  const gpx = files.get(`${scenario.id}.gpx`)!;

  it("has 8 runs and 8 stations in race order, back to back", () => {
    expect(sim.segments.map(({ kind, index }) => ({ kind, index }))).toEqual(raceOrder());
    sim.segments.forEach((segment, i) => {
      expect(segment.end).toBeGreaterThan(segment.start);
      if (i > 0) expect(segment.start).toBe(sim.segments[i - 1]!.end);
    });
    expect(sim.segments[0]!.start).toBe(sim.raceStart);
    expect(sim.segments.at(-1)!.end).toBe(sim.raceEnd);
  });

  it("runs 1000 m each and moves the assumed distance at each station", () => {
    for (const segment of sim.segments) {
      const expected = segment.kind === "run" ? RUN_METRES : STATIONS[segment.index - 1]!.movementMetres;
      expect(segment.metres).toBeCloseTo(expected, 1);
    }
  });

  it("finishes the race in a plausible time", () => {
    const minutes = (sim.raceEnd - sim.raceStart) / 60;
    expect(minutes).toBeGreaterThan(55);
    expect(minutes).toBeLessThan(120);
  });

  it("records laps that cover the activity, late by at most the press delay", () => {
    expect(sim.laps[0]!.start).toBe(0);
    expect(sim.laps.at(-1)!.end).toBe(sim.totalSeconds);
    sim.laps.forEach((lap, i) => {
      if (i > 0) expect(lap.start).toBe(sim.laps[i - 1]!.end);
    });
    const boundaries = sim.segments.map((s) => s.end).filter((t) => t < sim.totalSeconds);
    if (sim.raceStart > 0) boundaries.unshift(sim.raceStart);
    const presses = sim.laps.slice(1).map((lap) => lap.start);
    expect(presses).toHaveLength(boundaries.length - scenario.missedPressAfter.length);
    for (const press of presses) {
      const nearest = Math.min(...boundaries.map((b) => press - b).filter((d) => d >= 0));
      expect(nearest).toBeLessThanOrEqual(scenario.maxPressDelay);
    }
  });

  it("writes the laps to one TCX and a single lap to the other", () => {
    const lapStarts = all(withLaps, /<Lap StartTime="([^"]+)"/g);
    expect(lapStarts).toHaveLength(sim.laps.length);
    expect(Date.parse(lapStarts[1]!) - Date.parse(scenario.startTime)).toBe(sim.laps[1]!.start * 1000);
    expect(all(withoutLaps, /<Lap StartTime="([^"]+)"/g)).toHaveLength(1);
  });

  it("writes every sample once, with time, position, distance and heart rate", () => {
    for (const text of [withLaps, withoutLaps]) {
      expect(all(text, /<Time>([^<]+)<\/Time>/g)).toHaveLength(sim.samples.length);
      expect(all(text, /<LatitudeDegrees>([^<]+)</g)).toHaveLength(sim.samples.length);
      expect(all(text, /<HeartRateBpm><Value>(\d+)</g)).toHaveLength(sim.samples.length);
      const metres = all(text, /<Trackpoint>.*?<DistanceMeters>([^<]+)</g).map(Number);
      expect(metres).toHaveLength(sim.samples.length);
      metres.forEach((m, i) => i > 0 && expect(m).toBeGreaterThanOrEqual(metres[i - 1]!));
    }
    expect(all(gpx, /<trkpt lat="([^"]+)"/g)).toHaveLength(sim.samples.length);
    expect(all(gpx, /<gpxtpx:hr>(\d+)</g)).toHaveLength(sim.samples.length);
    expect(gpx).not.toContain("<DistanceMeters>");
  });

  it("keeps heart rate and positions in a believable range", () => {
    for (const s of sim.samples) {
      expect(s.heartRate).toBeGreaterThan(40);
      expect(s.heartRate).toBeLessThanOrEqual(scenario.maxHeartRate + 5);
      expect(Math.abs(s.latitude - 41.39)).toBeLessThan(0.002);
      expect(Math.abs(s.longitude - 2.15)).toBeLessThan(0.002);
    }
  });

  it("moves between samples no further than the recorded distance, give or take the GPS noise", () => {
    const metresPerDegree = 111_320;
    sim.samples.slice(1).forEach((s, i) => {
      const previous = sim.samples[i]!;
      const north = (s.latitude - previous.latitude) * metresPerDegree;
      const east = (s.longitude - previous.longitude) * metresPerDegree * Math.cos((s.latitude * Math.PI) / 180);
      expect(Math.hypot(north, east) - (s.metres - previous.metres), `at ${s.time} s`).toBeLessThan(20);
    });
  });

  it("writes true splits that match the simulation", () => {
    const truth = JSON.parse(files.get(`${scenario.id}.truth.json`)!);
    expect(truth.segments).toEqual(sim.segments);
    expect(truth.lapsInTcx).toEqual(sim.laps);
    expect(truth.totalSeconds).toBe(sim.totalSeconds);
  });
});
