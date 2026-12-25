# First real watch file: read the marks of the HIIT mode

Status: applied 2026-12-25
Date: 2026-12-24
Resolves: the watch and format question of H14 in `ROADMAP.md`

The watch is a Garmin Forerunner and the export is the original FIT file. One real race was tested on Alejandro's computer with the code of pull request 2. The file stays there and is never committed. This note describes its shape and holds nothing personal.

## What was found

- **The FIT reader works.** It read every record, and the number of records and the length of the activity match an independent decoder.
- **The page finds no race.** The race was recorded in the watch's HIIT mode. That mode writes no `lap` messages, and the distance is present but stays at zero in every record. Neither way of finding splits has anything to use.
- **The button presses are there, in other messages.** They are in `set` (message 225) and `split` (message 312). A press often leaves a rest set of a few seconds, so there are more sets than presses.
- **The marks alone are not enough.** In this file some presses are missing and some are extra. By chance they leave 16 pieces once the short ones are merged. `splitsFromLaps` then lines them up one to one, without a warning, and gives a 1 km run that lasts under a minute. It does say that it is not confident.

## To apply it

Add these items to `ROADMAP.md`, before the write-up:

1. **Marks from the HIIT mode.** When a FIT file has no laps, read the `set` and `split` messages as marks, and merge the pieces of a few seconds into a neighbour. Test it on a synthetic FIT file with this shape, written by a script.
2. **Impossible splits.** When there is no usable distance, and zero everywhere counts as none, check the times. A 1 km run of under two minutes needs a warning, and a different line-up should be tried.
3. **Times by hand.** When no race is found, or the result is not confident, let the user type or correct the 16 times, starting from the marks in the file. Say in plain words what was missing, for example that the watch recorded no laps and no distance, and suggest a mode with laps for next time.

Leave H14 open. The splits still have to be compared with the race's real times, which Alejandro will give. Never fetch them from a website.
