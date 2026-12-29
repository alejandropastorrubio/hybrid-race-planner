// The built service worker, run against a small stand-in for the browser:
// the caches, the network and the events. scripts/check-page.ts tries the
// same in Chrome, which CI does not have.

import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { build } from "vite";
import { filesToKeep } from "../scripts/offline-plugin.ts";

const root = resolve(import.meta.dirname, "..");
const SITE = "https://example.org/some/folder/";
let dist = "";

beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), "offline-"));
  await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir: dist, emptyOutDir: true } });
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

type Network = (address: string) => Promise<Response>;

/** Caches that work like the browser's for what the worker does with them. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (address: string, { cacheName }: { cacheName: string }) =>
      stores.get(cacheName)?.get(new URL(address, SITE).href)?.clone(),
  };
}

/** Runs the text of a service worker and gives its events a way in. */
function start(code: string, network: { current: Network }, caches = fakeCaches()) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const scope = {
    registration: { scope: SITE },
    addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
    skipWaiting: vi.fn(async () => {}),
  };
  const ask = async (request: Request | string, init?: { signal?: AbortSignal }) => {
    const answer = network.current(typeof request === "string" ? new URL(request, SITE).href : request.url);
    if (!init?.signal) return answer;
    return Promise.race([answer, new Promise<never>((_, fail) => init.signal!.addEventListener("abort", () => fail(new Error("aborted"))))]);
  };
  const open = async (name: string) => {
    const store = caches.stores.get(name) ?? new Map<string, Response>();
    caches.stores.set(name, store);
    return { put: async (address: string, answer: Response) => void store.set(new URL(address, SITE).href, answer) };
  };
  class SiteRequest extends Request {
    constructor(address: string, init?: RequestInit) {
      super(new URL(address, SITE), init);
    }
  }
  new Function("globalThis", "caches", "fetch", code)(scope, { ...caches, open }, ask);
  const wait = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners[type]!({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  return {
    caches,
    scope,
    install: () => wait("install"),
    activate: () => wait("activate"),
    /** The answer to a request, or null when the worker leaves it alone. */
    request(address: string, init?: RequestInit): Promise<Response> | null {
      let answer: Promise<Response> | null = null;
      listeners["fetch"]!({ request: new SiteRequest(address, init), respondWith: (response: Promise<Response>) => (answer = response) });
      return answer;
    },
  };
}

const worker = (directory = dist) => readFileSync(join(directory, "sw.js"), "utf8");
const offline: Network = async () => {
  throw new TypeError("Failed to fetch");
};
const content = (address: string) => readFileSync(join(dist, new URL(address, SITE).href.replace(SITE, "") || "index.html"), "utf8");
/** A server with the built site, or with other files instead of some of them. */
const online =
  (instead: Record<string, string> = {}): Network =>
  async (address) =>
    new Response(instead[address.replace(SITE, "./")] ?? content(address));

describe("the list of files", () => {
  it("has every file of the site but the pictures for the home screen", () => {
    const written = readdirSync(dist, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dist.length + 1))
      .filter((name) => name !== "sw.js" && !name.endsWith(".png"))
      .map((name) => (name === "index.html" ? "./" : `./${name}`));
    const { files, version } = filesToKeep(dist);
    expect(Object.keys(files).sort()).toEqual(written.sort());
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["./", "./example-race.xml", "./manifest.webmanifest"]));
    expect(worker()).toContain(JSON.stringify(files));
    expect(worker()).toContain(version);
  });

  it("gets a new version when any file changes, and only then", () => {
    const copy = mkdtempSync(join(tmpdir(), "offline-copy-"));
    cpSync(dist, copy, { recursive: true });
    const before = filesToKeep(dist).version;
    expect(filesToKeep(copy).version).toBe(before);
    writeFileSync(join(copy, "example-race.xml"), "another race");
    expect(filesToKeep(copy).version).not.toBe(before);
    rmSync(copy, { recursive: true });
  });
});

