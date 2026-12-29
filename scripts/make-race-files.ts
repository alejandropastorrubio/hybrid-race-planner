// Writes synthetic watch files for hybrid races and training simulations,
// with the true splits next to them, so the split finders can be measured.
//
//   node --experimental-strip-types scripts/make-race-files.ts [--seed 2026] [--out tests/fixtures/synthetic]
//
// Without --out it also writes public/example-race.xml, the race that the page
// loads for somebody who has no file.
//
// The same seed always gives byte-identical files. Nothing here comes from a
// real athlete: every pace, duration and heart rate is drawn from the
// scenario settings below.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { SegmentKind } from "../src/types";

export const DEFAULT_SEED = 2026;

/** Distance of each run in metres. */
export const RUN_METRES = 1000;

/**
 * The 8 stations, in race order, with how far the athlete moves during each.
 * The order and the distances are the ones in docs/stations.md. A real watch
 * may record others, because it guesses movement indoors.
 * Only `movementMetres` affects the files: it is the distance the watch records
 * while the athlete is at the station.
 */
export const STATIONS: ReadonlyArray<{ name: string; movementMetres: number; heartRateShare: number }> = [
  { name: "ski erg", movementMetres: 0, heartRateShare: 0.86 },
  { name: "sled push", movementMetres: 50, heartRateShare: 0.9 },
  { name: "sled pull", movementMetres: 50, heartRateShare: 0.9 },
  { name: "burpee broad jumps", movementMetres: 80, heartRateShare: 0.92 },
  { name: "rowing", movementMetres: 0, heartRateShare: 0.88 },
  { name: "farmers carry", movementMetres: 200, heartRateShare: 0.85 },
  { name: "sandbag lunges", movementMetres: 100, heartRateShare: 0.89 },
  { name: "wall balls", movementMetres: 0, heartRateShare: 0.93 },
];

export interface Scenario {
  /** Used in file names. */
  id: string;
  description: string;
  /** Start of the activity, ISO 8601 in UTC. */
  startTime: string;
  /** Seconds between samples, as a watch in smart recording mode. */
  sampleSeconds: number;
  /** Laps of the 250 m loop jogged before the race. 0 for a race file. */
  warmupLoops: number;
  /** Laps of the loop jogged after the race. */
  cooldownLoops: number;
  /** Easy jogging pace for warm-up and cool-down, seconds per km. */
  easyPace: number;
  /** Running pace of the first run, seconds per km. */
  runPace: number;
  /** How much slower each run gets than the one before, as a share. */
  fatiguePerRun: number;
  /** Typical seconds at each station, in race order. */
  stationSeconds: readonly number[];
  /** Spread of station times and running chunks, as a share. */
  variability: number;
  restingHeartRate: number;
  maxHeartRate: number;
  /** A lap press comes 0 to this many seconds after the true boundary. */
  maxPressDelay: number;
  /** Segments whose end the athlete forgot to mark with a lap press. */
  missedPressAfter: ReadonlyArray<{ kind: SegmentKind; index: number }>;
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "race-fast",
    description: "Race at about 4:15 per km, quick stations, every lap pressed.",
    startTime: "2026-03-07T09:00:00Z",
    sampleSeconds: 5,
    warmupLoops: 0,
    cooldownLoops: 0,
    easyPace: 360,
    runPace: 255,
    fatiguePerRun: 0.015,
    stationSeconds: [250, 150, 200, 200, 270, 100, 190, 300],
    variability: 0.06,
    restingHeartRate: 60,
    maxHeartRate: 190,
    maxPressDelay: 3,
    missedPressAfter: [],
  },
  {
    id: "race-steady",
    description: "Race at about 5:30 per km, slower stations, the lap after station 5 was not pressed.",
    startTime: "2026-03-07T11:30:00Z",
    sampleSeconds: 5,
    warmupLoops: 0,
    cooldownLoops: 0,
    easyPace: 420,
    runPace: 330,
    fatiguePerRun: 0.025,
    stationSeconds: [300, 260, 330, 360, 330, 150, 300, 540],
    variability: 0.1,
    restingHeartRate: 65,
    maxHeartRate: 185,
    maxPressDelay: 6,
    missedPressAfter: [{ kind: "station", index: 5 }],
  },
  {
    id: "simulation",
    description: "Training simulation: 1 km warm-up, the full format at about 5:00 per km, 500 m cool-down.",
    startTime: "2026-02-14T18:15:00Z",
    sampleSeconds: 5,
    warmupLoops: 4,
    cooldownLoops: 2,
    easyPace: 400,
    runPace: 300,
    fatiguePerRun: 0.02,
    stationSeconds: [280, 200, 260, 280, 300, 130, 250, 400],
    variability: 0.08,
    restingHeartRate: 62,
    maxHeartRate: 188,
    maxPressDelay: 4,
    missedPressAfter: [],
  },
];

