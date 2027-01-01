# Splitbrief

[![Tests](https://github.com/alejandropastorrubio/hybrid-race-planner/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/alejandropastorrubio/hybrid-race-planner/actions/workflows/test.yml) [![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

**Load the file from your sports watch and see where you won and lost time in a race of 8 runs and 8 workout stations.**

In a hybrid race you run about 1 km, do a workout such as rowing or pushing a sled, and repeat that 8 times. Your watch gives you one long recording. Splitbrief turns it into the time of each run and each station, compares them with the finish time you want, plans the pace to reach it, and makes a training plan for your weak points. It works best if you pressed the lap button when you entered and left each station, and tries to manage without.

**[Open the page](https://alejandropastorrubio.github.io/hybrid-race-planner/)**: nothing to install, no account, and your file stays on your device. No file at hand? It has an invented race to try.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/times.png"><img src="docs/images/demo.png" alt="Animation: one tap loads an invented race, the page shows its 16 times and a plan, and makes the card" width="270"></picture> <img src="docs/images/card.png" alt="Debrief card: finish time, strongest and weakest segment, and the time of each run and station against the target" width="380">

*From an invented race to its card, a picture to save or share. The card compares every time with the target you type on the page.*

## What it does

1. **Reads your watch file** (FIT, TCX or GPX).
2. **Finds the 8 runs and 8 stations**, from the laps you pressed or, without them, from your pace. It draws them as one bar, to scale, with your heart rate over it. You can correct any time by hand, and change the names of the stations.
3. **Makes a pacing plan** with a target for each run and station, for the finish time you want. It starts from how you shared out your time in that race, and you can change it.
4. **Draws a card** to save and share, like the one above.
5. **Makes a training plan** of 4 weeks for up to 3 weak points. Type your place in each station, if your results show it, and the page finds where most of the others were faster. Or choose the points yourself. When you come back, the next session is at the top of the page.

If it cannot find the race, it says what the watch did not record and lets you type the 16 times.

A run here goes from the start line, or from leaving a station, to entering the next station. It includes the walk through the transition area, the space between the running track and the stations, so it is longer than your time for 1 km.

It works in Spanish, Catalan and English. **Your file and what you type never leave your device**: everything runs in the browser, with no server and no account. After the first visit it also opens without a connection, and a phone can keep it on its home screen.

## Does it work?

It is a first working version.

- **On invented races:** without laps, it finds the splits with an average error of 3 to 4 seconds. With laps, one missed or one extra press confuses it in at most 1 of 300 races when the heart rate is easy to read, in 6 when it is harder, and in 19 when the file has none. If the watch saved the presses but no distance, both in the same race confuse it in 19, 37 and 59 of 300. In all those cases it says that it is not sure, and in most of them it points at a time that is wrong. See [the measurements](docs/accuracy.md).
- **On real files:** one has been tried so far, with an earlier version. The watch had recorded it in its interval (HIIT) mode, which saves no laps and no distance, and the page found nothing. It can now read the button presses of that mode, but this has only been tested on invented files.
- **The training plan:** its rules are tested, but nobody has followed it yet and no coach has reviewed it. See [how it is made](docs/training.md).
- **On a phone:** checked at phone size in Chrome, with the keyboard alone and with an automatic accessibility check. Not yet tried on a real phone, in Safari or Firefox, or with a real screen reader.

## Try it

Open [the page](https://alejandropastorrubio.github.io/hybrid-race-planner/) and load your file. No file at hand? Press "Or try an invented race".

To run it on your computer you need [Node.js](https://nodejs.org) 22.12 or later:

```bash
npm ci        # install
npm run dev   # open the address it prints
```

For development: `npm test` runs the tests, `npm run build` builds the site and `npm run fixtures` rewrites the invented races. After a build, `node --experimental-strip-types scripts/check-page.ts` checks the page in Chrome, as GitHub does after every change ([the list for its look](docs/look.md) is for the eye), and `scripts/draw-images.ts`, run the same way, draws the pictures above.

## Learn more

- [How well it finds the splits](docs/accuracy.md)
- [How the training plan is made, and what supports it](docs/training.md)
- [What comes next](ROADMAP.md) and [what was done each day](JOURNAL.md)

The code is under the [MIT licence](LICENSE).

Much of the code is written by AI agents on a schedule. One agent builds each piece and a different one checks it: [how they work](docs/workers.md).
