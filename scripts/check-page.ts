// Checks the built page end to end in headless Chrome: loads synthetic watch
// files, makes the card, and fails if any request goes anywhere after the
// page has loaded, or anywhere outside the page's own server.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/check-page.ts [--chrome /usr/bin/google-chrome] [--screenshots dir]
//
// It uses only Node's own modules and talks to Chrome over the DevTools
// protocol, so it adds no dependency. It is not part of npm test because CI
// would need a browser.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    chrome: { type: "string", default: "google-chrome" },
    screenshots: { type: "string" },
  },
});

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const fixtures = join(root, "tests", "fixtures", "synthetic");
if (!existsSync(join(dist, "index.html"))) throw new Error("Run npm run build first.");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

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
  file: string;
  expect: "card" | "errorUnknownFormat";
}

const CASES: Case[] = [
  { file: "race-fast.laps.tcx", expect: "card" },
  { file: "race-steady.nolaps.tcx", expect: "card" },
  { file: "simulation.gpx", expect: "card" },
  { file: "race-fast.truth.json", expect: "errorUnknownFormat" },
];

async function checkCase(port: number, origin: string, test: Case): Promise<string[]> {
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as {
    webSocketDebuggerUrl: string;
  };
  const page = await Cdp.open(target.webSocketDebuggerUrl);
  const problems: string[] = [];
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
  const loaded = page.events.length;

  const { root: documentRoot } = await page.send<{ root: { nodeId: number } }>("DOM.getDocument");
  const { nodeId } = await page.send<{ nodeId: number }>("DOM.querySelector", { nodeId: documentRoot.nodeId, selector: "#file" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [join(fixtures, test.file)] });

  if (test.expect === "card") {
    await page.waitFor("!document.getElementById('splits').hidden", "the splits");
    const rows = await page.evaluate<number>("document.querySelectorAll('#split-list input').length");
    if (rows !== 16) problems.push(`${rows} split rows instead of 16`);
    await page.evaluate("document.getElementById('make').click()");
    await page.waitFor(
      "!document.getElementById('card').hidden && document.getElementById('card-image').naturalWidth === 1080",
      "the card",
    );
    // Switching language redraws the card in the new language.
    await page.evaluate("const s = document.getElementById('language'); s.value = 'ca'; s.dispatchEvent(new Event('change'))");
    await page.waitFor(
      "!document.getElementById('card').hidden && document.getElementById('card-image').alt.startsWith('Targeta')",
      "the card in Catalan",
    );
    const width = await page.evaluate<number>("document.documentElement.scrollWidth");
    if (width > 375) problems.push(`the page is ${width} px wide at 375 px`);
  } else {
    await page.waitFor("document.getElementById('file-error').textContent.length > 0", "the error");
    const key = await page.evaluate<string>("document.getElementById('file-error').dataset.key");
    if (key !== test.expect) problems.push(`error ${key} instead of ${test.expect}`);
  }

  if (options.screenshots) {
    mkdirSync(options.screenshots, { recursive: true });
    const shot = await page.send<{ data: string }>("Page.captureScreenshot", { captureBeyondViewport: true, format: "png" });
    writeFileSync(join(options.screenshots, `${test.file}.png`), Buffer.from(shot.data, "base64"));
  }

  const requests = page.events
    .map((event, i) => ({ i, event }))
    .filter(({ event }) => event.method === "Network.requestWillBeSent")
    .map(({ i, event }) => ({ i, url: String((event.params.request as { url: string }).url) }));
  for (const { i, url } of requests) {
    if (url.startsWith("blob:") || url.startsWith("data:")) continue;
    if (!url.startsWith(origin)) problems.push(`request outside the site: ${url}`);
    if (i >= loaded) problems.push(`request after the page loaded: ${url}`);
  }
  for (const blocked of await page.evaluate<string[]>("window.__blocked")) {
    problems.push(`request blocked by the content security policy: ${blocked}`);
  }
  page.close();
  return problems;
}

const { server, origin } = await serve();
const chrome = await startChrome();
let failed = false;
try {
  for (const test of CASES) {
    const problems = await checkCase(chrome.port, origin, test);
    console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${test.file} -> ${test.expect}${problems.map((p) => `\n     ${p}`).join("")}`);
    if (problems.length > 0) failed = true;
  }
  console.log(`Files the server sent: ${[...new Set(served)].sort().join(", ")}`);
} finally {
  chrome.stop();
  server.close();
}
process.exit(failed ? 1 : 0);
