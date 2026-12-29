// Checks the built page end to end in headless Chrome: loads synthetic watch
// files, makes the card, and fails if any request goes anywhere after the
// page has loaded, or anywhere outside the page's own server.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/check-page.ts [--chrome /usr/bin/google-chrome] [--screenshots dir]
//
// With --images docs/images it draws the pictures of the README instead, from
// the synthetic files: the card, the times and the plan.
//
// It uses only Node's own modules and talks to Chrome over the DevTools
// protocol, so it adds no dependency. It is not part of npm test because CI
// would need a browser.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { checkOffline } from "./check-offline.ts";

const { values: options } = parseArgs({
  options: {
    chrome: { type: "string", default: "google-chrome" },
    screenshots: { type: "string" },
    images: { type: "string" },
  },
});

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const fixtures = join(root, "tests", "fixtures");
if (!existsSync(join(dist, "index.html"))) throw new Error("Run npm run build first.");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
};

/** The invented race, the only file the page may ask for after it has loaded. */
const EXAMPLE = "/example-race.xml";

const served: string[] = [];
function serve(): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    served.push(path);
    const file = resolve(dist, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(dist) || !existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(file));
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No port.");
      done({ server, origin: `http://127.0.0.1:${address.port}` });
    }),
  );
}

/** A minimal DevTools protocol client over Node's built-in WebSocket. */
class Cdp {
  private next = 1;
  private pending = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  readonly events: Array<{ method: string; params: Record<string, unknown> }> = [];
  private socket: WebSocket;
  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id) this.pending.get(message.id)?.(message);
      else this.events.push(message);
    });
  }
  static open(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    return new Promise((done, fail) => {
      socket.addEventListener("open", () => done(new Cdp(socket)));
      socket.addEventListener("error", fail);
    });
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) =>
      this.pending.set(id, (message) => (message.error ? fail(new Error(JSON.stringify(message.error))) : done(message.result as T))),
    );
  }
  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value: T }; exceptionDetails?: unknown }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async waitFor(expression: string, what: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if (await this.evaluate<boolean>(expression)) return;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }
  close(): void {
    this.socket.close();
  }
}