// ---------------------------------------------------------------------------
// Random numbers

/** Mulberry32: a small seeded generator. Returns numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draw (Box-Muller). */
function normal(rng: () => number): number {
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// ---------------------------------------------------------------------------
// Simulation

type PhaseKind = "warmup" | SegmentKind | "cooldown";

/** A stretch of constant speed. Times in seconds, distances in metres, both cumulative. */
interface Piece {
  start: number;
  end: number;
  fromMetres: number;
  toMetres: number;
}

interface Phase {
  kind: PhaseKind;
  /** 1 to 8 for runs and stations, 0 otherwise. */
  index: number;
  start: number;
  end: number;
  /** Runs, warm-up and cool-down are on the loop; stations are in a lane that starts on it. */
  place: "loop" | "lane";
  pieces: Piece[];
  /** Heart rate the athlete settles at during this phase. */
  heartRateTarget: number;
}

/** One true segment of the race, with extra detail for measuring split finders. */
export interface TrueSegment {
  kind: SegmentKind;
  index: number;
  start: number;
  end: number;
  metres: number;
  /** Station name for stations; absent for runs. */
  station?: string;
}

export interface Sample {
  time: number;
  metres: number;
  heartRate: number;
  latitude: number;
  longitude: number;
}

export interface Simulation {
  scenario: Scenario;
  seed: number;
  totalSeconds: number;
  raceStart: number;
  raceEnd: number;
  segments: TrueSegment[];
  /** Laps as the watch recorded them, from the lap presses. Contiguous from 0 to the end. */
  laps: Array<{ start: number; end: number }>;
  samples: Sample[];
}

const LOOP_METRES = 250;
/** Longest way out from the start line at a station before turning back. */
const LANE_METRES = 25;
const WALK_SPEED = 1.4;
const GPS_NOISE_METRES = 2.5;
const HEART_RATE_LAG_SECONDS = 30;
const ORIGIN = { latitude: 41.39, longitude: 2.15 };

/** Seed for one scenario, derived from the base seed and the scenario's position. */
export function scenarioSeed(baseSeed: number, position: number): number {
  return (Math.imul(baseSeed, 2654435761) ^ Math.imul(position + 1, 40503)) >>> 0;
}

export function simulate(scenario: Scenario, seed: number): Simulation {
  const rng = mulberry32(seed);
  const jitter = (share: number) => 1 + share * normal(rng);
  const phases: Phase[] = [];
  let time = 0;
  let metres = 0;

  // Appends a stretch of `distance` metres taking `seconds` (rounded to whole seconds).
  const piece = (pieces: Piece[], distance: number, seconds: number) => {
    const duration = Math.max(1, Math.round(seconds));
    pieces.push({ start: time, end: time + duration, fromMetres: metres, toMetres: metres + distance });
    time += duration;
    metres += distance;
  };
  const phase = (kind: PhaseKind, index: number, place: Phase["place"], heartRateTarget: number, build: (pieces: Piece[]) => void) => {
    const start = time;
    const pieces: Piece[] = [];
    build(pieces);
    phases.push({ kind, index, start, end: time, place, pieces, heartRateTarget });
  };
  const easyJog = (loops: number) => (pieces: Piece[]) => {
    for (let loop = 0; loop < loops; loop++) {
      piece(pieces, LOOP_METRES, (LOOP_METRES * scenario.easyPace * jitter(0.03)) / 1000);
    }
  };
  const hr = (share: number) => scenario.maxHeartRate * share;

  if (scenario.warmupLoops > 0) phase("warmup", 0, "loop", hr(0.68), easyJog(scenario.warmupLoops));

  for (let index = 1; index <= 8; index++) {
    const pace = scenario.runPace * (1 + scenario.fatiguePerRun * (index - 1));
    phase("run", index, "loop", hr(0.84 + 0.01 * index), (pieces) => {
      // Walk out of the station area, run, walk into the next station.
      const walkOut = WALK_SPEED * Math.round(8 + 12 * rng());
      const walkIn = WALK_SPEED * Math.round(8 + 12 * rng());
      piece(pieces, walkOut, walkOut / WALK_SPEED);
      const running = RUN_METRES - walkOut - walkIn;
      for (let chunk = 0; chunk < 4; chunk++) {
        piece(pieces, running / 4, ((running / 4) * pace * jitter(scenario.variability / 2)) / 1000);
      }
      piece(pieces, walkIn, walkIn / WALK_SPEED);
    });
    const station = STATIONS[index - 1]!;
    const typical = scenario.stationSeconds[index - 1]!;
    phase("station", index, "lane", hr(station.heartRateShare), (pieces) => {
      piece(pieces, station.movementMetres, typical * jitter(scenario.variability));
    });
  }

  if (scenario.cooldownLoops > 0) phase("cooldown", 0, "loop", hr(0.6), easyJog(scenario.cooldownLoops));

  const totalSeconds = time;
  const raceStart = phases.find((p) => p.kind === "run")!.start;
  const raceEnd = phases.filter((p) => p.kind === "station").at(-1)!.end;

  const segments: TrueSegment[] = phases
    .filter((p): p is Phase & { kind: SegmentKind } => p.kind === "run" || p.kind === "station")
    .map((p) => ({
      kind: p.kind,
      index: p.index,
      start: p.start,
      end: p.end,
      metres: round(p.pieces.at(-1)!.toMetres - p.pieces[0]!.fromMetres, 1),
      ...(p.kind === "station" ? { station: STATIONS[p.index - 1]!.name } : {}),
    }));

  // Lap presses: every boundary between phases, a little late, except the missed ones.
  const missed = (p: Phase) => scenario.missedPressAfter.some((m) => m.kind === p.kind && m.index === p.index);
  const presses = phases
    .slice(0, -1)
    .map((p) => ({ phase: p, delay: Math.floor(rng() * (scenario.maxPressDelay + 1)) }))
    .filter(({ phase: p }) => !missed(p))
    .map(({ phase: p, delay }) => Math.min(p.end + delay, totalSeconds - 1));
  const edges = [0, ...presses, totalSeconds];
  const laps = edges.slice(0, -1).map((start, i) => ({ start, end: edges[i + 1]! }));

  // Samples every sampleSeconds, plus one at the very end.
  const times: number[] = [];
  for (let t = 0; t < totalSeconds; t += scenario.sampleSeconds) times.push(t);
  times.push(totalSeconds);

  const metresPerDegreeLatitude = 111_320;
  const metresPerDegreeLongitude = metresPerDegreeLatitude * Math.cos((ORIGIN.latitude * Math.PI) / 180);
  let heartRate = scenario.restingHeartRate;
  let previousTime = 0;
  const samples: Sample[] = times.map((t) => {
    const current = phaseAt(phases, t);
    const travelled = metresAt(current, t);
    const intoPhase = travelled - current.pieces[0]!.fromMetres;
    const phaseMetres = current.pieces.at(-1)!.toMetres - current.pieces[0]!.fromMetres;
    const [x, y] = current.place === "loop" ? loopPosition(intoPhase) : lanePosition(intoPhase, phaseMetres);
    const noisyX = x + GPS_NOISE_METRES * normal(rng);
    const noisyY = y + GPS_NOISE_METRES * normal(rng);
    heartRate += (current.heartRateTarget - heartRate) * (1 - Math.exp(-(t - previousTime) / HEART_RATE_LAG_SECONDS));
    previousTime = t;
    return {
      time: t,
      metres: round(travelled, 1),
      heartRate: Math.round(heartRate + 1.5 * normal(rng)),
      latitude: round(ORIGIN.latitude + noisyY / metresPerDegreeLatitude, 7),
      longitude: round(ORIGIN.longitude + noisyX / metresPerDegreeLongitude, 7),
    };
  });

  return { scenario, seed, totalSeconds, raceStart, raceEnd, segments, laps, samples };
}

/** The phase that holds time t. At a boundary the later phase wins. */
function phaseAt(phases: Phase[], t: number): Phase {
  return phases.find((p) => t >= p.start && t < p.end) ?? phases.at(-1)!;
}

function metresAt(phase: Phase, t: number): number {
  const current = phase.pieces.find((p) => t >= p.start && t < p.end) ?? phase.pieces.at(-1)!;
  const share = Math.min(1, (t - current.start) / (current.end - current.start));
  return current.fromMetres + share * (current.toMetres - current.fromMetres);
}

/** A 250 m loop: two 75 m straights joined by two half circles, starting at the origin. */
function loopPosition(metres: number): [number, number] {
  const straight = 75;
  const radius = (LOOP_METRES - 2 * straight) / (2 * Math.PI);
  const d = ((metres % LOOP_METRES) + LOOP_METRES) % LOOP_METRES;
  if (d < straight) return [d, 0];
  if (d < straight + Math.PI * radius) {
    const angle = (d - straight) / radius;
    return [straight + radius * Math.sin(angle), radius - radius * Math.cos(angle)];
  }
  if (d < 2 * straight + Math.PI * radius) return [straight - (d - straight - Math.PI * radius), 2 * radius];
  const angle = (d - 2 * straight - Math.PI * radius) / radius;
  return [-radius * Math.sin(angle), radius + radius * Math.cos(angle)];
}

/**
 * Stations happen in a lane that crosses the loop from its start line, walked
 * there and back a whole number of times. So a station starts and ends where
 * the runs do, and the position never jumps.
 */
function lanePosition(metres: number, stationMetres: number): [number, number] {
  if (stationMetres === 0) return [0, 0];
  const roundTrip = stationMetres / Math.ceil(stationMetres / (2 * LANE_METRES));
  const along = metres % roundTrip;
  return [0, Math.min(along, roundTrip - along)];
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------
// File formats

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function isoTime(startTime: string, seconds: number): string {
  return new Date(Date.parse(startTime) + seconds * 1000).toISOString().replace(".000Z", "Z");
}

function trackpoint(sim: Simulation, s: Sample, positions: boolean): string {
  return (
    `<Trackpoint><Time>${isoTime(sim.scenario.startTime, s.time)}</Time>` +
    (positions
      ? `<Position><LatitudeDegrees>${s.latitude}</LatitudeDegrees><LongitudeDegrees>${s.longitude}</LongitudeDegrees></Position>`
      : "") +
    `<DistanceMeters>${s.metres}</DistanceMeters>` +
    `<HeartRateBpm><Value>${s.heartRate}</Value></HeartRateBpm></Trackpoint>`
  );
}

/**
 * Garmin Training Center XML. With `laps: false` the whole activity is one lap.
 * With `positions: false` it has no coordinates, like a race indoors.
 */
export function toTcx(sim: Simulation, options: { laps: boolean; positions?: boolean }): string {
  const laps = options.laps ? sim.laps : [{ start: 0, end: sim.totalSeconds }];
  const last = sim.samples.at(-1)!;
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">`,
    `  <Activities>`,
    `    <Activity Sport="Other">`,
    `      <Id>${isoTime(sim.scenario.startTime, 0)}</Id>`,
  ];
  laps.forEach((lap, i) => {
    const isLast = i === laps.length - 1;
    const inLap = sim.samples.filter((s) => s.time >= lap.start && (s.time < lap.end || (isLast && s === last)));
    const heartRates = inLap.map((s) => s.heartRate);
    const average = heartRates.length ? Math.round(heartRates.reduce((a, b) => a + b, 0) / heartRates.length) : 0;
    lines.push(
      `      <Lap StartTime="${isoTime(sim.scenario.startTime, lap.start)}">`,
      `        <TotalTimeSeconds>${lap.end - lap.start}</TotalTimeSeconds>`,
      `        <DistanceMeters>${round(metresAtTime(sim, lap.end) - metresAtTime(sim, lap.start), 1)}</DistanceMeters>`,
      `        <Calories>0</Calories>`,
      `        <AverageHeartRateBpm><Value>${average}</Value></AverageHeartRateBpm>`,
      `        <MaximumHeartRateBpm><Value>${heartRates.length ? Math.max(...heartRates) : 0}</Value></MaximumHeartRateBpm>`,
      `        <Intensity>Active</Intensity>`,
      `        <TriggerMethod>Manual</TriggerMethod>`,
      `        <Track>`,
      ...inLap.map((s) => `          ${trackpoint(sim, s, options.positions ?? true)}`),
      `        </Track>`,
      `      </Lap>`,
    );
  });
  lines.push(
    `      <Notes>${escapeXml(`Synthetic file from scripts/make-race-files.ts. ${sim.scenario.description}`)}</Notes>`,
    `    </Activity>`,
    `  </Activities>`,
    `</TrainingCenterDatabase>`,
    ``,
  );
  return lines.join("\n");
}

/** GPX 1.1 with heart rate in the Garmin track point extension. GPX has no laps. */
export function toGpx(sim: Simulation): string {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="hybrid-race-planner synthetic data" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">`,
    `  <metadata><time>${isoTime(sim.scenario.startTime, 0)}</time></metadata>`,
    `  <trk>`,
    `    <name>${escapeXml(sim.scenario.id)}</name>`,
    `    <desc>${escapeXml(`Synthetic file from scripts/make-race-files.ts. ${sim.scenario.description}`)}</desc>`,
    `    <trkseg>`,
    ...sim.samples.map(
      (s) =>
        `      <trkpt lat="${s.latitude}" lon="${s.longitude}"><time>${isoTime(sim.scenario.startTime, s.time)}</time>` +
        `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${s.heartRate}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`,
    ),
    `    </trkseg>`,
    `  </trk>`,
    `</gpx>`,
    ``,
  ];
  return lines.join("\n");
}

