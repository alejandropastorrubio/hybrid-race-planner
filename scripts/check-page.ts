// Checks the built page end to end in headless Chrome: loads synthetic watch
// files, makes the card, and fails if any request goes anywhere after the
// page has loaded, or anywhere outside the page's own server.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/check-page.ts [--chrome /usr/bin/google-chrome] [--screenshots dir]
//
// It is not part of npm test, which needs no browser. CI runs it after the build.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Cdp, openPage, serve, served, setFile, startChrome, typeInto, uncaught } from "./browser.ts";
import { checkOffline } from "./check-offline.ts";

const { values: options } = parseArgs({
  options: {
    chrome: { type: "string", default: "google-chrome" },
    screenshots: { type: "string" },
  },
});

const fixtures = resolve(import.meta.dirname, "..", "tests", "fixtures");

/** The invented race, the only file the page may ask for after it has loaded. */
const EXAMPLE = "/example-race.xml";
/** What Chrome asks for by itself, when it likes: the icon, and what it needs to open the page without a connection. */
const BY_THE_BROWSER = ["/icon.svg", "/manifest.webmanifest", "/sw.js"];

interface Case {
  /** Path under tests/fixtures, or only a name when `content` is given. */
  file: string;
  /** "card", or the key of the error the page must show. */
  expect: "card" | "errorUnknownFormat" | "errorFileIncomplete" | "errorFileOpen";
  /** The file's text when it is not one of the committed fixtures. */
  content?: string;
  /** Type the 16 times instead of using the ones found. */
  byHand?: boolean;
  /** What the page must say about the file, in each language. */
  says?: Record<"es" | "ca" | "en", string[]>;
}

/** Half an hour with the watch on: heart rate only, no laps pressed and no distance. */
const NO_RACE = `<?xml version="1.0"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Other"><Id>2026-03-01T09:00:00Z</Id>
<Lap StartTime="2026-03-01T09:00:00Z"><TotalTimeSeconds>1800</TotalTimeSeconds><Track>${Array.from({ length: 361 }, (_, i) => {
  const time = new Date(Date.UTC(2026, 2, 1, 9) + i * 5000).toISOString();
  return `<Trackpoint><Time>${time}</Time><HeartRateBpm><Value>${120 + (i % 30)}</Value></HeartRateBpm></Trackpoint>`;
}).join("\n")}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;

const NO_LAPS_NO_DISTANCE = {
  es: ["El reloj no guardó vueltas.", "El reloj no guardó la distancia.", "elige en el reloj un modo que guarde vueltas"],
  ca: ["El rellotge no va desar voltes.", "El rellotge no va desar la distància.", "tria al rellotge un mode que desi voltes"],
  en: ["The watch recorded no laps.", "The watch recorded no distance.", "choose a mode on the watch that saves laps"],
};

const GPX_WITHOUT_LAPS = {
  es: ["Un archivo GPX no guarda las vueltas", "FIT o TCX"],
  ca: ["Un fitxer GPX no desa les voltes", "FIT o TCX"],
  en: ["A GPX file does not keep the laps", "FIT or TCX"],
};

const CASES: Case[] = [
  { file: "synthetic/race-fast.laps.tcx", expect: "card" },
  { file: "synthetic/race-steady.nolaps.tcx", expect: "card" },
  { file: "synthetic/simulation.gpx", expect: "card", says: GPX_WITHOUT_LAPS },
  { file: "hiit/hiit-every-press.fit", expect: "card", says: NO_LAPS_NO_DISTANCE },
  { file: "hiit/hiit-missed-and-extra.fit", expect: "card", byHand: true, says: NO_LAPS_NO_DISTANCE },
  { file: "no-race.tcx", content: NO_RACE, expect: "card", byHand: true, says: NO_LAPS_NO_DISTANCE },
  { file: "synthetic/race-fast.truth.json", expect: "errorUnknownFormat" },
  {
    file: "cut-short.tcx",
    content: NO_RACE.slice(0, 2000),
    expect: "errorFileIncomplete",
    says: {
      es: ["Este archivo TCX está incompleto."],
      ca: ["Aquest fitxer TCX està incomplet."],
      en: ["This TCX file is cut short."],
    },
  },
];

const uploads = mkdtempSync(join(tmpdir(), "check-page-files-"));
function pathOf(test: Case): string {
  if (test.content === undefined) return join(fixtures, test.file);
  const path = join(uploads, test.file);
  writeFileSync(path, test.content);
  return path;
}

async function checkCase(port: number, origin: string, test: Case): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const loaded = page.events.length;
  await setFile(page, pathOf(test));
  const shownName = async (when: string) => {
    const name = await page.evaluate<string>("document.getElementById('file-name').textContent");
    if (name !== basename(test.file)) problems.push(`${when}, the page shows the file name "${name}"`);
  };

  if (test.expect === "card") {
    await page.waitFor("!document.getElementById('splits').hidden", "the splits");
    const rows = await page.evaluate<number>("document.querySelectorAll('#split-list input').length");
    if (rows !== 16) problems.push(`${rows} split rows instead of 16`);
    await shownName("after loading");
    for (const [language, texts] of Object.entries(test.says ?? {})) {
      await page.evaluate(typeInto("#language", language, "change"));
      const shown = await page.evaluate<string>("document.getElementById('splits').innerText");
      for (const text of texts) if (!shown.includes(text)) problems.push(`in ${language}, the page does not say "${text}"`);
    }
    const basis = () => page.evaluate<string>("document.getElementById('plan-basis').dataset.i18n");
    const found = await page.evaluate<boolean>("[...document.querySelectorAll('#split-list input')].every((e) => e.value !== '')");
    if ((await basis()) !== (found ? "planFromRace" : "planEqual")) problems.push(`the page explains the plan with ${await basis()}`);
    if (test.byHand) {
      const before = await page.evaluate<string[]>("[...document.querySelectorAll('#split-list input')].map((e) => e.value)");
      // Without the times there is no card, only a message on the first empty one.
      if (before.includes("")) {
        await page.evaluate("document.getElementById('make').click()");
        const focused = await page.evaluate<string>("document.activeElement.id");
        if (focused !== `split-${before.indexOf("")}`) problems.push(`focus on ${focused} instead of the first empty time`);
      }
      for (let i = 0; i < 16; i++) await page.evaluate(typeInto(`#split-${i}`, i % 2 === 0 ? "4:50" : "4:10"));
      const finish = await page.evaluate<string>("document.getElementById('finish').value");
      if (finish !== "1:12:00") problems.push(`finish time ${finish} instead of 1:12:00`);
      const target = await page.evaluate<string>("document.getElementById('target').value");
      if (target !== "1:12:00") problems.push(`target ${target} instead of 1:12:00`);
    }
    // With the finish time of the race as the target, each station gets its own time back.
    if ((await basis()) !== "planFromRace") problems.push(`with 16 times, the page explains the plan with ${await basis()}`);
    await page.evaluate(typeInto("#target", await page.evaluate<string>("document.getElementById('finish').value")));
    const stations = await page.evaluate<{ times: string; targets: string }>(
      `(() => {
        const times = [...document.querySelectorAll("#split-list input")].filter((_, i) => i % 2 === 1).map((e) => e.value);
        const targets = [...document.querySelectorAll("#target-rows .target:last-child")].map((e) => e.textContent);
        return { times: times.join(" "), targets: targets.join(" ") };
      })()`,
    );
    if (stations.times !== stations.targets) problems.push(`stations of ${stations.times} get the targets ${stations.targets}`);
    // The targets on the page add up to the target time, and follow it.
    for (const [typed, seconds] of [["1:10:07", 4207], ["1:15:00", 4500]] as const) {
      await page.evaluate(typeInto("#target", typed));
      const targets = await page.evaluate<string[]>("[...document.querySelectorAll('#target-rows .target')].map((e) => e.textContent)");
      const sum = targets.reduce((total, text) => total + Number(text.split(":")[0]) * 60 + Number(text.split(":")[1]), 0);
      if (targets.length !== 16 || sum !== seconds) problems.push(`${targets.length} targets that add up to ${sum} s instead of ${seconds} s`);
    }
    await page.evaluate("document.getElementById('make').click()");
    await page.waitFor(
      "!document.getElementById('card').hidden && document.getElementById('card-image').naturalWidth === 1080",
      "the card",
    );
    // Switching language redraws the card in the new language.
    await page.evaluate(typeInto("#language", "ca", "change"));
    await page.waitFor(
      "!document.getElementById('card').hidden && document.getElementById('card-image').alt.startsWith('Targeta amb')",
      "the card in Catalan",
    );
    await shownName("after changing the language");
    const status = await page.evaluate<string>("document.getElementById('file-status').textContent");
    if (status !== "") problems.push(`after changing the language, the status still says "${status}"`);
    const width = await page.evaluate<number>("document.documentElement.scrollWidth");
    if (width > 375) problems.push(`the page is ${width} px wide at 375 px`);
  } else {
    await page.waitFor("document.getElementById('file-error').textContent.length > 0", "the error");
    const key = await page.evaluate<string>("document.getElementById('file-error').dataset.key");
    if (key !== test.expect) problems.push(`error ${key} instead of ${test.expect}`);
    await shownName("after the error");
    for (const [language, texts] of Object.entries(test.says ?? {})) {
      await page.evaluate(typeInto("#language", language, "change"));
      const shown = await page.evaluate<string>("document.getElementById('file-error').innerText");
      for (const text of texts) if (!shown.includes(text)) problems.push(`in ${language}, the error does not say "${text}"`);
    }
  }

  if (options.screenshots) await screenshot(page, basename(test.file));

  problems.push(...(await requestProblems(page, origin, loaded)));
  page.close();
  return problems;
}

