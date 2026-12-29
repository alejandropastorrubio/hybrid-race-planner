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
| 1 extra press | 1 | 7.2 s |

One of the three scenarios has a missed press of its own, except in the rows with missed presses, so a third of the "1 extra press" files have both. Before the heart rate was used, 14 of those files were wrong.

### Missed and extra presses, with and without distance

Some watch modes record no distance, so there only the times and the heart rate can say which piece is a run. `PRESS_FILES=50 npx vitest run tests/splits-laps-presses.test.ts --silent=false` prints the numbers of this section and the next, in a few minutes. Each cell is the number of wrong files out of 150. "Scenarios" are the three sets of paces used while the method was written. "Varied" athletes have paces and station times drawn at random around them. Both groups were looked at while the method was written, so neither is a blind test.

| Case | With distance: scenarios / varied | Without distance: scenarios / varied |
| --- | --- | --- |
| Every press | 0 / 0 | 0 / 0 |
| 1 missed | 0 / 1 | 0 / 5 |
| 1 extra, in the middle of a lap | 0 / 0 | 0 / 0 |
| 1 extra, button pressed twice | 0 / 0 | 0 / 0 |
| 1 missed and 1 extra in the middle of a lap | 2 / 2 | 7 / 12 |
| 1 missed and 1 pressed twice | 0 / 1 | 0 / 5 |

**These numbers are too good for a real race**, because the heart rate of the synthetic files is easy to read. The next section says how much depends on it.

No wrong file was marked confident here. With other files it can happen, though rarely: an extra press close to a missed one can pass for it. A file without distance is never marked confident, right or wrong. No result had a run under two minutes; when no other line-up is possible, the run gets a warning.

Most wrong files that are left, 27 of the 29 without distance and all 6 with it, have the right start and end and a wrong boundary in the middle. Two things look alike in them: one long station, often the last, and a run and a station with no press in between. An extra press elsewhere can then make up the count, and the 16 pieces look like a race.

How likely a missed or an extra press is, and how much the runs of one athlete differ, are assumptions written at the top of `src/splits/lap-times.ts`. They were not measured on real athletes.

### How much depends on the heart rate

An extra press during the last station and a press at the finish followed by standing still look the same in the laps: one lap too many at the end, with no distance in it. The heart rate tells them apart. It stays up in the first and falls in the second. In the same way, a warm-up or a cool-down has a lower heart rate than a run. `src/splits/heart-rate.ts` compares each lap with the middle heart rate of the recording.

The gain depends on how the heart rate behaves, so the same files were read with three versions of it:

- **None:** the file has no heart rate. These are also the results of the method before it used one.
- **Simple:** the one of the synthetic files. It follows the effort in about 30 s, and falls as fast after the finish.
- **Harder:** it moves more between segments, takes 90 s to recover, the warm-up and the cool-down are closer to the race, and the reading wanders by a few beats.

Each cell is the number of wrong files out of 300, scenarios and varied athletes together:

| Case | With distance: none / simple / harder | Without distance: none / simple / harder |
| --- | --- | --- |
| Every press | 0 / 0 / 0 | 0 / 0 / 0 |
| 1 missed | 1 / 1 / 1 | 22 / 5 / 18 |
| 1 extra, in the middle of a lap | 19 / 0 / 6 | 21 / 0 / 6 |
| 1 extra, button pressed twice | 0 / 0 / 0 | 0 / 0 / 0 |
| 1 missed and 1 extra in the middle of a lap | 29 / 4 / 8 | 59 / 19 / 37 |
| 1 missed and 1 pressed twice | 1 / 1 / 1 | 22 / 5 / 18 |
| 1 extra, in the last station | 296 / 0 / 35 | 296 / 3 / 39 |
| Press at the finish, then 1 to 5 minutes standing still | 0 / 0 / 0 | 0 / 0 / 0 |

Without a heart rate the method always takes the likelier ending, which is a press at the finish. That is why it is wrong in almost every race of the row before the last. With one, 87% of them come out right even in the harder version.

Both versions of the heart rate are invented, and so are the numbers at the top of `src/splits/heart-rate.ts`. They were chosen after looking at results on files like these. Nobody has checked them against a real recording. A short press just before the end of the race is the hardest case: after a few seconds nobody's heart rate has come down.

## Test data

There is no external data. Every test file is synthetic and written by `npm run fixtures` (`scripts/make-race-files.ts` and `scripts/make-hiit-file.ts`); the same seed gives the same bytes. The race that the page offers to somebody without a file, `public/example-race.xml`, is the `race-fast` file without coordinates. Station movement distances in `make-race-files.ts` and the short rests in `make-hiit-file.ts` are assumptions, not taken from a rulebook.
