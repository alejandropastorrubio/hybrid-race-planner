# Hybrid race planner

Plan and review hybrid fitness races of 8 km of running and 8 workout stations. Load the file from your watch to get your splits, a pacing plan for your target time and a debrief card to share. Everything runs in the browser: your file is never uploaded.

**Status:** a first working page. It reads FIT, TCX and GPX files, finds the 8 runs and 8 stations from laps or from pace, makes a pacing plan and draws a debrief card, in Spanish, Catalan and English. It has only been tested on synthetic files, not on a real watch file yet. See [ROADMAP.md](ROADMAP.md) and [JOURNAL.md](JOURNAL.md).

## How well it finds the splits

Measured on synthetic files only (`scripts/make-race-files.ts`), so these numbers say the method works on data shaped like our assumptions, not on real watches.

Without laps, from pace (`npx vitest run tests/splits-pace.test.ts --reporter=verbose`). Error of the 17 boundaries against the true splits:

| File | TCX without laps: mean / max | GPX: mean / max |
| --- | --- | --- |
| race-fast | 2.6 s / 15 s | 6.7 s / 10 s |
| race-steady | 3.1 s / 18 s | 6.5 s / 10 s |
| simulation | 3.6 s / 11 s | 8.7 s / 25 s |

With laps (`npx vitest run tests/splits-laps.test.ts --silent=false`), on 150 simulated files per case. A file is "wrong" when any boundary is more than 60 s off:

| Case | Wrong | Mean error of estimated boundaries |
| --- | --- | --- |
| Every lap pressed | 0 | 7.1 s (lap boundaries: 1.9 s) |
| 1 missed press | 0 | 9.1 s |
| 2 missed presses | 1 | 10.1 s |
| 1 extra press | 19 | 7.1 s |

## Data

There is no external data. Every test file is synthetic and written by `npm run fixtures` (`scripts/make-race-files.ts`); the same seed gives the same bytes. Station movement distances in that script are assumptions, not taken from a rulebook.

## Run it locally

Needs Node.js 22.12 or later (Vitest 5 requires it).

```bash
npm ci          # install the pinned dependencies
npm test        # unit tests (Vitest)
npm run build   # type check and build the static site into dist/
npm run dev     # local server while developing
npm run fixtures   # rewrite the synthetic test files
node --experimental-strip-types scripts/check-page.ts --chrome /usr/bin/google-chrome
                   # end-to-end check of the built page in headless Chrome (run npm run build first)
```