/** Requests that should not happen: outside the site, or after the page loaded unless `allowed`. */
async function requestProblems(page: Cdp, origin: string, loaded: number, allowed: string[] = []): Promise<string[]> {
  const problems: string[] = [];
  const requests = page.events
    .map((event, i) => ({ i, event }))
    .filter(({ event }) => event.method === "Network.requestWillBeSent")
    .map(({ i, event }) => ({ i, url: String((event.params.request as { url: string }).url) }));
  for (const { i, url } of requests) {
    if (url.startsWith("blob:") || url.startsWith("data:")) continue;
    if (!url.startsWith(origin)) problems.push(`request outside the site: ${url}`);
    if (i >= loaded && ![...BY_THE_BROWSER, ...allowed].some((path) => url === origin + path)) problems.push(`request after the page loaded: ${url}`);
  }
  for (const blocked of await page.evaluate<string[]>("window.__blocked")) {
    problems.push(`request blocked by the content security policy: ${blocked}`);
  }
  return problems;
}

/** What the content security policy may allow: the site itself, what the page makes in memory, and styles in the page. */
const OWN_SOURCES = ["'self'", "'none'", "'unsafe-inline'", "blob:", "data:"];

/**
 * The page cannot reach another site even if its code tries: its policy names
 * no other place, and Chrome applies it. The address for the attempt is a port
 * of this machine where nobody listens.
 */
async function checkPolicy(port: number, origin: string): Promise<string[]> {
  const page = await openPage(port, origin);
  const policy = await page.evaluate<string>("document.querySelector('meta[http-equiv=\"Content-Security-Policy\" i]')?.content ?? ''");
  const blocked = await page.evaluate<string[]>(`(async () => {
    const other = "https://127.0.0.1:9/";
    await fetch(other).catch(() => {});
    await new Promise((done) => { const image = new Image(); image.onload = image.onerror = done; image.src = other + "a.png"; });
    return window.__blocked;
  })()`);
  page.close();
  const sources = policy.split(";").flatMap((directive) => directive.trim().split(/\s+/).slice(1));
  return [
    ...sources.filter((source) => !OWN_SOURCES.includes(source)).map((source) => `the content security policy allows ${source}`),
    ...["connect-src", "img-src"].filter((rule) => !blocked.some((line) => line.endsWith(`(${rule})`))).map((rule) => `the content security policy lets a request out: ${rule}`),
  ];
}

const EXAMPLE_NOTE = {
  es: "Esta carrera es inventada",
  ca: "Aquesta cursa és inventada",
  en: "This race is invented",
};

/**
 * One tap on the invented race goes to the splits and the plan, the page says
 * that it is not real, and a file of the user replaces it.
 */
