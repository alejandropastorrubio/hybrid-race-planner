// The page: load a file, correct the splits, set a target and get the card.
// The logic lives in src/app/session.ts; this file only connects it to the page.

import "./style.css";
import {
  EQUAL_SETTINGS,
  detectFormat,
  invalidDurations,
  parseDuration,
  planFromInputs,
  readActivity,
  readRace,
  segmentsFromDurations,
  settingsFromTimes,
  suggestedTarget,
  type PlanField,
  type PlanSettings,
  type RaceReading,
} from "./app/session";
import { exampleCard } from "./example-card";
import { cardModel, differenceText, formatDuration, pngOf, renderCard, segmentLabel } from "./card";
import { LANGUAGES, pickLanguage, t, type Language, type MessageKey, type Params } from "./i18n";
import { PARSE_ERROR_TEXT } from "./i18n/parse-errors";
import { canShareFile, cardFile, shareFile } from "./share";
import {
  MAX_STATION_NAME,
  NO_OWN_NAMES,
  readStationNames,
  stationNames,
  withStationName,
  writeStationNames,
  type OwnStationNames,
} from "./stations";
import { timeline, timelineFacts, timelineSvg, type Timeline } from "./timeline";
import { startTraining } from "./training-view";
import { ParseError, raceOrder, SEGMENTS_PER_KIND, type Plan, type SegmentKind } from "./types";

const LANGUAGE_KEY = "language";
const STATION_NAMES_KEY = "station-names";
const TRAINING_KEY = "splitbrief-training";

