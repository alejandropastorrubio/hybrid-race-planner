// What the scripts need to look at the built page in headless Chrome: a small
// web server for dist/ and a client for the DevTools protocol. It uses only
// Node's own modules, so it adds no dependency.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const dist = resolve(import.meta.dirname, "..", "dist");
if (!existsSync(join(dist, "index.html"))) throw new Error("Run npm run build first.");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
};

/** The files the server was asked for, in order. */
export const served: string[] = [];

export function serve(): Promise<{ server: Server; origin: string }> {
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

/** Errors that the pages did not catch, in any check. Nobody sees them on the page itself. */
export const uncaught: string[] = [];

interface Thrown {
  text: string;
  url?: string;
  lineNumber: number;
  columnNumber: number;
  exception?: { description?: string };
}

/** A minimal DevTools protocol client over Node's built-in WebSocket. */
export class Cdp {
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
      if (message.method === "Runtime.exceptionThrown") {
        const { text, url = "", lineNumber, columnNumber, exception } = message.params.exceptionDetails as Thrown;
        uncaught.push(`${exception?.description?.split("\n")[0] ?? text} (${url}:${lineNumber + 1}:${columnNumber + 1})`);
      }
    });
    // Without this, a Chrome that stops halfway would leave the script waiting for ever.
    socket.addEventListener("close", () => {
      for (const answer of this.pending.values()) answer({ error: "Chrome closed the connection." });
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
    // A closed socket drops the message without an error, and nobody would answer.
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Chrome closed the connection."));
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

export async function startChrome(command: string): Promise<{ stop: () => void; port: number }> {
  const profile = mkdtempSync(join(tmpdir(), "check-page-"));
  const chrome = spawn(
    command,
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

/** Sets a field as a user would, so the page sees the change. */
export const typeInto = (selector: string, value: string, event = "input") =>
  `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("${event}", { bubbles: true })); })()`;

/**
 * Opens the page at phone size, in a profile of its own: cases that run at the
 * same time do not see what another one keeps in the browser.
 */
export async function openPage(port: number, origin: string): Promise<Cdp> {
  const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const browser = await Cdp.open(version.webSocketDebuggerUrl);
  const { browserContextId } = await browser.send<{ browserContextId: string }>("Target.createBrowserContext");
  const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", browserContextId });
  browser.close();
  const page = await Cdp.open(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await page.send("Network.enable");
  await page.send("Page.enable");
  await page.send("Runtime.enable");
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

export async function setFile(page: Cdp, path: string): Promise<void> {
  const { root: documentRoot } = await page.send<{ root: { nodeId: number } }>("DOM.getDocument");
  const { nodeId } = await page.send<{ nodeId: number }>("DOM.querySelector", { nodeId: documentRoot.nodeId, selector: "#file" });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [path] });
}
