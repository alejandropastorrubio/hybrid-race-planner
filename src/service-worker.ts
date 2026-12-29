// Keeps a copy of the site on the device, so that it opens without a
// connection after the first visit. It is built into /sw.js, on its own and
// without imports. It never sees the user's files: the page reads those
// itself and sends them nowhere.
//
// The page itself comes from the network when there is one, so a new version
// shows on the next visit. Its scripts and styles have their version in their
// names, so for everything else the copy goes first.

/** The parts of the service worker's world that this file uses. TypeScript has them in a library that clashes with the page's. */
interface Scope {
  addEventListener(type: "install" | "activate", listener: (event: WaitingEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: RequestEvent) => void): void;
  skipWaiting(): Promise<void>;
  registration: { scope: string };
}
interface WaitingEvent {
  waitUntil(work: Promise<unknown>): void;
}
interface RequestEvent extends WaitingEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
const worker = globalThis as unknown as Scope;

// scripts/offline-plugin.ts writes these two after the build: the address of
// each file with the SHA-256 of its content, and a version for all of them.
const FILES = "__FILES__" as unknown as Record<string, string>;
const VERSION = "__VERSION__";

// Other sites can share this address, such as the author's other projects on
// GitHub Pages, and they see the same caches. The name says which are ours.
const PREFIX = "splitbrief-";
const CACHE = PREFIX + VERSION;

/** The page has one address, and this is its copy. */
const PAGE = "./";
/** How long to wait for a slow network before the copy opens, in milliseconds. */
const PATIENCE = 3000;

worker.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const kept = await Promise.all(Object.entries(FILES).map(async ([file, hash]) => [file, await fetchExactly(file, hash)] as const));
      const cache = await caches.open(CACHE);
      await Promise.all(kept.map(([file, response]) => cache.put(file, response)));
      await worker.skipWaiting();
    })(),
  );
});

/**
 * The file with this content, or an error. Right after a publication a server
 * can still give an old page next to new scripts, and a copy with both would
 * not work. The error stops the update: the old copy stays, and the browser
 * tries again on the next visit.
 */
async function fetchExactly(file: string, hash: string): Promise<Response> {
  // "reload" goes past the browser's own cache, which can hold the old version.
  const response = await fetch(file, { cache: "reload" });
  const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (!response.ok || hex !== hash) throw new Error(`${file} is not the one of version ${VERSION}.`);
  return response;
}

worker.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
      await Promise.all(old.map((name) => caches.delete(name)));
    })(),
  );
});

worker.addEventListener("fetch", (event) => {
  const { request } = event;
  const { scope } = worker.registration;
  // Only what this site asks of itself. The rest goes on as if this file did not exist.
  if (request.method !== "GET" || !request.url.startsWith(scope)) return;
  const address = request.url.split(/[?#]/)[0];
  event.respondWith(address === scope || address === `${scope}index.html` ? pageFirstFromNetwork(request) : copyFirst(request));
});

async function pageFirstFromNetwork(request: Request): Promise<Response> {
  const copy = await copyOf(PAGE);
  if (!copy) return fetch(request);
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), PATIENCE);
  try {
    const fresh = await fetch(request.url, { cache: "no-cache", signal: patience.signal });
    // A server in trouble is no better than no server.
    return fresh.ok ? fresh : copy;
  } catch {
    return copy;
  } finally {
    clearTimeout(timer);
  }
}

async function copyFirst(request: Request): Promise<Response> {
  return (await copyOf(request.url)) ?? fetch(request);
}

function copyOf(address: string): Promise<Response | undefined> {
  return caches.match(address, { cacheName: CACHE, ignoreVary: true });
}