async function checkExample(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const loaded = page.events.length;
  const visible = (id: string) => page.evaluate<boolean>(`document.getElementById("${id}").checkVisibility()`);
  const times = () => page.evaluate<string>("[...document.querySelectorAll('#split-list input')].map((e) => e.value).join(' ')");
  const own = join(fixtures, "synthetic/race-steady.nolaps.tcx");

  // The user's own file first, so that the example has something to replace.
  await setFile(page, own);
  await page.waitFor("!document.getElementById('splits').hidden", "the splits of the file");
  if (await visible("example-note")) problems.push("the page calls the user's own file invented");
  const ownTimes = await times();

  await page.evaluate("document.getElementById('example').click()");
  await page.waitFor("!document.getElementById('example-note').hidden", "the invented race");
  const exampleTimes = await times();
  if (exampleTimes === ownTimes || !/^(\d+:\d\d ?){16}$/.test(exampleTimes)) problems.push(`the times of the invented race are "${exampleTimes}"`);
  const targets = await page.evaluate<number>("document.querySelectorAll('#target-rows .target').length");
  if (targets !== 16 || !(await visible("targets"))) problems.push(`the invented race shows ${targets} targets instead of 16`);
  for (const [language, text] of Object.entries(EXAMPLE_NOTE)) {
    await page.evaluate(typeInto("#language", language, "change"));
    const shown = await page.evaluate<string>("document.getElementById('splits').innerText");
    if (!shown.includes(text)) problems.push(`in ${language}, the page does not say "${text}"`);
  }
  problems.push(...(await glanceProblems(page)));
  if (options.screenshots) {
    await screenshot(page, "example");
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await screenshot(page, "example-dark");
    await page.send("Emulation.setEmulatedMedia", { features: [] });
  }
  await page.evaluate("document.getElementById('make').click()");
  await page.waitFor("!document.getElementById('card').hidden", "the card of the invented race");

  // The same file again: the browser only tells the page if the field was emptied.
  await setFile(page, own);
  await page.waitFor("document.getElementById('example-note').hidden", "the user's file to replace the invented race");
  if ((await times()) !== ownTimes) problems.push("the user's file does not replace the times of the invented race");
  if (await visible("card")) problems.push("the card of the invented race is still there");

  problems.push(...(await requestProblems(page, origin, loaded, [EXAMPLE])));

  // Without a connection the page says so, and a file still works.
  await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.evaluate("document.getElementById('example').click()");
  await page.waitFor("document.getElementById('file-error').dataset.key === 'errorExample'", "the error without a connection");
  if ((await times()) !== ownTimes || !(await visible("splits"))) problems.push("the invented race that does not load takes the user's race away");
  const name = await page.evaluate<string>("document.getElementById('file-name').textContent");
  if (name !== basename(own)) problems.push(`without the invented race, the page shows the file name "${name}"`);
  await setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"));
  await page.waitFor("document.getElementById('file-status').textContent !== ''", "the file without a connection");
  if ((await page.evaluate<string>("document.getElementById('file-error').textContent")) !== "") problems.push("the error stays after loading a file");
  if ((await times()) === ownTimes) problems.push("without a connection, a file does not replace the race");
  page.close();
  return problems;
}

const RACE_KEPT = {
  es: "La carrera de abajo no ha cambiado.",
  ca: "La cursa de sota no ha canviat.",
  en: "The race below has not changed.",
};

/**
 * A load that fails says why and leaves the race on the page alone: its times,
 * what the user corrected, its plan and its card. Without a race there is only the error.
 */
async function checkFailedLoads(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const unreadable = pathOf({ file: "moved.tcx", content: NO_RACE, expect: "errorFileOpen" });
  const failures: Array<[what: string, key: string, load: () => Promise<unknown>]> = [
    ["a file of another kind", "errorUnknownFormat", () => setFile(page, join(fixtures, "synthetic/race-fast.truth.json"))],
    ["a file cut short", "errorFileIncomplete", () => setFile(page, pathOf({ file: "half.tcx", content: NO_RACE.slice(0, 2000), expect: "errorFileIncomplete" }))],
    [
      "a file that the phone cannot open",
      "errorFileOpen",
      async () => {
        await page.evaluate("window.__read = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'))");
        await setFile(page, unreadable);
      },
    ],
    ["the invented race without a connection", "errorExample", () => page.evaluate("window.fetch = () => Promise.reject(new TypeError()); document.getElementById('example').click()")],
  ];
  const fail = async ([what, key, load]: (typeof failures)[number]) => {
    await load();
    await page.waitFor(`document.getElementById("file-error").dataset.key === "${key}"`, `the error of ${what}`);
    await page.evaluate("if (window.__read) { Blob.prototype.arrayBuffer = window.__read; delete window.__read; }");
  };
  /** Everything that belongs to the race: each field, each text and picture, and what is open or hidden. */
  const race = () =>
    page.evaluate<string>(`JSON.stringify([...document.querySelectorAll("#splits, #plan, #card, #example-card")].map((part) => [
      part.hidden, part.inert, part.innerText, [...part.querySelectorAll("input")].map((e) => e.value),
      [...part.querySelectorAll("img, a")].map((e) => e.src ?? e.href), [...part.querySelectorAll("details")].map((e) => e.open)]))`);
  const error = () => page.evaluate<string>("document.getElementById('file-error').textContent");

  await page.evaluate(typeInto("#language", "en", "change"));
  const empty = await race();
  for (const failure of failures) {
    await fail(failure);
    if ((await race()) !== empty) problems.push(`with no race, ${failure[0]} changes the page`);
    if ((await error()).includes(RACE_KEPT.en)) problems.push(`with no race, ${failure[0]} says that the race has not changed`);
  }

  // The invented race first and then a file, each with a corrected time and a plan of the user's own.
  for (const [what, load] of [
    ["the invented race", () => page.evaluate("document.getElementById('example').click()")],
    ["a file", () => setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"))],
  ] as const) {
    await page.send("Page.reload");
    await page.waitFor("document.readyState === 'complete' && document.getElementById('splits')?.hidden", "the page to load again");
    await load();
    await page.waitFor("!document.getElementById('splits').hidden", what);
    for (const [field, value] of [["#split-3", "9:30"], ["#target", "1:02:03"], ["#weight-5", "2.5"], ["#name-7", "Sandbag"]] as const) {
      await page.evaluate(typeInto(field, value));
    }
    for (const width of [375, 1280]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 812, deviceScaleFactor: 1, mobile: width < 600 });
      await page.evaluate("document.getElementById('make').click()");
      await page.waitFor("!document.getElementById('card').hidden", "the card");
      // On a wide screen the card is drawn again a moment after the last change.
      await sleep(200);
      const before = await race();
      for (const failure of failures) {
        await fail(failure);
        if ((await race()) !== before) problems.push(`${failure[0]} changes ${what} at ${width} px`);
        if (!(await error()).endsWith(` ${RACE_KEPT.en}`)) problems.push(`with ${what} on the page, ${failure[0]} says "${await error()}"`);
      }
    }
    for (const [language, text] of Object.entries(RACE_KEPT)) {
      await page.evaluate(typeInto("#language", language, "change"));
      if (!(await error()).endsWith(` ${text}`)) problems.push(`in ${language}, the error says "${await error()}"`);
    }
    await page.evaluate(typeInto("#language", "en", "change"));
  }

  // A file that loses its turn to the invented race, which then fails, does not leave its name over the race.
  await page.evaluate("window.__read = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = () => new Promise(() => {})");
  await setFile(page, unreadable);
  await fail(failures[3]!);
  const name = await page.evaluate<string>("document.getElementById('file-name').textContent");
  if (name !== "race-fast.laps.tcx") problems.push(`over the race of a file, the page shows the file name "${name}"`);

  // A good file still takes the place of the race, and its error goes.
  await page.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await page.evaluate("document.getElementById('make').click()");
  await fail(failures[1]!);
  await setFile(page, join(fixtures, "synthetic/race-steady.laps.tcx"));
  await page.waitFor("document.getElementById('file-status').textContent !== ''", "the next file");
  if ((await error()) !== "") problems.push(`after a good file, the page still says "${await error()}"`);
  if ((await page.evaluate<string>("document.getElementById('split-3').value")) === "9:30") problems.push("a good file does not replace the race");
  if (!(await page.evaluate<boolean>("document.getElementById('card').hidden"))) problems.push("the card of the last race stays with a new one");

  // The same file, once the phone has it: this time it loads.
  await fail(failures[2]!);
  await setFile(page, unreadable);
  await page.waitFor("document.getElementById('file-status').textContent !== ''", "a file chosen again after an error");
  page.close();
  return problems;
}

