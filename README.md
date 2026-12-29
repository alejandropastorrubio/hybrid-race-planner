# Splitbrief

**Load the file from your sports watch and see where you won and lost time in a race of 8 runs and 8 workout stations.**

**[Open the page](https://alejandropastorrubio.github.io/hybrid-race-planner/)**: nothing to install, no account.

<img src="docs/images/card.png" alt="Debrief card: finish time, strongest and weakest segment, and the time of each run and station against the plan" width="380">

*A card made from an invented race.*

## The problem

After a hybrid race, your watch gives you one long recording. What you want to know is simpler: how long each run and each station took, where you lost time, and what pace you need next time.

## What it does

1. **Reads your watch file** (FIT, TCX or GPX).
2. **Finds the 8 runs and 8 stations**, from the laps you pressed or, without them, from your pace. You can correct any time by hand.
3. **Makes a pacing plan** with a target for each run and station, for the finish time you want. It starts from how you shared out your time in that race, and you can change it.
4. **Draws a card** to save and share, like the one above.

<img src="docs/images/times.png" alt="The page with the time of each run and station, ready to correct" width="240"> <img src="docs/images/plan.png" alt="The page with the target time, the settings of the plan and the target of each run and station" width="240">

If it cannot find the race, it says what the watch did not record and lets you type the 16 times.

A run here goes from the start line, or from leaving a station, to entering the next station. It includes the walk through the transition area, the space between the running track and the stations, so it is longer than your time for 1 km.

It works in Spanish, Catalan and English. **Your file never leaves your device**: everything runs in the browser, with no server and no account.

## Does it work?

It is a first working version.

- **On invented races:** without laps, it finds the splits with an average error of 3 to 4 seconds. With laps, it copes with one missed press. One extra press confuses it in 0 of 300 races with the heart rate of our invented files, in 6 when that heart rate is harder to read, and in 19 without one. If the watch saved the presses but no distance, one missed and one extra press in the same race confuse it in 19, 37 and 59 of 300. In all those cases it says that it is not sure. See [the measurements](docs/accuracy.md).
- **On real files:** one has been tried so far, with an earlier version. The watch had recorded it in its interval (HIIT) mode, which saves no laps and no distance, and the page found nothing. It can now read the button presses of that mode, but this has only been tested on invented files.
- **On a phone:** checked at phone size in Chrome, with the keyboard alone and with an automatic accessibility check. Not yet tried on a real phone, in Safari or Firefox, or with a real screen reader.

## Try it

Open [the page](https://alejandropastorrubio.github.io/hybrid-race-planner/) and load your file. No file at hand? Press "Or try an invented race".

To run it on your computer you need [Node.js](https://nodejs.org) 22.12 or later:

```bash
npm ci        # install
npm run dev   # open the address it prints
```

For development: `npm test` runs the tests, `npm run build` builds the site and `npm run fixtures` rewrites the invented races. After a build, `node --experimental-strip-types scripts/check-page.ts` checks the page in Chrome, and adding `--images docs/images` draws the pictures above.

## Learn more

- [How well it finds the splits](docs/accuracy.md)
- [What comes next](ROADMAP.md) and [what was done each day](JOURNAL.md)

The code is under the [MIT licence](LICENSE).

Much of the code is written by AI agents on a schedule. One agent builds each piece and a different one checks it: [how they work](docs/workers.md).