async function startChrome(): Promise<{ stop: () => void; port: number }> {
  const profile = mkdtempSync(join(tmpdir(), "check-page-"));
  const chrome = spawn(
    options.chrome as string,
    [
      "--headless=new",
      "--no-sandbox",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error("Chrome did not start.");
  await sleep(100);
  const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
  return {
    port,
    stop: () => {
      chrome.kill();
      setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);
    },
  };
}

interface Case {
  /** Path under tests/fixtures, or only a name when `content` is given. */
  file: string;
  /** "card", or the key of the error the page must show. */
  expect: "card" | "errorUnknownFormat" | "errorFileIncomplete";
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

/** Sets a field as a user would, so the page sees the change. */
const typeInto = (selector: string, value: string, event = "input") =>
  `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("${event}", { bubbles: true })); })()`;

const uploads = mkdtempSync(join(tmpdir(), "check-page-files-"));
function pathOf(test: Case): string {
  if (test.content === undefined) return join(fixtures, test.file);
  const path = join(uploads, test.file);
  writeFileSync(path, test.content);
  return path;
}

/**
 * Opens the page at phone size, in a profile of its own: cases that run at the
 * same time do not see what another one keeps in the browser.
 */
async function openPage(port: number, origin: string): Promise<Cdp> {
  const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const browser = await Cdp.open(version.webSocketDebuggerUrl);
  const { browserContextId } = await browser.send<{ browserContextId: string }>("Target.createBrowserContext");
  const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", browserContextId });
  browser.close();
  const page = await Cdp.open(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await page.send("Network.enable");
  await page.send("Page.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  // Requests the content security policy blocks never reach the network, so record them too.
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source:
      "window.__blocked = []; document.addEventListener('securitypolicyviolation', (e) => window.__blocked.push(e.blockedURI + ' (' + e.effectiveDirective + ')'));",
  });
  await page.send("Page.navigate", { url: `${origin}/` });
  await page.waitFor("document.readyState === 'complete'", "the page to load");
  return page;
}

async function setFile(page: Cdp, path: string): Promise<void> {
  const { root: documentRoot } = await page.send<{ root: { nodeId: number } }>("DOM.getDocument");
  const { nodeId } = await page.send<{ nodeId: number }>("DOM.querySelector", { nodeId: documentRoot.nodeId, selector: "#file" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [path] });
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

/** What the browser itself asks for, when it wants: the icon, and the files of the copy for use without a connection. */
const BY_THE_BROWSER = ["/icon.svg", "/manifest.webmanifest", "/sw.js"];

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
  await setFile(page, own);
  await page.waitFor("!document.getElementById('splits').hidden", "the file without a connection");
  if ((await page.evaluate<string>("document.getElementById('file-error').textContent")) !== "") problems.push("the error stays after loading a file");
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
  if (!/^Heart rate: \d+ on average, \d+ at most$/.test(first.pulse)) problems.push(`the text of the heart rate is "${first.pulse}"`);
  if (!/^The race to scale\. Runs with the transition: 38:10, 58% of the time\. Stations: 27:44\. Longest run: Run 8, 4:57\. Longest station: Wall balls, 4:41\.$/.test(first.label))
    problems.push(`the text of the picture is "${first.label}"`);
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

async function screenshot(page: Cdp, name: string): Promise<void> {
  mkdirSync(options.screenshots as string, { recursive: true });
  const shot = await page.send<{ data: string }>("Page.captureScreenshot", { captureBeyondViewport: true, format: "png" });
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
  await press("Enter", 13, "\r");
  await page.waitFor("!document.getElementById('card').hidden", "the card");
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

/** Draws the pictures of the README, in English, from a file made by npm run fixtures. */
async function drawImages(port: number, origin: string, directory: string): Promise<void> {
  mkdirSync(directory, { recursive: true });
  const page = await openPage(port, origin);
  await page.evaluate(typeInto("#language", "en", "change"));
  await setFile(page, join(fixtures, "synthetic/race-fast.laps.tcx"));
  await page.waitFor("!document.getElementById('splits').hidden", "the splits");
  await page.evaluate(typeInto("#target", "1:03:00"));
  // The time from one section's top, as tall as the shorter of the two, so both pictures match.
  const box = (id: string) =>
    page.evaluate<{ y: number; height: number }>(
      `(() => { const r = document.getElementById("${id}").getBoundingClientRect(); return { y: r.top + scrollY, height: r.height }; })()`,
    );
  const [splits, plan] = [await box("splits"), await box("plan")];
  const height = Math.min(splits.height, plan.height) + 16;
  for (const [name, { y }] of [["times", splits], ["plan", plan]] as const) {
    const { data } = await page.send<{ data: string }>("Page.captureScreenshot", {
      captureBeyondViewport: true,
      format: "png",
      clip: { x: 0, y: y - 8, width: 375, height, scale: 1 },
    });
    writeFileSync(join(directory, `${name}.png`), Buffer.from(data, "base64"));
  }
  await page.evaluate("document.getElementById('make').click()");
  await page.waitFor(
    "!document.getElementById('card').hidden && document.getElementById('card-image').naturalWidth === 1080",
    "the card",
  );
  const card = await page.evaluate<string>(
    `(() => {
      const image = document.getElementById("card-image");
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1];
    })()`,
  );
  writeFileSync(join(directory, "card.png"), Buffer.from(card, "base64"));
  page.close();
}

const { server, origin } = await serve();
const chrome = await startChrome();
let failed = false;
const report = (what: string, problems: string[]) => {
  console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${what}${problems.map((p) => `\n     ${p}`).join("")}`);
  if (problems.length > 0) failed = true;
};
try {
  if (options.images) {
    await drawImages(chrome.port, origin, resolve(options.images));
    console.log(`Images written to ${options.images}`);
  } else {
    const checks: Array<[string, () => Promise<string[]>]> = [
      ...CASES.map((test): [string, () => Promise<string[]>] => [`${test.file} -> ${test.expect}`, () => checkCase(chrome.port, origin, test)]),
      ["one tap on the invented race, then a file", () => checkExample(chrome.port, origin)],
      ["the plan follows the race, and what the user types stays", () => checkSettings(chrome.port, origin)],
      ["the names of the stations, usual and changed", () => checkNames(chrome.port, origin)],
      ["the share button, where files can be shared", () => checkShare(chrome.port, origin)],
      ["without a connection, and with a new version", () => checkOffline(chrome.port, dist)],
      ["from a file to the card with the keyboard only", () => checkKeyboard(chrome.port, origin)],
    ];
    // Four at a time. A check that breaks is reported like one that fails, and the rest go on.
    const results = checks.map(() => [] as string[]);
    let next = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let i = next++; i < checks.length; i = next++) {
          results[i] = await checks[i]![1]().catch((error: unknown) => [String(error)]);
        }
      }),
    );
    checks.forEach(([what], i) => report(what, results[i]!));
    console.log(`Files the server sent: ${[...new Set(served)].sort().join(", ")}`);
  }
} finally {
  chrome.stop();
  server.close();
  rmSync(uploads, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
