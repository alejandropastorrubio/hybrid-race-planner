// The training section of the page: choose the weak points, make the plan and
// tick the sessions. What a plan holds is in src/training.ts, and its words in
// src/training-text.ts.

import { t, type MessageKey } from "./i18n";
import {
  ALL_FOCUSES,
  MAX_FOCUSES,
  RUNS,
  SESSIONS_PER_WEEK,
  WEEKS,
  makeTraining,
  newTraining,
  nextSession,
  parseCount,
  readTraining,
  shareFaster,
  suggestFocuses,
  writeTraining,
  type Focus,
  type SessionsPerWeek,
} from "./training";
import { WEEK_THEMES, focusName, sessionLines, sessionTitle, tipLines, type TrainingWords } from "./training-text";

/** What the section needs from the page. */
export interface TrainingPage {
  /** The language and the names of the stations as they are now. */
  words(): TrainingWords;
  /** The 16 times on the page, null where one is missing. Null without a race. */
  seconds(): Array<number | null> | null;
  /** True while the race on the page is the invented one: its times are not the user's. */
  invented(): boolean;
  /** The plan that the browser keeps, as text. */
  load(): string | null;
  /** Keeps the plan, or forgets it with null. */
  save(text: string | null): void;
  showError(node: HTMLElement, key: MessageKey | null): void;
}

export interface TrainingSection {
  /** The language or a name of a station changed. */
  applyTexts(): void;
  /** The times of the race changed. */
  timesChanged(): void;
  /** Another race is on the page, so the places typed for the last one are no longer right. */
  raceLoaded(): void;
}

