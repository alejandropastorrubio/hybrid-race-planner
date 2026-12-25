# How well it finds the splits

The [README](../README.md) is the short version.

Measured on synthetic files only (`scripts/make-race-files.ts`), so these numbers say the method works on data shaped like our assumptions, not on real watches.

Without laps, from pace (`npx vitest run tests/splits-pace.test.ts --reporter=verbose`). Error of the 17 boundaries against the true splits:

| File | TCX without laps: mean / max | GPX: mean / max |
| --- | --- | --- |
| race-fast | 2.6 s / 15 s | 3.8 s / 9 s |
| race-steady | 3.1 s / 18 s | 3.5 s / 18 s |
| simulation | 3.6 s / 11 s | 4.0 s / 11 s |

On 20 more simulated GPX races per scenario the mean error is 4.0, 3.5 and 4.4 s and the largest is 21 s (same command). A GPX result with no warning can still have a boundary off by about 20 s: the distance is noisy, so the walk in or out of a station may be counted on the wrong side. This happened, by more than 15 s, at 4 of 1,020 boundaries.

Until 25 December 2026 the GPX column said 6.5 to 8.7 s, with every station about 15 s short. The method did not improve since then. The synthetic files were wrong: they moved the athlete 28 m sideways between two samples at the start and end of each station, which the averaging of positions turned into running. The files now follow a path without jumps. A real GPX file with jumps, for example from a race indoors, could show errors like the old ones.

With laps (`npx vitest run tests/splits-laps.test.ts --silent=false`), on 150 simulated files per case. A file is "wrong" when any boundary is more than 60 s off:

| Case | Wrong | Mean error of estimated boundaries |
| --- | --- | --- |
| Every lap pressed | 0 | 7.1 s (lap boundaries: 1.9 s) |
| 1 missed press | 0 | 9.1 s |
| 2 missed presses | 1 | 10.1 s |
| 1 extra press | 19 | 7.1 s |

## Test data

There is no external data. Every test file is synthetic and written by `npm run fixtures` (`scripts/make-race-files.ts`); the same seed gives the same bytes. Station movement distances in that script are assumptions, not taken from a rulebook.