/** The invented race for somebody without a file, written by npm run fixtures. */
const EXAMPLE_URL = "./example-race.xml";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}.`);
  return found as T;
}

const ui = {
  language: element<HTMLSelectElement>("language"),
  file: element<HTMLInputElement>("file"),
  fileName: element("file-name"),
  fileError: element("file-error"),
  fileStatus: element("file-status"),
  example: element<HTMLButtonElement>("example"),
  exampleNote: element("example-note"),
  splits: element("splits"),
  glance: element("glance"),
  glancePicture: element("glance-picture"),
  glancePulse: element("glance-pulse"),
  glancePulseText: element("glance-pulse-text"),
  splitsMethod: element("splits-method"),
  splitsDoubts: element("splits-doubts"),
  splitsUnsure: element("splits-unsure"),
  reasons: element("reasons"),
  reasonList: element("reason-list"),
  checkFirst: element("check-first"),
  tip: element("tip"),
  marks: element<HTMLDetailsElement>("marks"),
  markRows: element("mark-rows"),
  splitList: element<HTMLOListElement>("split-list"),
  finish: element<HTMLOutputElement>("finish"),
  splitsError: element("splits-error"),
  nameList: element<HTMLOListElement>("name-list"),
  usualNames: element<HTMLButtonElement>("usual-names"),
  plan: element("plan"),
  planBasis: element("plan-basis"),
  target: element<HTMLInputElement>("target"),
  runShare: element<HTMLInputElement>("run-share"),
  runFade: element<HTMLInputElement>("run-fade"),
  weightList: element<HTMLOListElement>("weight-list"),
  targets: element("targets"),
  targetRows: element("target-rows"),
  planError: element("plan-error"),
  make: element<HTMLButtonElement>("make"),
  exampleCard: element("example-card"),
  card: element("card"),
  cardTitle: element("card-title"),
  cardImage: element<HTMLImageElement>("card-image"),
  save: element<HTMLAnchorElement>("save"),
  share: element<HTMLButtonElement>("share"),
  shareError: element("share-error"),
  placesError: element("places-error"),
  trainingError: element("training-error"),
};

const state: {
  language: Language;
  reading: RaceReading | null;
  /** The name next to the button: the last file the user chose. Null for "No file chosen". */
  fileName: string | null;
  /** The file of the race on the page. Null without a race and for the invented one. */
  raceFile: string | null;
  /** True while the race on the page is the invented one. */
  invented: boolean;
  /** The race in the picture: the last one with its 16 times. */
  glance: Timeline | null;
  /** True once the user changes the target, so it no longer follows the times. */
  targetTouched: boolean;
  cardUrl: string | null;
  /** The card on the page as a file, for the share sheet. */
  cardFile: File | null;
  /** The names of stations that the user changed. */
  ownNames: OwnStationNames;
} = {
  language: initialLanguage(),
  reading: null,
  fileName: null,
  raceFile: null,
  invented: false,
  glance: null,
  targetTouched: false,
  cardUrl: null,
  cardFile: null,
  ownNames: readStationNames(recall(STATION_NAMES_KEY)),
};

const METHOD_TEXT: Record<RaceReading["method"], MessageKey> = {
  laps: "splitsFromLaps",
  sets: "splitsFromSets",
  pace: "splitsFromPace",
  hand: "splitsByHand",
};

// What the browser keeps between visits. Storage can be blocked: then nothing
// is kept, and the page works the same.

function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not kept; the choice still applies now.
  }
}

function initialLanguage(): Language {
  const saved = recall(LANGUAGE_KEY);
  return LANGUAGES.find((language) => language === saved) ?? pickLanguage(navigator.languages ?? [navigator.language]);
}

// Texts

function applyTexts(): void {
  const language = state.language;
  document.documentElement.lang = language;
  document.title = t(language, "pageTitle");
  ui.language.value = language;
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    node.textContent = t(language, node.dataset.i18n as MessageKey);
  }
  for (const label of document.querySelectorAll<HTMLElement>("[data-station]")) {
    label.textContent = t(language, "segmentStation", { n: Number(label.dataset.station) });
  }
  fillNames();
  applyNames();
  drawExampleCard();
  showFileName(state.fileName);
  // Errors already shown are written again in the new language.
  for (const node of [ui.fileError, ui.splitsError, ui.planError, ui.shareError, ui.placesError, ui.trainingError]) writeError(node);
}

function showFileName(name: string | null): void {
  state.fileName = name;
  ui.fileName.textContent = name ?? t(state.language, "noFile");
}

/** The name of a segment as the page shows it now. */
function nameOf(segment: { kind: SegmentKind; index: number }): string {
  return segmentLabel(state.language, segment, stationNames(state.language, state.ownNames));
}

/** Writes the names of the segments wherever the page shows them. */
function applyNames(): void {
  for (const label of document.querySelectorAll<HTMLElement>("[data-segment]")) {
    const [kind, index] = (label.dataset.segment ?? "").split(":");
    label.textContent = nameOf({ kind: kind === "run" ? "run" : "station", index: Number(index) });
  }
  for (const label of document.querySelectorAll<HTMLElement>("[data-weight]")) {
    const station = nameOf({ kind: "station", index: Number(label.dataset.weight) });
    label.textContent = t(state.language, "assumptionStationWeight", { station });
  }
  if (state.reading) showReading(state.reading);
  updateGlance();
  training.applyTexts();
}

/** Shows an error, with a second sentence if there is more to say, or clears it with null. */
function showError(node: HTMLElement, key: MessageKey | null, params: Params = {}, more: MessageKey | null = null): void {
  delete node.dataset.more;
  if (key) {
    node.dataset.key = key;
    node.dataset.params = JSON.stringify(params);
    if (more) node.dataset.more = more;
  } else {
    delete node.dataset.key;
    delete node.dataset.params;
  }
  writeError(node);
}

/** Writes the error that a node keeps, in the language of the page. */
function writeError(node: HTMLElement): void {
  const { key, params, more } = node.dataset;
  const texts = key ? [t(state.language, key as MessageKey, JSON.parse(params ?? "{}") as Params)] : [];
  if (more) texts.push(t(state.language, more as MessageKey));
  node.textContent = texts.join(" ");
}

/** How the times were found, what the file lacked and the pieces to copy from. */
function showReading(reading: RaceReading): void {
  const language = state.language;
  ui.splitsMethod.textContent = t(language, METHOD_TEXT[reading.method]);
  ui.splitsDoubts.hidden = reading.confident;
  ui.splitsUnsure.hidden = reading.method === "hand";
  ui.reasons.hidden = reading.reasons.length === 0;
  ui.reasonList.replaceChildren(
    ...reading.reasons.map((key) => {
      const item = document.createElement("li");
      item.textContent = t(language, key);
      return item;
    }),
  );
  const order = raceOrder();
  const segments = reading.check.map((i) => nameOf(order[i]!)).join(", ");
  ui.checkFirst.hidden = segments === "";
  ui.checkFirst.textContent = segments ? t(language, "checkFirst", { segments }) : "";
  ui.tip.hidden = reading.tip === null;
  ui.tip.textContent = reading.tip ? t(language, reading.tip) : "";
  ui.marks.hidden = reading.marks.length === 0;
  ui.markRows.replaceChildren(
    ...reading.marks.map(({ start, end }, i) => {
      const line = document.createElement("tr");
      for (const value of [String(i + 1), formatDuration(start), formatDuration(end - start)]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        line.append(cell);
      }
      return line;
    }),
  );
}

// Rows

function row(labelText: { attribute: string; value: string }, input: HTMLInputElement): HTMLLIElement {
  const item = document.createElement("li");
  const label = document.createElement("label");
  label.htmlFor = input.id;
  label.setAttribute(labelText.attribute, labelText.value);
  item.append(label, input);
  return item;
}

function buildSplitRows(seconds: ReadonlyArray<number | null>): void {
  ui.splitList.replaceChildren(
    ...raceOrder().map(({ kind, index }, i) => {
      const input = document.createElement("input");
      input.id = `split-${i}`;
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      const value = seconds[i] ?? null;
      input.value = value === null ? "" : formatDuration(value);
      input.placeholder = "4:30";
      input.setAttribute("aria-describedby", "splits-error");
      input.addEventListener("input", updateFinish);
      return row({ attribute: "data-segment", value: `${kind}:${index}` }, input);
    }),
  );
}

function buildWeightRows(): void {
  const items: HTMLLIElement[] = [];
  for (let n = 1; n <= SEGMENTS_PER_KIND; n++) {
    const input = document.createElement("input");
    input.id = `weight-${n}`;
    input.type = "number";
    input.min = "0.01";
    input.step = "0.01";
    input.setAttribute("aria-describedby", "plan-error");
    items.push(row({ attribute: "data-weight", value: String(n) }, input));
  }
  ui.weightList.replaceChildren(...items);
}

function buildNameRows(): void {
  const items: HTMLLIElement[] = [];
  for (let n = 1; n <= SEGMENTS_PER_KIND; n++) {
    const input = document.createElement("input");
    input.id = `name-${n}`;
    input.className = "name";
    input.type = "text";
    input.autocomplete = "off";
    input.maxLength = MAX_STATION_NAME;
    input.addEventListener("input", () => setNames(withStationName(state.ownNames, state.language, n, input.value)));
    // An emptied field gets the usual name back once the user leaves it.
    input.addEventListener("change", fillNames);
    items.push(row({ attribute: "data-station", value: String(n) }, input));
  }
  ui.nameList.replaceChildren(...items);
}

function fillNames(): void {
  const names = stationNames(state.language, state.ownNames);
  ui.nameList.querySelectorAll("input").forEach((input, i) => {
    input.value = names[i] ?? "";
  });
}

function setNames(names: OwnStationNames): void {
  state.ownNames = names;
  remember(STATION_NAMES_KEY, writeStationNames(names));
  applyNames();
  cardIsOld();
}

function splitInputs(): HTMLInputElement[] {
  return [...ui.splitList.querySelectorAll<HTMLInputElement>("input")];
}

/**
 * The typed durations, and marks the ones that cannot be used. An empty time
 * is marked only when `markEmpty` is set: while typing, it is just not done yet.
 */
function readDurations(markEmpty: boolean): { seconds: Array<number | null>; invalid: number[] } {
  const inputs = splitInputs();
  const seconds = inputs.map((input) => parseDuration(input.value));
  const invalid = invalidDurations(seconds);
  inputs.forEach((input, i) =>
    input.setAttribute("aria-invalid", String(invalid.includes(i) && (markEmpty || input.value.trim() !== ""))),
  );
  return { seconds, invalid };
}

function updateFinish(): void {
  const { seconds, invalid } = readDurations(false);
  const finish = invalid.length === 0 ? seconds.reduce<number>((a, b) => a + (b ?? 0), 0) : null;
  ui.finish.value = finish === null ? "\u2013" : formatDuration(finish);
  if (finish !== null) showError(ui.splitsError, null);
  if (finish !== null && !state.targetTouched) ui.target.value = formatDuration(suggestedTarget(finish));
  const settings = settingsFromTimes(seconds);
  if (settings) followSettings(settings, "planFromRace");
  updateGlance();
  updatePlan();
  training.timesChanged();
}

/**
 * Draws the 16 times to scale. While one of them is half typed, the last
 * picture stays, only paler: without it the page would jump at every key.
 */
function updateGlance(): void {
  const seconds = splitInputs().map((input) => parseDuration(input.value));
  const typed =
    invalidDurations(seconds).length === 0 ? timeline(seconds as number[], state.reading?.start, state.reading?.heartRate) : null;
  ui.glance.classList.toggle("old", typed === null);
  // The last picture is drawn again too: the language or a name may have changed.
  const race = typed ?? state.glance;
  state.glance = race;
  ui.glance.hidden = race === null;
  if (!race) return;
  const { language } = state;
  const facts = timelineFacts(race);
  const label = t(language, "glanceAlt", {
    runs: formatDuration(facts.runSeconds),
    runShare: Math.round((100 * facts.runSeconds) / race.totalSeconds),
    stations: formatDuration(facts.stationSeconds),
    run: nameOf(facts.longestRun),
    runTime: formatDuration(facts.longestRun.seconds),
    station: nameOf(facts.longestStation),
    stationTime: formatDuration(facts.longestStation.seconds),
  });
  ui.glancePicture.replaceChildren(timelineSvg(race, label));
  const pulse = race.heartRate;
  ui.glancePulse.hidden = !pulse;
  if (pulse) ui.glancePulseText.textContent = t(language, "glancePulse", { average: pulse.average, highest: pulse.highest });
}

// The training plan

const training = startTraining({
  words: () => ({ language: state.language, names: stationNames(state.language, state.ownNames), own: state.ownNames }),
  seconds: () => (state.reading ? splitInputs().map((input) => parseDuration(input.value)) : null),
  invented: () => state.invented,
  load: () => recall(TRAINING_KEY),
  save: (text) => remember(TRAINING_KEY, text),
  showError,
});

// The pacing plan

/**
 * The settings that the user has not typed, with their exact values: the field
 * shows a rounded one. They follow the times of the race. A setting leaves the
 * list when the user types it.
 */
const following = new Map<HTMLInputElement, number>();

function settingInputs(): HTMLInputElement[] {
  return [ui.runShare, ui.runFade, ...ui.weightList.querySelectorAll<HTMLInputElement>("input")];
}

/** Puts every setting back to equal parts, until the times of the race are known. */
function resetSettings(): void {
  for (const input of settingInputs()) following.set(input, 0);
  followSettings(EQUAL_SETTINGS, "planEqual");
}

/** Writes the settings that the user has not typed, and says where they come from. */
function followSettings(settings: PlanSettings, basis: "planEqual" | "planFromRace"): void {
  const values = [settings.runSharePercent, settings.runFadePercent, ...settings.stationWeights];
  settingInputs().forEach((input, i) => {
    if (!following.has(input)) return;
    const value = values[i]!;
    following.set(input, value);
    const rounded = Number(value.toFixed(input.step === "0.01" ? 2 : 1));
    input.value = String(Math.max(rounded, Number(input.min)));
  });
  ui.planBasis.dataset.i18n = basis;
  ui.planBasis.textContent = t(state.language, basis);
}

function readSetting(input: HTMLInputElement): number {
  return following.get(input) ?? input.valueAsNumber;
}

function readPlan(): ReturnType<typeof planFromInputs> {
  const [runSharePercent, runFadePercent, ...stationWeights] = settingInputs().map(readSetting);
  return planFromInputs({
    target: ui.target.value,
    runSharePercent: runSharePercent!,
    runFadePercent: runFadePercent!,
    stationWeights,
  });
}

/** Shows the 16 targets for the plan as it is typed, and drops a card made from an older plan. */
function updatePlan(): void {
  cardIsOld();
  showPlanError(null);
  const result = readPlan();
  // Half-typed values are not an error yet: the message comes with the button.
  ui.targets.hidden = "error" in result;
  if ("error" in result) return;
  const targets = result.plan.targets;
  ui.targetRows.replaceChildren(
    ...Array.from({ length: SEGMENTS_PER_KIND }, (_, i) => {
      const line = document.createElement("tr");
      const number = document.createElement("th");
      number.scope = "row";
      number.textContent = String(i + 1);
      line.append(number);
      for (const target of targets.slice(2 * i, 2 * i + 2)) {
        if (target.kind === "station") {
          const name = document.createElement("td");
          name.className = "name";
          name.dataset.segment = `station:${target.index}`;
          name.textContent = nameOf(target);
          line.append(name);
        }
        const cell = document.createElement("td");
        cell.className = "target";
        cell.textContent = formatDuration(target.seconds);
        line.append(cell);
      }
      return line;
    }),
  );
}

function planInput(field: PlanField): HTMLInputElement {
  if (field === "target") return ui.target;
  if (field === "runShare") return ui.runShare;
  if (field === "runFade") return ui.runFade;
  return element<HTMLInputElement>(`weight-${field}`);
}

/** Writes the error and marks its field, or clears both with null. */
function showPlanError(problem: { error: MessageKey; field: PlanField } | null): void {
  for (const input of ui.plan.querySelectorAll("input")) input.removeAttribute("aria-invalid");
  showError(ui.planError, problem?.error ?? null);
  if (!problem) return;
  const input = planInput(problem.field);
  input.setAttribute("aria-invalid", "true");
  // The weights are folded away, and a hidden field cannot take the focus.
  const fold = input.closest("details");
  if (fold) fold.open = true;
  input.focus();
}

// Loading

/** Counts the loads, so that a slow one cannot replace a race loaded after it. */
let loads = 0;

function startLoad(): number {
  showError(ui.fileError, null);
  ui.fileStatus.textContent = "";
  return ++loads;
}

async function loadFile(file: File): Promise<void> {
  const load = startLoad();
  showFileName(file.name);
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    // It was moved, or the phone could not bring it from the cloud.
    if (load === loads) failLoad("errorFileOpen");
    return;
  }
  if (load === loads) showRace(file.name, buffer, false);
}

/** Loads the invented race, which is a file of this site like any other. */
async function loadExample(): Promise<void> {
  const load = startLoad();
  // A file that was still loading has lost its turn, and its name goes with it.
  showFileName(state.raceFile);
  let buffer: ArrayBuffer;
  try {
    const response = await fetch(EXAMPLE_URL);
    if (!response.ok) throw new Error(`The server answered ${response.status}.`);
    buffer = await response.arrayBuffer();
  } catch {
    if (load === loads) failLoad("errorExample");
    return;
  }
  if (load === loads) showRace(EXAMPLE_URL, buffer, true);
}

function showRace(name: string, buffer: ArrayBuffer, invented: boolean): void {
  const format = detectFormat(name, buffer);
  if (!format) return failLoad("errorUnknownFormat");
  let reading: RaceReading;
  try {
    reading = readRace(readActivity(format, buffer), format);
  } catch (error) {
    if (error instanceof ParseError) return failLoad(PARSE_ERROR_TEXT[error.code], error.params);
    throw error;
  }

  hideCard();
  if (invented) ui.file.value = "";
  state.raceFile = invented ? null : name;
  showFileName(state.raceFile);
  state.reading = reading;
  state.targetTouched = false;
  state.glance = null;
  buildSplitRows(reading.seconds);
  ui.marks.open = reading.method === "hand";
  ui.target.value = "";
  resetSettings();
  showError(ui.splitsError, null);
  state.invented = invented;
  ui.exampleNote.hidden = !invented;
  ui.splits.hidden = false;
  ui.plan.hidden = false;
  training.raceLoaded();
  applyTexts();
  updateFinish();
  const texts: MessageKey[] = invented ? ["exampleNote"] : [METHOD_TEXT[reading.method]];
  if (!reading.confident && reading.method !== "hand") texts.push("splitsUnsure");
  ui.fileStatus.textContent = texts.map((key) => t(state.language, key)).join(" ");
}

/** Says what went wrong. A race that was on the page stays as it was, with what the user corrected and its card. */
function failLoad(key: MessageKey, params: Params = {}): void {
  // The browser says nothing when the same file is chosen twice, and now it may be fixed.
  ui.file.value = "";
  showError(ui.fileError, key, params, ui.splits.hidden ? null : "raceKept");
}

// The card

/** The card of the first screen. It gives way to the race of a file. */
function drawExampleCard(): void {
  ui.exampleCard.hidden = !ui.splits.hidden;
  if (ui.exampleCard.hidden) return;
  const canvas = renderCard(exampleCard(), state.language);
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", t(state.language, "exampleCaption"));
  ui.exampleCard.querySelector("canvas")?.remove();
  ui.exampleCard.prepend(canvas);
}

/** On a wide screen the card stands next to the times and follows them. */
const wide = matchMedia("(min-width: 60rem)");
let redraw: number | undefined;

function hideCard(): void {
  clearTimeout(redraw);
  ui.card.hidden = true;
  ui.card.inert = false;
  if (state.cardUrl) URL.revokeObjectURL(state.cardUrl);
  state.cardUrl = null;
  state.cardFile = null;
  showError(ui.shareError, null);
}

/** The page changed, so the card is old. On a phone it goes away; on a wide screen it is drawn again when the typing stops. */
function cardIsOld(): void {
  if (!wide.matches) return hideCard();
  clearTimeout(redraw);
  redraw = window.setTimeout(refreshCard, 150);
}

/**
 * Draws the card again, without a message when it cannot. While a time is half
 * typed the last card stays, only paler and out of reach, as the bar does.
 */
function refreshCard(): void {
  const { seconds, invalid } = readDurations(false);
  const result = readPlan();
  if (invalid.length > 0 || "error" in result) ui.card.inert = true;
  else showCard(seconds as number[], result.plan);
}

function showCard(seconds: number[], plan: Plan): void {
  const segments = segmentsFromDurations(state.reading?.start ?? 0, seconds);
  const model = cardModel(segments, plan, { heartRate: state.reading?.heartRate, invented: state.invented });
  const canvas = renderCard(model, state.language, stationNames(state.language, state.ownNames));
  hideCard();
  state.cardFile = cardFile(pngOf(canvas), ui.save.download);
  state.cardUrl = URL.createObjectURL(state.cardFile);
  ui.cardImage.src = state.cardUrl;
  ui.save.href = state.cardUrl;
  ui.share.hidden = !canShareFile(navigator, state.cardFile);
  ui.card.hidden = false;
  ui.cardImage.alt = t(state.language, "cardAlt", {
    finish: formatDuration(model.finishSeconds),
    difference: differenceText(state.language, model.diffSeconds),
    target: formatDuration(model.plannedSeconds),
    strongest: nameOf(model.strongest),
    weakest: nameOf(model.weakest),
  });
}

/** Makes the card and goes to it, or says what to fix first. */
function makeCard(): void {
  const { seconds, invalid } = readDurations(true);
  if (invalid.length > 0) {
    showError(ui.splitsError, "errorDuration");
    splitInputs()[invalid[0] as number]?.focus();
    return;
  }
  showError(ui.splitsError, null);

  const result = readPlan();
  if ("error" in result) {
    showPlanError(result);
    return;
  }
  showPlanError(null);

  showCard(seconds as number[], result.plan);
  ui.cardTitle.focus({ preventScroll: true });
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  ui.card.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: wide.matches ? "nearest" : "start" });
}

/** Opens the phone's own share sheet with the card. */
async function shareCard(): Promise<void> {
  const file = state.cardFile;
  if (!file) return;
  showError(ui.shareError, null);
  const result = await shareFile(navigator, file);
  // The card may have changed while the sheet was open.
  if (result === "failed" && state.cardFile === file) showError(ui.shareError, "errorShare");
}

// Wiring

ui.language.addEventListener("change", () => {
  state.language = LANGUAGES.find((language) => language === ui.language.value) ?? "en";
  remember(LANGUAGE_KEY, state.language);
  // Already announced, and the page shows the same text in the new language.
  ui.fileStatus.textContent = "";
  applyTexts();
  if (!ui.card.hidden) refreshCard();
  // With a time half typed it cannot be drawn in the new language, so it goes until the time is right.
  if (ui.card.inert) hideCard();
});

ui.file.addEventListener("change", () => {
  const file = ui.file.files?.[0];
  if (file) void loadFile(file);
});

ui.example.addEventListener("click", () => void loadExample());
ui.make.addEventListener("click", makeCard);
wide.addEventListener("change", () => {
  if (wide.matches && !ui.splits.hidden) refreshCard();
});
ui.share.addEventListener("click", () => void shareCard());
ui.target.addEventListener("input", () => {
  state.targetTouched = true;
  updatePlan();
});
ui.usualNames.addEventListener("click", () => {
  setNames(NO_OWN_NAMES);
  fillNames();
});

buildNameRows();
buildWeightRows();
for (const input of settingInputs()) {
  input.addEventListener("input", () => {
    following.delete(input);
    updatePlan();
  });
}
resetSettings();
applyTexts();

// From the second visit on, the page opens without a connection. The first
// visit goes first: the copy is made once everything has loaded.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Some private windows refuse it. The page works the same with a connection.
    });
  });
}