/**
 * The settings of the plan follow the times of the race. One that the user
 * types stays as it is until another race is loaded.
 */
async function checkSettings(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const value = (id: string) => page.evaluate<string>(`document.getElementById("${id}").value`);
  const load = async (file: string) => {
    await setFile(page, join(fixtures, file));
    await page.waitFor(
      `document.getElementById("file-name").textContent === "${basename(file)}" && document.getElementById("file-status").textContent !== ""`,
      file,
    );
  };
  await load("synthetic/race-fast.laps.tcx");
  const first = [await value("run-share"), await value("weight-3"), await value("weight-5")];
  if (first.includes("50") || first.includes("1")) problems.push(`the plan starts with equal parts: ${first.join(", ")}`);

  await page.evaluate(typeInto("#weight-3", "2.5"));
  // The ninth row is run 5 and the tenth is station 5.
  await page.evaluate(typeInto("#split-9", "9:00"));
  if ((await value("weight-3")) !== "2.5") problems.push(`correcting a time changes a weight typed by the user to ${await value("weight-3")}`);
  if ((await value("weight-5")) === first[2]) problems.push("correcting the time of station 5 does not change its weight");
  if ((await value("run-share")) === first[0]) problems.push("correcting a time does not change the part for the runs");

  await load("synthetic/race-steady.laps.tcx");
  if ((await value("weight-3")) === "2.5") problems.push("another race keeps the weight typed for the first one");
  await load("synthetic/race-fast.laps.tcx");
  const again = [await value("run-share"), await value("weight-3"), await value("weight-5")];
  if (again.join() !== first.join()) problems.push(`the same file gives ${again.join(", ")} instead of ${first.join(", ")}`);
  page.close();
  return problems;
}

const USUAL_NAMES = {
  es: ["Remo", "Paseo del granjero"],
  ca: ["Rem", "Passeig del granger"],
  en: ["Rowing", "Farmers carry"],
};

/**
 * The stations have their usual names in every language. A name the user
 * changes shows in the times, the plan and the text of the card, and is still
 * there after opening the page again.
 */