function find<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}.`);
  return found as T;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function startTraining(page: TrainingPage): TrainingSection {
  const ui = {
    section: find("training"),
    intro: find("training-intro"),
    plan: find("training-plan"),
    planFor: find("training-for"),
    progress: find("training-progress"),
    next: find("next-session"),
    nextWeek: find("next-week"),
    nextTitle: find("next-title"),
    nextLines: find("next-lines"),
    markDone: find<HTMLButtonElement>("mark-done"),
    finished: find("training-finished"),
    status: find("training-status"),
    weeks: find("training-weeks"),
    tips: find("training-tips"),
    tipList: find("tip-list"),
    setup: find<HTMLDetailsElement>("training-setup"),
    again: find("training-again"),
    total: find<HTMLInputElement>("places-total"),
    places: find("place-list"),
    placesError: find("places-error"),
    reason: find("focus-reason"),
    focuses: find("focus-list"),
    perWeek: find<HTMLSelectElement>("per-week"),
    error: find("training-error"),
    make: find<HTMLButtonElement>("make-training"),
    remove: find<HTMLButtonElement>("remove-training"),
  };

  let training = readTraining(page.load());
  /** False while the marks follow the numbers. True once the user changes one. */
  let chosen = false;

  // The form

  const placeInputs: HTMLInputElement[] = [];
  const placeShares: HTMLElement[] = [];
  const focusInputs: HTMLInputElement[] = [];

  for (const focus of ALL_FOCUSES) {
    const place = document.createElement("input");
    place.id = `place-${focus}`;
    place.type = "text";
    place.inputMode = "numeric";
    place.autocomplete = "off";
    place.setAttribute("aria-describedby", `faster-${focus} places-error`);
    const label = make("label");
    label.htmlFor = place.id;
    const share = make("span", "", "note");
    share.id = `faster-${focus}`;
    const text = make("div");
    text.append(label, share);
    const line = make("li");
    line.append(text, place);
    ui.places.append(line);
    placeInputs.push(place);
    placeShares.push(share);

    const mark = document.createElement("input");
    mark.id = `focus-${focus}`;
    mark.type = "checkbox";
    const choice = make("label", "", "choice");
    choice.append(mark, make("span"));
    const item = make("li");
    item.append(choice);
    ui.focuses.append(item);
    focusInputs.push(mark);
  }
  for (const n of SESSIONS_PER_WEEK) ui.perWeek.append(new Option(String(n), String(n), n === 3, n === 3));

  /** The part of the others who were faster, for each focus. */
  function shares(): Array<number | null> {
    const athletes = parseCount(ui.total.value);
    return placeInputs.map((input) => shareFaster(parseCount(input.value), athletes));
  }

  /** Writes what the places say, and marks the weak points until the user does it. */
  function followNumbers(): void {
    const { language } = page.words();
    const faster = shares();
    faster.forEach((share, i) => {
      placeShares[i]!.textContent = share === null ? "" : t(language, "placeFaster", { percent: Math.round(100 * share) });
    });
    const { focuses, reason, fade } = suggestFocuses(faster, page.seconds());
    if (!chosen) focusInputs.forEach((input, focus) => (input.checked = focuses.includes(focus)));
    // With a mark of the user's own, the text about the numbers no longer explains the marks.
    const key: MessageKey = chosen || reason === "none" ? "focusByHand" : reason === "places" ? "focusByPlaces" : "focusByFade";
    ui.reason.textContent = t(language, key, { percent: Math.round(100 * (fade ?? 0)) });
    ui.reason.hidden = chosen && reason === "places";
    limitFocuses();
  }

  function marked(): Focus[] {
    return ALL_FOCUSES.filter((focus) => focusInputs[focus]!.checked);
  }

  function limitFocuses(): void {
    const full = marked().length >= MAX_FOCUSES;
    for (const input of focusInputs) input.disabled = full && !input.checked;
  }

  /** Says which places cannot be right. Called when the user leaves a field, not at every key. */
  function checkPlaces(): void {
    const faster = shares();
    const wrong = placeInputs.filter((input, i) => input.value.trim() !== "" && faster[i] === null);
    for (const input of placeInputs) input.removeAttribute("aria-invalid");
    for (const input of wrong) input.setAttribute("aria-invalid", "true");
    page.showError(ui.placesError, wrong.length > 0 ? "errorPlaces" : null);
  }

  // The plan

  function keep(): void {
    page.save(training && writeTraining(training));
  }

  /** At the top while a plan is waiting and there is no race, so that the next session is the first thing in sight. */
  function putInPlace(): void {
    const main = ui.section.parentElement!;
    const first = training !== null && page.seconds() === null;
    if (first && main.firstElementChild !== ui.section) main.prepend(ui.section);
    if (!first && main.lastElementChild !== ui.section) main.append(ui.section);
  }

  function showPlan(): void {
    ui.plan.hidden = training === null;
    ui.intro.hidden = training !== null;
    ui.again.hidden = training === null;
    ui.remove.hidden = training === null;
    putInPlace();
    if (!training) {
      ui.setup.open = true;
      return;
    }
    const words = page.words();
    const { language } = words;
    const { focuses, perWeek, raceSeconds, done } = training;
    const sessions = makeTraining(focuses, perWeek);
    const next = nextSession(training);
    ui.planFor.textContent = t(language, "trainingFor", { focuses: focuses.map((focus) => focusName(words, focus)).join(", ") });
    ui.progress.textContent = t(language, "trainingProgress", { done: done.filter(Boolean).length, total: done.length });

    ui.next.hidden = next === null;
    ui.finished.hidden = next !== null;
    if (next !== null) {
      const session = sessions[next]!;
      ui.nextWeek.textContent = t(language, "nextSession", { week: session.week });
      ui.nextTitle.textContent = sessionTitle(words, session);
      ui.nextLines.replaceChildren(...sessionLines(words, session, raceSeconds).map((line) => make("li", line)));
    }

    const open = new Set([...ui.weeks.querySelectorAll("details")].flatMap((week, i) => (week.open ? [i] : [])));
    ui.weeks.replaceChildren(
      ...Array.from({ length: WEEKS }, (_, w) => {
        const week = make("details");
        week.open = open.has(w);
        week.append(make("summary", t(language, "weekTitle", { n: w + 1, theme: t(language, WEEK_THEMES[w]!) })));
        sessions.forEach((session, i) => {
          if (session.week !== w + 1) return;
          const tick = document.createElement("input");
          tick.type = "checkbox";
          tick.id = `session-${i}`;
          tick.checked = done[i]!;
          tick.addEventListener("change", () => setDone(i, tick.checked));
          const label = make("label", "", "choice");
          label.append(tick, make("span", sessionTitle(words, session), "total"));
          const lines = make("ul");
          lines.append(...sessionLines(words, session, raceSeconds).map((line) => make("li", line)));
          week.append(label, lines);
        });
        return week;
      }),
    );

    const tips = tipLines(words, focuses);
    ui.tips.hidden = tips.length === 0;
    ui.tipList.replaceChildren(
      ...tips.flatMap(({ name, tip, swap }) => [make("dt", name), make("dd", tip), ...(swap ? [make("dd", swap, "note")] : [])]),
    );
  }

  function setDone(session: number, done: boolean): void {
    if (!training) return;
    training = { ...training, done: training.done.map((was, i) => (i === session ? done : was)) };
    keep();
    const focused = document.activeElement?.id;
    showPlan();
    // The ticks were drawn again: the keyboard goes on from the same one.
    if (focused?.startsWith("session-")) document.getElementById(focused)?.focus();
  }

  /** Asks before it throws away sessions that are done. */
  function mayReplace(): boolean {
    const done = training?.done.filter(Boolean).length ?? 0;
    return done === 0 || window.confirm(t(page.words().language, "confirmTraining", { done }));
  }

  ui.markDone.addEventListener("click", () => {
    const now = training && nextSession(training);
    if (now === null || !training) return;
    setDone(now, true);
    const words = page.words();
    const next = nextSession(training);
    ui.status.textContent =
      next === null
        ? t(words.language, "trainingFinished")
        : t(words.language, "sessionIsDone", { session: sessionTitle(words, makeTraining(training.focuses, training.perWeek)[next]!) });
    // The button goes away with the last session, and the focus would go with it.
    if (next === null) ui.weeks.querySelector("summary")?.focus();
  });

  ui.make.addEventListener("click", () => {
    const focuses = marked();
    page.showError(ui.error, focuses.length === 0 ? "errorFocus" : null);
    if (focuses.length === 0) {
      focusInputs[RUNS]!.focus();
      return;
    }
    if (!mayReplace()) return;
    training = newTraining(focuses, Number(ui.perWeek.value) as SessionsPerWeek, page.invented() ? null : page.seconds());
    keep();
    ui.weeks.replaceChildren();
    ui.status.textContent = "";
    ui.setup.open = false;
    showPlan();
    ui.nextWeek.focus({ preventScroll: true });
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    ui.section.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  });

  ui.remove.addEventListener("click", () => {
    if (!mayReplace()) return;
    training = null;
    keep();
    showPlan();
    ui.make.focus();
  });

  for (const input of [ui.total, ...placeInputs]) {
    input.addEventListener("input", () => {
      for (const place of placeInputs) place.removeAttribute("aria-invalid");
      page.showError(ui.placesError, null);
      followNumbers();
    });
    input.addEventListener("change", checkPlaces);
  }
  for (const input of focusInputs) {
    input.addEventListener("change", () => {
      chosen = true;
      page.showError(ui.error, null);
      followNumbers();
    });
  }

  // A plan that waits is what the user came for: the form to make another stays closed.
  ui.setup.open = training === null;

  return {
    applyTexts() {
      const words = page.words();
      for (const focus of ALL_FOCUSES) {
        placeInputs[focus]!.labels![0]!.textContent = focus === RUNS ? t(words.language, "placesRuns") : focusName(words, focus);
        focusInputs[focus]!.nextElementSibling!.textContent = focusName(words, focus);
      }
      ui.status.textContent = "";
      followNumbers();
      showPlan();
    },
    timesChanged() {
      followNumbers();
      putInPlace();
    },
    raceLoaded() {
      chosen = false;
      for (const input of [ui.total, ...placeInputs]) {
        input.value = "";
        input.removeAttribute("aria-invalid");
      }
      page.showError(ui.placesError, null);
      page.showError(ui.error, null);
    },
  };
}