/** Cumulative distance at any time, interpolated between samples. */
function metresAtTime(sim: Simulation, t: number): number {
  const after = sim.samples.findIndex((s) => s.time >= t);
  if (after <= 0) return after === 0 ? sim.samples[0]!.metres : sim.samples.at(-1)!.metres;
  const a = sim.samples[after - 1]!;
  const b = sim.samples[after]!;
  return a.metres + ((t - a.time) / (b.time - a.time)) * (b.metres - a.metres);
}

/** The answer key: true segments and what the watch recorded as laps. */
export function toTruth(sim: Simulation): string {
  const truth = {
    scenario: sim.scenario.id,
    description: sim.scenario.description,
    seed: sim.seed,
    startTime: sim.scenario.startTime,
    sampleSeconds: sim.scenario.sampleSeconds,
    totalSeconds: sim.totalSeconds,
    raceStart: sim.raceStart,
    raceEnd: sim.raceEnd,
    segments: sim.segments,
    lapsInTcx: sim.laps,
    missedLapPressAfter: sim.scenario.missedPressAfter,
  };
  return JSON.stringify(truth, null, 2) + "\n";
}

/** Every fixture file, keyed by file name. */
export function generateAll(baseSeed: number = DEFAULT_SEED): Map<string, string> {
  const files = new Map<string, string>();
  SCENARIOS.forEach((scenario, position) => {
    const sim = simulate(scenario, scenarioSeed(baseSeed, position));
    files.set(`${scenario.id}.laps.tcx`, toTcx(sim, { laps: true }));
    files.set(`${scenario.id}.nolaps.tcx`, toTcx(sim, { laps: false }));
    files.set(`${scenario.id}.gpx`, toGpx(sim));
    files.set(`${scenario.id}.truth.json`, toTruth(sim));
  });
  return files;
}