async function checkNames(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const loaded = page.events.length;
  const texts = (selector: string) => page.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent)`);
  // Station 5 has the tenth row of the times and the fifth of the plan and the weights.
  const shown = async (place: string, five: string, six: string) => {
    const times = await texts("#split-list label");
    const plan = await texts("#target-rows .name");
    const weights = await texts("#weight-list label");
    if (times[9] !== five || times[11] !== six) problems.push(`${place}, the times call stations 5 and 6 "${times[9]}" and "${times[11]}"`);
    if (plan[4] !== five || plan[5] !== six) problems.push(`${place}, the plan calls stations 5 and 6 "${plan[4]}" and "${plan[5]}"`);
    if (!weights[4]?.startsWith(five) || !weights[5]?.startsWith(six)) problems.push(`${place}, the settings call them "${weights[4]}" and "${weights[5]}"`);
  };
  const load = async () => {
    await setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"));
    await page.waitFor("!document.getElementById('splits').hidden", "the splits");
  };

  await load();
  for (const [language, [five, six]] of Object.entries(USUAL_NAMES)) {
    await page.evaluate(typeInto("#language", language, "change"));
    await shown(`in ${language}`, five!, six!);
  }
  await page.evaluate(typeInto("#name-5", "  Air bike "));
  await shown("after a change", "Air bike", "Farmers carry");
  // Station 5 is now so slow that it is the weakest segment of the card.
  await page.evaluate(typeInto("#weight-5", "0.2"));
  await page.evaluate("document.getElementById('make').click()");
  await page.waitFor("!document.getElementById('card').hidden", "the card");
  const alt = await page.evaluate<string>("document.getElementById('card-image').alt");
  if (!alt.includes("Weakest: Air bike.")) problems.push(`the text of the card is "${alt}"`);
  // The widest name a user can type: one word of 22 wide letters, on a small phone.
  await page.evaluate("document.querySelectorAll('details').forEach((e) => { e.open = true; })");
  await page.evaluate(typeInto("#name-5", "W".repeat(22)));
  for (const width of [320, 375]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 812, deviceScaleFactor: 2, mobile: true });
    const needed = await page.evaluate<number>("document.documentElement.scrollWidth");
    if (needed > width) problems.push(`with a wide name, the page is ${needed} px wide at ${width} px`);
  }
  await page.evaluate(typeInto("#name-5", "Bike"));
  if (!(await page.evaluate<boolean>("document.getElementById('card').hidden"))) problems.push("a card with the old name is still there");
  problems.push(...(await requestProblems(page, origin, loaded)));

  const reload = async () => {
    await page.evaluate("window.__old = true");
    await page.send("Page.reload");
    await page.waitFor("!window.__old && document.readyState === 'complete'", "the page to load again");
    await load();
  };
  await reload();
  await shown("after loading the page again", "Bike", "Farmers carry");
  await page.evaluate(typeInto("#language", "ca", "change"));
  await shown("in Catalan after a change", "Bike", "Passeig del granger");
  if (options.screenshots) {
    await page.evaluate("document.querySelectorAll('details').forEach((e) => { e.open = true; })");
    await screenshot(page, "names");
  }
  await page.evaluate("document.getElementById('usual-names').click()");
  await reload();
  await shown("back to the usual names", "Rem", "Passeig del granger");
  page.close();
  return problems;
}

/** The race at a glance, on a page in English with a race that has heart rate: to scale, with its text, and in step with the times. */
async function glanceProblems(page: Cdp): Promise<string[]> {
  const problems: string[] = [];
  const read = () =>
    page.evaluate<{ old: boolean; label: string; pulse: string; lines: number; widths: number[]; heights: number[]; seconds: number[] }>(`(() => {
      const seconds = [...document.querySelectorAll("#split-list input")].map((e) => { const [m, s] = e.value.split(":").map(Number); return 60 * m + s; });
      const boxes = [...document.querySelectorAll("#glance rect")].map((e) => e.getBoundingClientRect());
      return {
        old: document.getElementById("glance").classList.contains("old"),
        label: document.querySelector("#glance [role=img]").getAttribute("aria-label"),
        pulse: document.getElementById("glance-pulse").innerText,
        lines: document.querySelectorAll("#glance polyline").length,
        widths: boxes.map((b) => b.width), heights: boxes.map((b) => b.height), seconds,
      };
    })()`);
  const check = (when: string, shown: Awaited<ReturnType<typeof read>>) => {
    const total = shown.seconds.reduce((a, b) => a + b, 0);
    const width = shown.widths.reduce((a, b) => a + b, 0);
    const off = shown.widths.findIndex((w, i) => Math.abs(w / width - shown.seconds[i]! / total) > 0.002);
    if (shown.widths.length !== 16 || off !== -1) problems.push(`${when}, piece ${off + 1} of ${shown.widths.length} of the bar is not to scale`);
    if (!shown.heights.every((h, i) => (i % 2 === 0 ? h < 0.7 * shown.heights[1]! : h === shown.heights[1]))) problems.push(`${when}, runs and stations have the wrong height`);
  };
  const first = await read();
  check("on loading", first);
  if (first.old || first.lines === 0) problems.push("the invented race has no heart rate line");
  if (!/^Heart rate: \d+ bpm on average, \d+ at most$/.test(first.pulse)) problems.push(`the text of the heart rate is "${first.pulse}"`);
  if (!/^The race to scale\. Runs with the transition: 38:10, 58% of the time\. Stations: 27:44\. Longest run: Run 8, 4:57\. Longest station: Wall balls, 4:41\.$/.test(first.label))
    problems.push(`the text of the picture is "${first.label}"`);
  // The race takes 1:05:54, so minute 60 is close to the end. 320 pixels are the narrowest phones.
  for (const width of [320, 375, 1280]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 812, deviceScaleFactor: 2, mobile: width < 600 });
    const labels = await page.evaluate<Array<{ text: string; left: number; right: number }>>(`(() => {
      const picture = document.querySelector("#glance [role=img]").getBoundingClientRect();
      return [...document.querySelectorAll("#glance .tick")].map((e) => {
        const box = e.getBoundingClientRect();
        return { text: e.textContent, left: box.left - picture.left, right: picture.right - box.right };
      });
    })()`);
    const shown = labels.map(({ text }) => text).join(", ");
    if (shown !== "0, 15 min, 30 min, 45 min, 60 min") problems.push(`at ${width} px, the minutes under the bar are ${shown}`);
    const picture = await page.evaluate<number>("document.querySelector('#glance [role=img]').getBoundingClientRect().width");
    labels.forEach(({ text, left, right }, i) => {
      if (left < -1 || right < -1) problems.push(`at ${width} px, "${text}" is cut`);
      const next = labels[i + 1];
      if (next && next.left < picture - right + 2) problems.push(`at ${width} px, "${text}" touches "${next.text}"`);
    });
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  const before = await page.evaluate<string>("document.getElementById('split-3').value");
  await page.evaluate(typeInto("#split-3", "7:"));
  if (!(await read()).old) problems.push("a half-typed time leaves the picture as if it were right");
  await page.evaluate(typeInto("#language", "es", "change"));
  const spanish = await read();
  if (!spanish.old || !spanish.label.startsWith("La carrera a escala") || !spanish.pulse.startsWith("Pulso"))
    problems.push(`with a half-typed time, the picture in Spanish says "${spanish.label}" and "${spanish.pulse}"`);
  await page.evaluate(typeInto("#language", "en", "change"));
  await page.evaluate(typeInto("#split-3", "9:30"));
  const edited = await read();
  check("after a correction", edited);
  if (edited.old || !edited.label.includes("Longest station: Sled push, 9:30.")) problems.push(`after a correction, the text of the picture is "${edited.label}"`);
  await page.evaluate(typeInto("#split-3", before));
  return problems;
}

/** The button that shares the card: only where the browser can share files, and without a request. */
async function checkShare(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  // Chrome on a computer without a share sheet, one that shares only links, and one that shares files.
  for (const [what, canShare, expected] of [
    ["no sharing", null, false],
    ["links only", "() => false", false],
    ["files", "(data) => data.files.length === 1 && data.files[0].type === 'image/png'", true],
  ] as const) {
    const page = await openPage(port, origin);
    const loaded = page.events.length;
    await page.evaluate(
      canShare === null
        ? "delete Navigator.prototype.share; delete Navigator.prototype.canShare"
        : `window.shared = []; window.answer = null;
           Object.defineProperty(navigator, "canShare", { value: ${canShare} });
           Object.defineProperty(navigator, "share", { value: async (data) => {
             const image = await createImageBitmap(data.files[0]);
             window.shared.push([Object.keys(data).join(), data.files[0].name, image.width, image.height].join(" "));
             if (window.answer) throw new DOMException("no", window.answer);
           } })`,
    );
    await page.evaluate(typeInto("#language", "en", "change"));
    await setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"));
    await page.waitFor("!document.getElementById('splits').hidden", "the splits");
    await page.evaluate("document.getElementById('make').click()");
    await page.waitFor("!document.getElementById('card').hidden", "the card");
    const shown = await page.evaluate<boolean>("document.getElementById('share').checkVisibility()");
    if (shown !== expected) problems.push(`with ${what}, the share button is ${shown ? "shown" : "hidden"}`);
    if (expected) {
      const error = () => page.evaluate<string>("document.getElementById('share-error').textContent");
      const tap = async (answer: string | null, times: number) => {
        await page.evaluate(`window.answer = ${JSON.stringify(answer)}; document.getElementById('share').click()`);
        await page.waitFor(`window.shared.length === ${times}`, "the share sheet");
        await sleep(50);
      };
      await tap(null, 1);
      const [given] = await page.evaluate<string[]>("window.shared");
      if (given !== "files race-card.png 1080 1350") problems.push(`the sheet got "${given}"`);
      await tap("AbortError", 2);
      if ((await error()) !== "") problems.push(`closing the sheet shows "${await error()}"`);
      await tap("InvalidStateError", 3);
      if ((await error()) !== "") problems.push(`a second tap with the sheet open shows "${await error()}"`);
      await tap("NotAllowedError", 4);
      if (!(await error()).startsWith("The image could not be shared.")) problems.push(`a failed share shows "${await error()}"`);
      if (options.screenshots) await screenshot(page, "share");
      const width = await page.evaluate<number>("document.documentElement.scrollWidth");
      if (width > 375) problems.push(`the page is ${width} px wide at 375 px`);
      await tap(null, 5);
      if ((await error()) !== "") problems.push("the error stays after sharing");
    }
    problems.push(...(await requestProblems(page, origin, loaded)));
    page.close();
  }
  return problems;
}

/**
 * The list in docs/look.md, as far as a script can read it: what is in sight on
 * the first screen of a phone and of a computer, and a card next to the times
 * that follows them on a wide screen.
 */
async function checkLook(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const size = (width: number, height: number) =>
    page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const box = (selector: string) =>
    page.evaluate<{ left: number; right: number; top: number; bottom: number; shown: boolean }>(
      `(() => { const e = document.querySelector("${selector}"); const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom, shown: e.checkVisibility() }; })()`,
    );
  const inBothThemes = async (name: string) => {
    if (!options.screenshots) return;
    for (const theme of ["light", "dark"]) {
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await screenshot(page, `look-${name}-${theme}`, false);
    }
  };
  const phone = () => size(375, 812);
  const computer = () => size(1280, 800);
  const src = () => page.evaluate<string>("document.getElementById('card-image').src");

  await phone();
  for (const language of ["es", "ca", "en"]) {
    await page.evaluate(typeInto("#language", language, "change"));
    for (const selector of ["h1", "#file", "#example"]) {
      if ((await box(selector)).bottom > 812) problems.push(`in ${language}, ${selector} is not on the first screen of a phone`);
    }
    if ((await box("#example-card canvas")).top > 812 - 60) problems.push(`in ${language}, the first screen of a phone shows nothing of the example card`);
  }
  await inBothThemes("first-375");
  await computer();
  const [intro, example] = [await box(".intro"), await box("#example-card canvas")];
  if (example.bottom > 800) problems.push("the first screen of a computer cuts the example card");
  if (example.left < intro.right) problems.push("the example card covers the title");
  await inBothThemes("first-1280");

  // With a race the card comes by itself, next to the times.
  await page.evaluate("document.getElementById('example').click()");
  await page.waitFor("!document.getElementById('card').hidden", "the card without pressing the button");
  if ((await box("#example-card")).shown) problems.push("the example card stays with a race");
  const [times, card] = [await box("#splits"), await box("#card")];
  if (card.left < times.right || card.top > times.bottom) problems.push("on a wide screen the card is not next to the times");
  await page.evaluate("scrollTo(0, 700)");
  const scrolled = await box("#card");
  if (scrolled.top < 0 || scrolled.bottom > 800) problems.push(`on a wide screen the card scrolls away: from ${scrolled.top} to ${scrolled.bottom}`);
  await inBothThemes("race-1280");
  await page.evaluate("document.getElementById('training').scrollIntoView({ block: 'start', behavior: 'instant' })");
  await sleep(50);
  const [training, above] = [await box("#training"), await box("#card")];
  if (above.bottom > training.top && above.right > training.left) problems.push("on a wide screen the card covers the training");
  await page.evaluate("scrollTo(0, 700)");
  const first = await src();
  await page.evaluate(typeInto("#split-1", "9:"));
  await page.waitFor("document.getElementById('card').inert", "the card to wait for a half-typed time");
  if ((await src()) !== first) problems.push("a half-typed time changes the card");
  await page.evaluate(typeInto("#language", "es", "change"));
  if ((await box("#card")).shown) problems.push("a card that cannot be drawn again stays in the old language");
  await page.evaluate(typeInto("#language", "en", "change"));
  await page.evaluate(typeInto("#split-1", "9:00"));
  await page.waitFor(`!document.getElementById("card").inert && !document.getElementById("card").hidden && document.getElementById("card-image").src !== ${JSON.stringify(first)}`, "the card to follow the times");
  const alt = await page.evaluate<string>("document.getElementById('card-image').alt");
  const target = await page.evaluate<string>("document.getElementById('target').value");
  if (!alt.includes("Finish time 1:10:48") || !alt.includes(` the target (${target}).`)) problems.push(`after a correction the text of the card is "${alt}"`);

  await phone();
  await inBothThemes("race-375");
  await page.evaluate(typeInto("#split-1", "8:00"));
  if ((await box("#card")).shown) problems.push("on a phone an old card stays after a correction");
  for (const [width, height] of [[320, 640], [375, 812], [600, 900], [959, 700], [960, 700], [1280, 800]] as const) {
    await size(width, height);
    const needed = await page.evaluate<number>("document.documentElement.scrollWidth");
    if (needed > width) problems.push(`the page is ${needed} px wide at ${width} px`);
  }
  page.close();
  return problems;
}

/**
 * The training plan: marked from the numbers or by hand, kept on the device,
 * and with the next session in sight when the user comes back another day.
 */
async function checkTraining(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const loaded = page.events.length;
  const text = (id: string) => page.evaluate<string>(`document.getElementById("${id}").innerText.replaceAll("\\u00a0", " ")`);
  const visible = (id: string) => page.evaluate<boolean>(`document.getElementById("${id}").checkVisibility()`);
  const marked = () => page.evaluate<string>("[...document.querySelectorAll('#focus-list input')].flatMap((e, i) => e.checked ? [i] : []).join()");
  const click = (id: string) => page.evaluate(`document.getElementById("${id}").click()`);
  const first = () => page.evaluate<boolean>("document.querySelector('main').firstElementChild.id === 'training'");
  const expectText = async (id: string, expected: string, when: string) => {
    const shown = await text(id);
    if (!shown.includes(expected)) problems.push(`${when}, #${id} says "${shown}" and not "${expected}"`);
  };
  const reload = async () => {
    await page.evaluate("window.__old = true");
    await page.send("Page.reload");
    await page.waitFor("!window.__old && document.readyState === 'complete' && document.querySelector('#focus-list span')?.textContent", "the page to load again");
  };

  await page.evaluate(typeInto("#language", "en", "change"));
  if (await first()) problems.push("without a plan, the training is above the file");
  await click("make-training");
  await expectText("training-error", "Mark at least one point", "with nothing marked");
  if ((await page.evaluate<string>("document.activeElement.id")) !== "focus-0") problems.push("the error does not move the focus to the first point");

  // The invented race slows down a little, which is not enough to mark the runs. Slower last runs are.
  await click("example");
  await page.waitFor("!document.getElementById('splits').hidden", "the invented race");
  if ((await marked()) !== "") problems.push(`the invented race marks ${await marked()}`);
  await expectText("focus-reason", "Times alone do not show", "without places");
  for (const run of [10, 12, 14]) await page.evaluate(typeInto(`#split-${run}`, "5:45"));
  if ((await marked()) !== "0") problems.push(`slow last runs mark "${await marked()}" and not the runs`);
  await expectText("focus-reason", "your last 3 runs took", "with slow last runs");

  // Typing places marks the two worst, until the user changes a mark.
  await page.evaluate("document.getElementById('places').open = true");
  await page.evaluate(typeInto("#places-total", "1,000"));
  for (const [focus, place] of [[1, "200"], [2, "650"], [8, "800"]] as const) await page.evaluate(typeInto(`#place-${focus}`, place));
  if ((await marked()) !== "2,8") problems.push(`the places mark ${await marked()} and not the two worst`);
  await expectText("faster-8", "80% of the others were faster", "with place 800 of 1,000");
  await page.evaluate(typeInto("#place-3", "1001", "input"));
  await page.evaluate("document.getElementById('place-3').dispatchEvent(new Event('change', { bubbles: true }))");
  await expectText("places-error", "from 1 to that number", "with a place that cannot be right");
  await page.evaluate(typeInto("#place-3", "", "input"));
  if ((await visible("places-error")) || (await page.evaluate<boolean>("!!document.querySelector('#places [aria-invalid]')"))) problems.push("the error of a place stays after deleting it");
  await click("focus-0");
  const disabled = await page.evaluate<number>("document.querySelectorAll('#focus-list input:disabled').length");
  if (disabled !== 6) problems.push(`with 3 points marked, ${disabled} of the other 6 cannot be marked`);
  await page.evaluate(typeInto("#place-1", "999"));
  if ((await marked()) !== "0,2,8") problems.push("typing a place changes the marks of the user");
  if (options.screenshots) await screenshot(page, "training-form");
  await click("focus-0");

  await click("make-training");
  await expectText("training-progress", "0 of 12 sessions done", "with a new plan");
  await expectText("training-for", "Sled push, Wall balls", "with a new plan");
  await expectText("next-lines", "Wall balls: 4 × 25 reps", "with a new plan");
  if (await visible("make-training")) problems.push("the form stays open under a new plan");
  if (await page.evaluate<boolean>("document.getElementById('training-weeks').textContent.includes('In your race it took')")) {
    problems.push("the plan takes the times of the invented race for the user's own");
  }
  await click("mark-done");
  await expectText("training-progress", "1 of 12 sessions done", "after the first session");
  await expectText("next-title", "Easy run", "after the first session");
  await expectText("training-status", "Done. Next: Easy run.", "for a screen reader");
  if (await first()) problems.push("with a race on the page, the plan is above it");

  // Another day: no race, and the next session at the top. In the three languages.
  await reload();
  if (!(await first())) problems.push("on coming back, the plan is not at the top");
  for (const [language, title] of [["es", "Carrera suave"], ["ca", "Carrera suau"], ["en", "Easy run"]] as const) {
    await page.evaluate(typeInto("#language", language, "change"));
    await expectText("next-title", title, `on coming back, in ${language}`);
    for (const [width, height] of [[320, 640], [375, 812], [1280, 800]] as const) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      const needed = await page.evaluate<number>("document.documentElement.scrollWidth");
      if (needed > width) problems.push(`in ${language}, the page with a plan is ${needed} px wide at ${width} px`);
      const top = await page.evaluate<number>("document.getElementById('next-title').getBoundingClientRect().bottom + scrollY");
      if (width === 375 && top > height) problems.push(`in ${language}, the next session is not on the first screen of a phone`);
      if (options.screenshots && language === "es") await screenshot(page, `training-back-${width}`, width !== 1280);
    }
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await page.evaluate("document.querySelectorAll('#training details').forEach((e) => { e.open = true; })");
  if (options.screenshots) await screenshot(page, "training-open");

  // A tick in the list counts like the button, and can be taken back. The keyboard stays on it.
  await page.evaluate("document.getElementById('session-1').focus(); document.getElementById('session-1').click()");
  await expectText("training-progress", "2 of 12 sessions done", "after a tick in the list");
  if ((await page.evaluate<string>("document.activeElement.id")) !== "session-1") problems.push("a tick in the list loses the focus");
  await click("session-1");
  await expectText("training-progress", "1 of 12 sessions done", "after taking a tick back");

  // Sessions that are done are not thrown away without asking.
  await page.evaluate("window.asked = []; window.confirm = (text) => { window.asked.push(text); return false; }");
  await page.evaluate("document.getElementById('focus-4').checked || document.getElementById('focus-4').click()");
  await click("make-training");
  await click("remove-training");
  await expectText("training-progress", "1 of 12 sessions done", "after saying no");
  const asked = await page.evaluate<string[]>("window.asked");
  if (asked.length !== 2 || !asked[0]!.includes("Sessions done so far: 1.")) problems.push(`before deleting a plan the page asks ${JSON.stringify(asked)}`);
  for (let i = 1; i < 12; i++) await click("mark-done");
  await expectText("training-finished", "You have done the 4 weeks", "at the end");
  if (await visible("next-session")) problems.push("at the end there is still a next session");

  // A file takes the plan back under the card, and gives week 4 a time to beat.
  await setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"));
  await page.waitFor("!document.getElementById('splits').hidden", "the splits");
  if (await first()) problems.push("a race does not take the plan from the top");
  await page.evaluate("window.confirm = () => true");
  await page.evaluate("document.getElementById('focus-5').checked || document.getElementById('focus-5').click()");
  await click("make-training");
  const time = await page.evaluate<string>("document.getElementById('split-9').value");
  if (!(await page.evaluate<string>("document.getElementById('training-weeks').textContent")).includes(`In your race it took ${time},`)) {
    problems.push(`week 4 does not name the ${time} of the race`);
  }
  await click("remove-training");
  if (await visible("training-plan")) problems.push("a deleted plan is still there");
  await reload();
  if ((await visible("training-plan")) || (await first())) problems.push("a deleted plan comes back");
  problems.push(...(await requestProblems(page, origin, page.events.length, [EXAMPLE])));
  const own = page.events.slice(loaded).filter((event) => event.method === "Network.requestWillBeSent").map((event) => String((event.params.request as { url: string }).url));
  for (const url of own) if (/\?|place|training/.test(url)) problems.push(`what the user typed may leave the page: ${url}`);
  page.close();
  return problems;
}

