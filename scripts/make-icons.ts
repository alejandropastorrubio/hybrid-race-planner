// Draws the pictures that other programs show for the page, and writes them in
// public/: the icons for the home screen, from public/icon.svg, and the preview
// for a link shared in a chat, from the card of the README.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/make-icons.ts [--chrome /usr/bin/google-chrome]

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { en } from "../src/i18n/en.ts";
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

/** The preview for a shared link, in the shape that chats and social networks ask for. */
async function drawPreview(page: Cdp): Promise<Buffer> {
  const [width, height] = [1200, 630];
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const card = readFileSync(join(directory, "..", "docs", "images", "card.png")).toString("base64");
  const { frameTree } = await page.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
  // The words are the English ones of the page. A link has one preview for every language.
  const html = `<!doctype html><style>
    body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: ${background}; color: #fff; font-family: system-ui, sans-serif; }
    main { position: absolute; left: 72px; top: 0; bottom: 0; width: 520px; display: flex; flex-direction: column; justify-content: center; }
    main svg { width: 120px; height: 120px; margin-left: -18px; }
    h1 { font-size: 84px; line-height: 1; margin: 24px 0 28px; letter-spacing: -0.02em; }
    p { font-size: 38px; line-height: 1.3; margin: 0; text-wrap: balance; }
    img { position: absolute; right: 64px; top: 50%; width: 440px; border-radius: 24px; transform: translateY(-50%); }
  </style><main>${icon}<h1>${en.appTitle}</h1><p>${en.introTitle}.</p></main><img src="data:image/png;base64,${card}">`;
  await page.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
  await page.waitFor("document.images.length === 1 && document.images[0].complete", "the card");
  const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
  return Buffer.from(data, "base64");
}

function save(name: string, picture: Buffer): void {
  writeFileSync(join(directory, name), picture);
  console.log(`public/${name}: ${(picture.length / 1024).toFixed(1)} kB`);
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
    save(name, await draw(page, size, full));
  }
  save("preview.png", await drawPreview(page));
  page.close();
} finally {
  chrome.stop();
  server.close();
}
process.exit(0);
