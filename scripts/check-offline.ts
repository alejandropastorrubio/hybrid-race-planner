// Checks in Chrome that the built site opens without a connection after one
// visit, and that a new version replaces the old one on the next visit.
// scripts/check-page.ts runs it with its other cases.

import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { openPage } from "./browser.ts";
import { filesToKeep } from "./offline-plugin.ts";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

/** A server like GitHub Pages: the site lives in a folder, and browsers may keep each file for ten minutes. */
class Host {
  /** What it was asked for, as "GET /folder/file". */
  readonly asked: string[] = [];
  /** A page to give instead of the published one, as a cache on the way does for some minutes after a publication. */
  stalePage: Buffer | null = null;
  private server: Server | null = null;
  private port = 0;
  private readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
  }
  get site(): string {
    return `http://127.0.0.1:${this.port}/folder`;
  }
  async up(): Promise<void> {
    const server = createServer((request, response) => {
      const { pathname, search } = new URL(request.url ?? "/", "http://x");
      this.asked.push(`${request.method} ${pathname}${search}`);
      const name = pathname.startsWith("/folder/") ? pathname.slice("/folder/".length) || "index.html" : null;
      const file = name === null ? "" : resolve(this.directory, name);
      if (!file.startsWith(this.directory) || !existsSync(file)) return void response.writeHead(404).end();
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "max-age=600" });
      response.end(name === "index.html" && this.stalePage ? this.stalePage : readFileSync(file));
    });
    await new Promise<void>((done) => server.listen(this.port, "127.0.0.1", done));
    const address = server.address();
    if (address && typeof address === "object") this.port = address.port;
    this.server = server;
  }
  /** From here on nobody answers, as with the phone in flight mode. */
  async down(): Promise<void> {
    const { server } = this;
    if (!server) return;
    this.server = null;
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

/** Changes the page and the name of its script, as a build with new code does, and brings the list of files up to date. */
function publishNewVersion(directory: string): void {
  const before = filesToKeep(directory);
  const script = Object.keys(before.files).find((file) => file.endsWith(".js"))!;
  const renamed = script.replace(/\.js$/, "-new.js");
  renameSync(join(directory, script), join(directory, renamed));
  const page = join(directory, "index.html");
  writeFileSync(page, readFileSync(page, "utf8").replace(script, renamed).replace("<head>", '<head><meta name="version" content="new" />'));
  const after = filesToKeep(directory);
  const worker = join(directory, "sw.js");
  const code = readFileSync(worker, "utf8");
  writeFileSync(worker, code.replace(JSON.stringify(before.files), JSON.stringify(after.files)).replace(before.version, after.version));
}

export async function checkOffline(chromePort: number, dist = resolve(import.meta.dirname, "..", "dist")): Promise<string[]> {
  const problems: string[] = [];
  const directory = mkdtempSync(join(tmpdir(), "check-offline-"));
  cpSync(dist, directory, { recursive: true });
  const host = new Host(directory);
  await host.up();
  const page = await openPage(chromePort, host.site);
  try {
    const reload = async () => {
      await page.evaluate("window.__old = true");
      await page.send("Page.reload");
      await page.waitFor("!window.__old && document.readyState === 'complete' && document.body.children.length > 0", "the page to load again");
    };
    const kept = () => page.evaluate<string>("caches.keys().then((names) => names.filter((name) => name.startsWith('splitbrief-')).join())");
    const isNew = () => page.evaluate<boolean>("document.querySelector('meta[name=version]') !== null");
    /** Goes from the invented race to a card, which needs every file of the site. */
    const use = async (when: string) => {
      const title = await page.evaluate<string>("document.title");
      if (!title.startsWith("Splitbrief")) return void problems.push(`${when}, the page does not open: "${title}"`);
      await page.evaluate("document.getElementById('example').click()");
      await page.waitFor("!document.getElementById('splits').hidden", `the invented race ${when}`);
      await page.evaluate("document.getElementById('make').click()");
      await page.waitFor("document.getElementById('card-image').naturalWidth === 1080", `the card ${when}`);
      const colour = await page.evaluate<string>("getComputedStyle(document.getElementById('make')).backgroundColor");
      if (colour === "rgba(0, 0, 0, 0)") problems.push(`${when}, the page has no styles`);
    };

    await page.evaluate("caches.open('another-project').then(() => true)");
    await page.waitFor("navigator.serviceWorker.getRegistration().then((r) => r?.active?.state === 'activated')", "the copy of the site");
    const first = filesToKeep(directory).version;
    if ((await kept()) !== `splitbrief-${first}`) problems.push(`after one visit, the copies are "${await kept()}"`);

    const { installabilityErrors } = await page.send<{ installabilityErrors: Array<{ errorId: string }> }>("Page.getInstallabilityErrors");
    // The check runs in a private window, where Chrome never installs anything.
    const errors = installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== "in-incognito");
    if (errors.length > 0) problems.push(`the page cannot go to the home screen: ${errors.join(", ")}`);

    await host.down();
    await reload();
    await use("without a connection");

    // The new scripts are there, but a cache on the way still gives the old page.
    host.stalePage = readFileSync(join(directory, "index.html"));
    publishNewVersion(directory);
    await host.up();
    await reload();
    await page.evaluate("navigator.serviceWorker.getRegistration().then((r) => r.update()).catch(() => {})");
    await page.waitFor("navigator.serviceWorker.getRegistration().then((r) => !r.installing && !r.waiting)", "the update to give up");
    if ((await kept()) !== `splitbrief-${first}`) problems.push(`with an old page and new scripts, the copies are "${await kept()}"`);
    await page.send("Network.clearBrowserCache");
    await host.down();
    await reload();
    await use("without a connection, after half an update");

    host.stalePage = null;
    await host.up();
    await reload();
    if (!(await isNew())) problems.push("the next visit with a connection still shows the old version");
    const second = filesToKeep(directory).version;
    await page.waitFor(`caches.keys().then((names) => names.includes("splitbrief-${second}") && !names.includes("splitbrief-${first}"))`, "the new copy to replace the old one");
    await use("with the new version");

    await host.down();
    await reload();
    if (!(await isNew())) problems.push("without a connection, the old version comes back");
    await use("with the new version and without a connection");

    if (!(await page.evaluate<boolean>("caches.has('another-project')"))) problems.push("the copy of another project was deleted");
    const strange = host.asked.filter((request) => !/^GET \/folder\/[\w./-]*$/.test(request));
    if (strange.length > 0) problems.push(`requests that are not for a file of the site: ${strange.join(", ")}`);
    for (const blocked of await page.evaluate<string[]>("window.__blocked")) problems.push(`blocked by the content security policy: ${blocked}`);
  } catch (error) {
    // What was found before it stopped may be the reason.
    problems.push(String(error));
  } finally {
    page.close();
    await host.down();
    rmSync(directory, { recursive: true, force: true });
  }
  return problems;
}
