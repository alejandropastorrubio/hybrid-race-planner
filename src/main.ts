// The page: load a file, correct the splits, set a target and get the card.
// The logic lives in src/app/session.ts; this file only connects it to the page.

import "./style.css";
import {
  detectFormat,
  durations,
  findSplits,
  invalidDurations,
  parseDuration,
  planFromInputs,
  readActivity,
  segmentsFromDurations,
  suggestedTarget,
} from "./app/session";
import { cardModel, formatDuration, renderCard, segmentLabel } from "./card";
import { LANGUAGES, pickLanguage, t, type Language, type MessageKey } from "./i18n";
import { ParseError, raceOrder, SEGMENTS_PER_KIND } from "./types";

const LANGUAGE_KEY = "language";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}.`);
  return found as T;
}

const ui = {
  language: element<HTMLSelectElement>("language"),
  file: element<HTMLInputElement>("file"),
  fileError: element("file-error"),
  splits: element("splits"),
  splitsMethod: element("splits-method"),
  splitsUnsure: element("splits-unsure"),
  splitList: element<HTMLOListElement>("split-list"),
  finish: element<HTMLOutputElement>("finish"),
  splitsError: element("splits-error"),
  plan: element("plan"),
  target: element<HTMLInputElement>("target"),
  runShare: element<HTMLInputElement>("run-share"),
  runFade: element<HTMLInputElement>("run-fade"),
  weightList: element<HTMLOListElement>("weight-list"),
  planError: element("plan-error"),
  make: element<HTMLButtonElement>("make"),
  card: element("card"),
  cardImage: element<HTMLImageElement>("card-image"),
  save: element<HTMLAnchorElement>("save"),
};

const state: {
  language: Language;
  start: number;
  method: MessageKey | null;
  cardUrl: string | null;
} = { language: initialLanguage(), start: 0, method: null, cardUrl: null };

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    const known = LANGUAGES.find((language) => language === saved);
    if (known) return known;
  } catch {
    // Storage can be blocked; the browser's languages still work.
  }
  return pickLanguage(navigator.languages ?? [navigator.language]);
}

// Texts

function applyTexts(): void {
  const language = state.language;
  document.documentElement.lang = language;
  document.title = t(language, "appTitle");
  ui.language.value = language;
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    node.textContent = t(language, node.dataset.i18n as MessageKey);
  }
  for (const label of document.querySelectorAll<HTMLElement>("[data-segment]")) {
    const [kind, index] = (label.dataset.segment ?? "").split(":");
    label.textContent = segmentLabel(language, { kind: kind === "run" ? "run" : "station", index: Number(index) });
  }
  for (const label of document.querySelectorAll<HTMLElement>("[data-weight]")) {
    label.textContent = t(language, "assumptionStationWeight", { n: Number(label.dataset.weight) });
  }
  ui.splitsMethod.textContent = state.method ? t(language, state.method) : "";
  ui.cardImage.alt = t(language, "cardAlt");
  // Errors already shown are written again in the new language.
  for (const node of [ui.fileError, ui.splitsError, ui.planError]) {
    const key = node.dataset.key as MessageKey | undefined;
    node.textContent = key ? t(language, key, { reason: node.dataset.reason ?? "" }) : "";
  }
}

function showError(node: HTMLElement, key: MessageKey | null, reason = ""): void {
  if (key) {
    node.dataset.key = key;
    node.dataset.reason = reason;
  } else {
    delete node.dataset.key;
    delete node.dataset.reason;
  }
  node.textContent = key ? t(state.language, key, { reason }) : "";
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

function buildSplitRows(seconds: number[]): void {
  ui.splitList.replaceChildren(
    ...raceOrder().map(({ kind, index }, i) => {
      const input = document.createElement("input");
      input.id = `split-${i}`;
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.value = formatDuration(seconds[i] ?? 0);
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
    input.min = "0.1";
    input.step = "0.1";
    input.value = "1";
    input.setAttribute("aria-describedby", "plan-error");
    items.push(row({ attribute: "data-weight", value: String(n) }, input));
  }
  ui.weightList.replaceChildren(...items);
}

function splitInputs(): HTMLInputElement[] {
  return [...ui.splitList.querySelectorAll<HTMLInputElement>("input")];
}

/** The typed durations, and marks the ones that cannot be used. */
function readDurations(): { seconds: Array<number | null>; invalid: number[] } {
  const inputs = splitInputs();
  const seconds = inputs.map((input) => parseDuration(input.value));
  const invalid = invalidDurations(seconds);
  inputs.forEach((input, i) => input.setAttribute("aria-invalid", String(invalid.includes(i))));
  return { seconds, invalid };
}

function updateFinish(): void {
  const { seconds, invalid } = readDurations();
  ui.finish.value = invalid.length === 0 ? formatDuration(seconds.reduce<number>((a, b) => a + (b ?? 0), 0)) : "\u2013";
  hideCard();
}

// Loading

async function loadFile(file: File): Promise<void> {
  showError(ui.fileError, null);
  hideCard();
  const buffer = await file.arrayBuffer();
  const format = detectFormat(file.name, buffer);
  if (!format) return failLoad("errorUnknownFormat");
  let found;
  try {
    found = findSplits(readActivity(format, buffer));
  } catch (error) {
    if (error instanceof ParseError) return failLoad("errorReadFailed", error.message);
    throw error;
  }
  if (!found) return failLoad("errorNoRace");

  const seconds = durations(found.segments);
  state.start = found.segments[0]?.start ?? 0;
  state.method = found.method === "laps" ? "splitsFromLaps" : "splitsFromPace";
  buildSplitRows(seconds);
  ui.splitsUnsure.hidden = found.confident;
  ui.target.value = formatDuration(suggestedTarget(seconds.reduce((a, b) => a + b, 0)));
  showError(ui.splitsError, null);
  showError(ui.planError, null);
  ui.splits.hidden = false;
  ui.plan.hidden = false;
  applyTexts();
  updateFinish();
}

function failLoad(key: MessageKey, reason = ""): void {
  showError(ui.fileError, key, reason);
  ui.splits.hidden = true;
  ui.plan.hidden = true;
}

// The card

function hideCard(): void {
  ui.card.hidden = true;
  if (state.cardUrl) URL.revokeObjectURL(state.cardUrl);
  state.cardUrl = null;
}

function makeCard(): void {
  const { seconds, invalid } = readDurations();
  if (invalid.length > 0) {
    showError(ui.splitsError, "errorDuration");
    splitInputs()[invalid[0] as number]?.focus();
    return;
  }
  showError(ui.splitsError, null);

  const result = planFromInputs({
    target: ui.target.value,
    runSharePercent: ui.runShare.valueAsNumber,
    runFadePercent: ui.runFade.valueAsNumber,
    stationWeights: [...ui.weightList.querySelectorAll<HTMLInputElement>("input")].map((input) => input.valueAsNumber),
  });
  if ("error" in result) {
    showError(ui.planError, result.error);
    (result.error === "errorTarget" ? ui.target : ui.runShare).focus();
    return;
  }
  showError(ui.planError, null);

  const segments = segmentsFromDurations(state.start, seconds as number[]);
  const canvas = renderCard(cardModel(segments, result.plan), state.language);
  canvas.toBlob((blob) => {
    if (!blob) return;
    hideCard();
    state.cardUrl = URL.createObjectURL(blob);
    ui.cardImage.src = state.cardUrl;
    ui.save.href = state.cardUrl;
    ui.card.hidden = false;
    ui.card.scrollIntoView({ behavior: "smooth", block: "start" });
  }, "image/png");
}

// Wiring

ui.language.addEventListener("change", () => {
  state.language = LANGUAGES.find((language) => language === ui.language.value) ?? "en";
  try {
    localStorage.setItem(LANGUAGE_KEY, state.language);
  } catch {
    // Not saved; the choice still applies now.
  }
  applyTexts();
  if (!ui.card.hidden) makeCard();
});

ui.file.addEventListener("change", () => {
  const file = ui.file.files?.[0];
  if (file) void loadFile(file);
});

ui.make.addEventListener("click", makeCard);
for (const input of [ui.target, ui.runShare, ui.runFade]) input.addEventListener("input", hideCard);
ui.weightList.addEventListener("input", hideCard);

buildWeightRows();
applyTexts();