/** A picture of the whole page, or only of what is on the screen. */
async function screenshot(page: Cdp, name: string, whole = true): Promise<void> {
  mkdirSync(options.screenshots as string, { recursive: true });
  const shot = await page.send<{ data: string }>("Page.captureScreenshot", { captureBeyondViewport: whole, format: "png" });
  writeFileSync(join(options.screenshots as string, `${name}.png`), Buffer.from(shot.data, "base64"));
}

interface AxNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  backendDOMNodeId?: number;
}

/**
 * Goes from a file to the card with the keyboard only, at 375 px, and reads
 * what a screen reader would get: the name of each control on the way, the
 * status after loading and the text of the card.
 */
async function checkKeyboard(port: number, origin: string): Promise<string[]> {
  const problems: string[] = [];
  const page = await openPage(port, origin);
  const press = async (key: string, code: number, text?: string) => {
    await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, text });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
  };
  const focused = () => page.evaluate<string>("document.activeElement.id || document.activeElement.tagName");
  const tabTo = async (id: string, limit: number): Promise<void> => {
    for (let i = 0; i < limit; i++) {
      await press("Tab", 9);
      visited.push(await focused());
      const ring = await page.evaluate<boolean>(
        "(() => { const e = document.activeElement; const shown = e.id === 'file' ? e.parentElement : e; return getComputedStyle(shown).outlineStyle !== 'none'; })()",
      );
      if (!ring) problems.push(`no focus ring on ${visited.at(-1)}`);
      if (visited.at(-1) === id) return;
    }
    problems.push(`the Tab key does not reach #${id}: ${visited.join(", ")}`);
  };
  const visited: string[] = [];

  await page.evaluate(typeInto("#language", "en", "change"));
  await tabTo("file", 5);
  // Enter opens the browser's file dialog, which a script cannot use, so the file is set directly.
  await setFile(page, join(fixtures, "hiit/hiit-every-press.fit"));
  await page.waitFor("document.getElementById('file-status').textContent.length > 0", "the status");
  if ((await focused()) !== "file") problems.push(`loading a file moved the focus to ${await focused()}`);
  await tabTo("example", 1);
  await tabTo("split-0", 5);
  await tabTo("split-15", 16);
  await tabTo("target", 2);
  await page.send("Input.insertText", { text: "x" });
  await tabTo("make", 8);
  await press("Enter", 13, "\r");
  if ((await focused()) !== "target") problems.push(`a wrong target moved the focus to ${await focused()}`);
  await page.evaluate("document.activeElement.select()");
  await page.send("Input.insertText", { text: "1:05:00" });
  await tabTo("make", 8);
  const pressed = Date.now();
  await press("Enter", 13, "\r");
  await page.waitFor("!document.getElementById('card').hidden", "the card");
  if (Date.now() - pressed > 2000) problems.push(`after typing, the card took ${Date.now() - pressed} ms`);
  if ((await focused()) !== "card-title") problems.push(`the card did not get the focus: ${await focused()}`);
  await press("Tab", 9);
  if ((await focused()) !== "save") problems.push(`the button after the card is ${await focused()}`);

  const { nodes } = await page.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree");
  const controls = nodes.filter((n) => !n.ignored && /^(textbox|spinbutton|button|link|combobox|image|DisclosureTriangle)$/.test(n.role?.value ?? ""));
  for (const node of controls) if (!node.name?.value) problems.push(`a ${node.role?.value} has no name`);
  const spoken = nodes.filter((n) => !n.ignored).map((n) => `${n.role?.value}: ${n.name?.value ?? ""}`);
  for (const text of [
    "button: Load a watch file (FIT, TCX or GPX)",
    "textbox: Run 1",
    "textbox: Wall balls",
    "textbox: Target time",
    "heading: Debrief card",
    "link: Save the image",
  ]) {
    if (!spoken.some((line) => line.startsWith(text))) problems.push(`a screen reader does not get "${text}"`);
  }
  if (!spoken.some((line) => /^image: Card with the 16 times\. Finish time \d.*Strongest: .+Weakest: /.test(line))) {
    problems.push("the card has no text with its result");
  }
  page.close();
  return problems;
}

