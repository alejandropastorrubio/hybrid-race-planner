// A Vite plugin for src/service-worker.ts: builds it into dist/sw.js and,
// once every file of the site is written, tells it which ones to keep and
// which version they are.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const WORKER = "sw.js";

/** The pictures in PNG are for the home screen and for links in other apps. The page uses none. */
const isKept = (name: string) => name !== WORKER && !/^[^/]+\.png$/.test(name);

const sha256 = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");

/** The files the page needs, as addresses relative to it with the SHA-256 of each, and a version that changes when any of them does. */
export function filesToKeep(directory: string): { files: Record<string, string>; version: string } {
  const names = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1).split(sep).join("/"))
    .filter(isKept)
    .sort();
  // The page is kept under its address, which is the folder.
  const address = (name: string) => (name === "index.html" ? "./" : `./${name.split("/").map(encodeURIComponent).join("/")}`);
  const files = Object.fromEntries(names.map((name) => [address(name), sha256(readFileSync(join(directory, name)))]));
  return { files, version: sha256(JSON.stringify(files)).slice(0, 12) };
}

export function offline(): Plugin {
  let root = "";
  let directory = "";
  return {
    name: "offline",
    apply: "build",
    config: () => ({
      build: {
        rolldownOptions: {
          input: { index: "index.html", sw: "src/service-worker.ts" },
          output: {
            entryFileNames: (chunk: { name: string }) => (chunk.name === "sw" ? WORKER : "assets/[name]-[hash].js"),
          },
        },
      },
    }),
    configResolved(config) {
      root = config.root;
      directory = resolve(root, config.build.outDir);
    },
    closeBundle() {
      const path = join(directory, WORKER);
      const { files, version } = filesToKeep(directory);
      const code = readFileSync(path, "utf8");
      const filled = code.replace(/(["'`])__FILES__\1/, () => JSON.stringify(files)).replace(/__VERSION__/, () => version);
      if (/__FILES__|__VERSION__/.test(filled) || filled === code) throw new Error(`${WORKER} has no place for the list of files.`);
      if (/\b(import|export)\b/.test(filled)) throw new Error(`${WORKER} must not depend on other files.`);
      writeFileSync(path, filled);
    },
  };
}
