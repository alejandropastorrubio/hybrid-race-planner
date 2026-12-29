# How well it finds the splits

The [README](../README.md) is the short version.

Measured on synthetic files only, so these numbers say the method works on data shaped like our assumptions, not on real watches.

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
| 2 missed presses | 0 | 9.2 s |
| 1 extra press | 14 | 7.2 s |

One of the three scenarios has a missed press of its own, except in the rows with missed presses, so a third of the "1 extra press" files have both.

### Missed and extra presses, with and without distance

Some watch modes record no distance, so there only the times can say which piece is a run. `PRESS_FILES=50 npx vitest run tests/splits-laps-presses.test.ts --silent=false` prints the numbers below, in about half a minute. Each cell is the number of wrong files out of 150. "Scenarios" are the three sets of paces used while the method was written. "Varied" athletes have paces and station times drawn at random around them. Both groups were looked at while the method was written, so neither is a blind test.

| Case | With distance: scenarios / varied | Without distance: scenarios / varied |
| --- | --- | --- |
| Every press | 0 / 0 | 0 / 0 |
| 1 missed | 0 / 1 | 9 / 13 |
| 1 extra, in the middle of a lap | 11 / 8 | 11 / 10 |
| 1 extra, button pressed twice | 0 / 0 | 0 / 0 |
| 1 missed and 1 extra in the middle of a lap | 16 / 13 | 30 / 29 |
| 1 missed and 1 pressed twice | 0 / 1 | 9 / 13 |

No wrong file was marked confident here. With other files it can happen, though rarely: an extra press close to a missed one can pass for it. A file without distance is never marked confident, right or wrong. No result had a run under two minutes; when no other line-up is possible, the run gets a warning.

Most wrong files, 44 of 50 with distance and 99 of 124 without, have the wrong start or end of the race. These cases look the same in the file, so the method picks the likelier one and can be wrong:

- An extra press during the last station, or a press at the finish followed by standing still. Both leave one lap too many at the end, and neither adds distance.
- Without distance, a warm-up or cool-down lap, or a run or a station. For example, a warm-up, 16 segments and one missed press leave 16 pieces with likely times. The method then takes the warm-up for run 1.
- Without distance, a missed press next to a very long station. Either of the two long pieces can be the one that hides the press.

How likely a missed or an extra press is, and how much the runs of one athlete differ, are assumptions written at the top of `src/splits/lap-times.ts`. They were not measured on real athletes.

## Test data

There is no external data. Every test file is synthetic and written by `npm run fixtures` (`scripts/make-race-files.ts` and `scripts/make-hiit-file.ts`); the same seed gives the same bytes. The race that the page offers to somebody without a file, `public/example-race.xml`, is the `race-fast` file without coordinates. Station movement distances in `make-race-files.ts` and the short rests in `make-hiit-file.ts` are assumptions, not taken from a rulebook.