describe("the service worker", () => {
  const page = () => content("./");

  it("opens the whole site without a network after the first visit", async () => {
    const network = { current: online() };
    const site = start(worker(), network);
    await site.install();
    await site.activate();
    network.current = offline;
    for (const file of Object.keys(filesToKeep(dist).files)) {
      expect(await (await site.request(file)!).text(), file).toBe(content(file));
    }
    // The same page with something after its address, as a shared link can have.
    expect(await (await site.request("./?from=chat")!).text()).toBe(page());
    expect(await (await site.request("./index.html")!).text()).toBe(page());
  });

  it("shows a new version on the next visit, and the old one while the server fails", async () => {
    const network = { current: online() };
    const site = start(worker(), network);
    await site.install();
    network.current = online({ "./": "new page", "./assets/index-new.js": "new script" });
    expect(await (await site.request("./")!).text()).toBe("new page");
    // The files of a new version are not in the copy, so they come from the network.
    expect(await (await site.request("./assets/index-new.js")!).text()).toBe("new script");
    network.current = async () => new Response("broken", { status: 503 });
    expect(await (await site.request("./")!).text()).toBe(page());
  });

  it("does not wait long for a network that does not answer", async () => {
    const network = { current: online() };
    const site = start(worker(), network);
    await site.install();
    vi.useFakeTimers();
    network.current = () => new Promise(() => {});
    let shown: string | null = null;
    void site.request("./")!.then(async (answer) => (shown = await answer.text()));
    await vi.advanceTimersByTimeAsync(2900);
    expect(shown).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(shown).toBe(page());
  });

  it("removes its old copies and nobody else's", async () => {
    const caches = fakeCaches();
    for (const name of ["splitbrief-old", "another-project"]) caches.stores.set(name, new Map());
    const site = start(worker(), { current: online() }, caches);
    await site.install();
    expect(site.scope.skipWaiting).toHaveBeenCalledOnce();
    await site.activate();
    expect([...caches.stores.keys()].sort()).toEqual(["another-project", `splitbrief-${filesToKeep(dist).version}`]);
  });

  it.each<[string, Network]>([
    ["a file is missing", async (address) => (address.endsWith(".css") ? new Response("", { status: 404 }) : online()(address))],
    ["the server still gives the page of the version before", online({ "./": "old page" })],
    ["the network goes away", offline],
  ])("keeps the old copy, and no half of a new one, when %s", async (_, network) => {
    const caches = fakeCaches();
    const old = new Map([[SITE, new Response("old page")]]);
    caches.stores.set("splitbrief-old", old);
    const site = start(worker(), { current: network }, caches);
    await expect(site.install()).rejects.toThrow();
    expect(site.scope.skipWaiting).not.toHaveBeenCalled();
    expect([...caches.stores]).toEqual([["splitbrief-old", old]]);
  });

  it("leaves other sites, other folders and anything sent alone", () => {
    const site = start(worker(), { current: offline });
    expect(site.request("https://elsewhere.example/")).toBeNull();
    expect(site.request("https://example.org/another/")).toBeNull();
    expect(site.request("./", { method: "POST", body: "x" })).toBeNull();
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync(join(root, "public", "manifest.webmanifest"), "utf8")) as {
    start_url: string;
    scope: string;
    theme_color: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  it("points inside its own folder, so it works in any", () => {
    for (const address of [manifest.start_url, manifest.scope, ...manifest.icons.map((icon) => icon.src)]) {
      expect(new URL(address, SITE).href.startsWith(SITE), address).toBe(true);
    }
  });

  it("has every icon in the size it says", () => {
    for (const { src, sizes, type } of manifest.icons) {
      const path = join(root, "public", src);
      expect(existsSync(path), src).toBe(true);
      if (type !== "image/png") continue;
      // Width and height are the first two numbers of a PNG's header.
      const header = readFileSync(path);
      expect(`${header.readUInt32BE(16)}x${header.readUInt32BE(20)}`, src).toBe(sizes);
    }
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });

  it("has the colour of the icon", () => {
    expect(readFileSync(join(root, "public", "icon.svg"), "utf8")).toContain(manifest.theme_color);
  });
});