const { server, origin } = await serve();
const chrome = await startChrome(options.chrome);
let failed = false;
const report = (what: string, problems: string[]) => {
  console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${what}${problems.map((p) => `\n     ${p}`).join("")}`);
  if (problems.length > 0) failed = true;
};
try {
  const checks: Array<[string, () => Promise<string[]>]> = [
    // By far the slowest, so it starts first and the others run next to it.
    ["without a connection, and with a new version", () => checkOffline(chrome.port)],
    ...CASES.map((test): [string, () => Promise<string[]>] => [`${test.file} -> ${test.expect}`, () => checkCase(chrome.port, origin, test)]),
    ["nothing reaches another site", () => checkPolicy(chrome.port, origin)],
    ["one tap on the invented race, then a file", () => checkExample(chrome.port, origin)],
    ["a load that fails leaves the race alone", () => checkFailedLoads(chrome.port, origin)],
    ["the plan follows the race, and what the user types stays", () => checkSettings(chrome.port, origin)],
    ["the names of the stations, usual and changed", () => checkNames(chrome.port, origin)],
    ["the look: a phone, a computer and the card next to the times", () => checkLook(chrome.port, origin)],
    ["the share button, where files can be shared", () => checkShare(chrome.port, origin)],
    ["the training plan, today and another day", () => checkTraining(chrome.port, origin)],
    ["from a file to the card with the keyboard only", () => checkKeyboard(chrome.port, origin)],
  ];
  // All of them take under half a minute. If Chrome freezes, say which ones did not finish.
  const tooLate = sleep(90_000).then(() => ["not finished after 90 seconds"]);
  // Four at a time. A check that breaks is reported like one that fails, and the rest go on.
  const results = checks.map(() => [] as string[]);
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let i = next++; i < checks.length; i = next++) {
        results[i] = await Promise.race([checks[i]![1]().catch((error: unknown) => [String(error)]), tooLate]);
      }
    }),
  );
  checks.forEach(([what], i) => report(what, results[i]!));
  report("no page had an error that nobody caught", [...new Set(uncaught)]);
  console.log(`Files the server sent: ${[...new Set(served)].sort().join(", ")}`);
} finally {
  chrome.stop();
  server.close();
  rmSync(uploads, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
