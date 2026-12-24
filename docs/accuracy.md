# How well it finds the splits

The [README](../README.md) is the short version.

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

## Test data

There is no external data. Every test file is synthetic and written by `npm run fixtures` (`scripts/make-race-files.ts`); the same seed gives the same bytes. Station movement distances in that script are assumptions, not taken from a rulebook.
