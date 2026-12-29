// Draws the pictures that a phone needs for the home screen, from
// public/icon.svg, and writes them next to it.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/make-icons.ts [--chrome /usr/bin/google-chrome]

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openPage, serve, startChrome, type Cdp } from "./browser.ts";

const { values: options } = parseArgs({ options: { chrome: { type: "string", default: "google-chrome" } } });

const directory = resolve(import.meta.dirname, "..", "public");
const icon = readFileSync(join(directory, "icon.svg"), "utf8");
/** The colour of the square behind the bars. */
const background = /<rect[^>]*fill="(#[0-9a-f]{6})"/.exec(icon)?.[1];
if (!background) throw new Error("icon.svg has no background.");

/**
 * `size` pixels on each side. With `full`, the background reaches the corners
 * and the icon keeps `full` of the width: phones cut their own shape out of it.
 */
async function draw(page: Cdp, size: number, full?: number): Promise<Buffer> {
  const url = `data:image/svg+xml,${encodeURIComponent(icon)}`;
  const data = await page.evaluate<string>(`(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = ${size};
    const context = canvas.getContext("2d");
    const image = new Image(${size}, ${size});
    image.src = ${JSON.stringify(url)};
    await image.decode();
    const side = ${size * (full ?? 1)};
    if (${full !== undefined}) {
      context.fillStyle = "${background}";
      context.fillRect(0, 0, ${size}, ${size});
    }
    context.drawImage(image, (${size} - side) / 2, (${size} - side) / 2, side, side);
    return canvas.toDataURL("image/png").split(",")[1];
  })()`);
  return Buffer.from(data, "base64");
}

const { server, origin } = await serve();
const chrome = await startChrome(options.chrome);
try {
  const page = await openPage(chrome.port, origin);
  for (const [name, size, full] of [
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    // Android may cut away everything outside a circle of 80% of the width.
    ["icon-maskable-512.png", 512, 0.8],
    // iPhones round the corners themselves and paint transparent ones black.
    ["apple-touch-icon.png", 180, 1],
  ] as const) {
    const picture = await draw(page, size, full);
    writeFileSync(join(directory, name), picture);
    console.log(`public/${name}: ${size} px, ${(picture.length / 1024).toFixed(1)} kB`);
  }
  page.close();
} finally {
  chrome.stop();
  server.close();
}
process.exit(0);
