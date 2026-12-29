// Draws the pictures of the README from the built page and the invented race
// that comes with it: the animation, a still of the times for readers who
// asked their system for less motion, and the card.
//
// Usage (after npm run build; needs Google Chrome or Chromium):
//   node --experimental-strip-types scripts/draw-images.ts [--chrome /usr/bin/google-chrome] [--out docs/images]

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { decodePng, encodeApng, type Frame } from "./apng.ts";
import { type Cdp, openPage, serve, startChrome, typeInto } from "./browser.ts";

const { values: options } = parseArgs({
  options: {
    chrome: { type: "string", default: "google-chrome" },
    out: { type: "string", default: resolve(import.meta.dirname, "..", "docs", "images") },
  },
});

const TARGET = "1:03:00";
/** The size of the animation in pixels of the page, and how many image pixels make one of them. */
const SCREEN = { width: 375, height: 680, scale: 1.6 };

interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

async function screenshot(page: Cdp, clip?: Clip): Promise<Buffer> {
  const { data } = await page.send<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    ...(clip && { clip, captureBeyondViewport: true }),
  });
  return Buffer.from(data, "base64");
}

const loadExample = async (page: Cdp) => {
  await page.evaluate("document.getElementById('example').click()");
  await page.waitFor("!document.getElementById('splits').hidden", "the invented race");
};

const makeCard = async (page: Cdp) => {
  await page.evaluate("document.getElementById('make').click()");
  await page.waitFor(
    "!document.getElementById('card').hidden && document.getElementById('card-image').naturalWidth === 1080",
    "the card",
  );
};

/** The way from the button to the card, as a finger would do it. */
async function animation(page: Cdp): Promise<Buffer> {
  const { width, height, scale } = SCREEN;
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: true });
  await page.send("Emulation.setScrollbarsHidden", { hidden: true });
  // No smooth scrolling of its own: each step is a frame of ours.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.evaluate("document.activeElement.blur()");

  const frames: Frame[] = [];
  const show = async (milliseconds: number) => {
    frames.push({ ...decodePng(await screenshot(page)), milliseconds });
  };
  /** Scrolls until the top of `selector` is `above` pixels under the top of the screen. */
  const scrollTo = async (selector: string, above: number) => {
    const [from, to] = await page.evaluate<[number, number]>(
      `(() => {
        const end = document.documentElement.scrollHeight - innerHeight;
        const y = document.querySelector("${selector}").getBoundingClientRect().top + scrollY - ${above};
        return [scrollY, Math.round(Math.max(0, Math.min(end, y)))];
      })()`,
    );
    const steps = Math.max(1, Math.min(8, Math.ceil(Math.abs(to - from) / 60)));
    for (let step = 1; step <= steps; step++) {
      const done = (1 - Math.cos((Math.PI * step) / steps)) / 2;
      await page.evaluate(`scrollTo(0, ${Math.round(from + (to - from) * done)})`);
      await show(60);
    }
  };
  /** Shows where the finger touches. */
  const touch = async (selector: string) => {
    await page.evaluate(
      `(() => {
        const box = document.querySelector("${selector}").getBoundingClientRect();
        const dot = document.createElement("div");
        dot.id = "finger";
        dot.style.cssText = "position:fixed;width:44px;height:44px;border-radius:50%;background:#1b1b1b;opacity:.35;pointer-events:none;"
          + "left:" + (box.left + box.width / 2 - 22) + "px;top:" + (box.top + box.height / 2 - 22) + "px";
        document.body.append(dot);
      })()`,
    );
    await show(450);
    await page.evaluate("document.getElementById('finger').remove()");
  };

  await page.evaluate("scrollTo(0, 0)");
  await show(1500);
  await touch("#example");
  await loadExample(page);
  await show(500);
  await scrollTo("#splits", 12);
  await show(1800);
  await scrollTo("#plan", 12);
  await show(1000);
  // With the field at the top, the 16 targets below change in sight.
  await scrollTo("#target", 24);
  await touch("#target");
  await page.evaluate(typeInto("#target", TARGET));
  await show(1500);
  await scrollTo("#make", SCREEN.height - 80);
  await show(600);
  await touch("#make");
  // The page goes to the card by itself. Going back first shows the way there.
  const stay = await page.evaluate<number>("scrollY");
  await makeCard(page);
  await page.evaluate(`document.activeElement.blur(); scrollTo(0, ${stay})`);
  await scrollTo("#card", 12);
  await show(5000);
  // Three times and then it rests on the card.
  return encodeApng(frames, 3);
}

/** The times as a phone shows them, in the shape of the animation, and the card as the page saves it. */
async function stills(page: Cdp): Promise<Array<[string, Buffer]>> {
  await loadExample(page);
  const top = await page.evaluate<number>("document.getElementById('splits').getBoundingClientRect().top + scrollY");
  const times = await screenshot(page, { x: 0, y: top - 12, width: SCREEN.width, height: SCREEN.height, scale: 1 });
  await page.evaluate(typeInto("#target", TARGET));
  await makeCard(page);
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
  return [["times.png", times], ["card.png", Buffer.from(card, "base64")]];
}

const { server, origin } = await serve();
const chrome = await startChrome(options.chrome);
try {
  const open = async () => {
    const page = await openPage(chrome.port, origin);
    await page.evaluate(typeInto("#language", "en", "change"));
    return page;
  };
  mkdirSync(options.out, { recursive: true });
  const pictures: Array<[string, Buffer]> = [["demo.png", await animation(await open())], ...(await stills(await open()))];
  for (const [name, bytes] of pictures) {
    writeFileSync(join(options.out, name), bytes);
    console.log(`${join(options.out, name)}  ${Math.round(bytes.length / 1000)} kB`);
  }
} finally {
  chrome.stop();
  server.close();
}
process.exit(0);