/**
 * The race the page loads for somebody without a file: "race-fast" with its
 * laps. Without coordinates it is less than half the size.
 */
export function exampleRace(): string {
  const position = SCENARIOS.findIndex(({ id }) => id === "race-fast");
  return toTcx(simulate(SCENARIOS[position]!, scenarioSeed(DEFAULT_SEED, position)), { laps: true, positions: false });
}

export const FIXTURES_DIR = fileURLToPath(new URL("../tests/fixtures/synthetic/", import.meta.url));
/** It ends in .xml because servers know that type, and compress it on the way. */
export const EXAMPLE_FILE = fileURLToPath(new URL("../public/example-race.xml", import.meta.url));

function main(): void {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: String(DEFAULT_SEED) },
      out: { type: "string" },
    },
  });
  const seed = Number(values.seed);
  if (!Number.isInteger(seed) || seed < 0) throw new Error(`--seed must be a whole number, got "${values.seed}".`);
  const out = resolve(values.out ?? FIXTURES_DIR);
  mkdirSync(out, { recursive: true });
  for (const [name, content] of generateAll(seed)) {
    writeFileSync(join(out, name), content);
    console.log(`${join(out, name)}  ${content.length} bytes`);
  }
  if (values.out === undefined) {
    const example = exampleRace();
    mkdirSync(dirname(EXAMPLE_FILE), { recursive: true });
    writeFileSync(EXAMPLE_FILE, example);
    console.log(`${EXAMPLE_FILE}  ${example.length} bytes`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
