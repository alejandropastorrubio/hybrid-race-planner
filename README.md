# Hybrid race planner

**Load the file from your sports watch and see where you won and lost time in a race of 8 runs and 8 workout stations.**

<img src="docs/images/card.png" alt="Debrief card: finish time, strongest and weakest segment, and the time of each run and station against the plan" width="380">

*A card made from an invented race.*

## The problem

After a hybrid race, your watch gives you one long recording. What you want to know is simpler: how long each run and each station took, where you lost time, and what pace you need next time.

## What it does

1. **Reads your watch file** (FIT, TCX or GPX).
2. **Finds the 8 runs and 8 stations**, from the laps you pressed or, without them, from your pace. You can correct any time by hand.
3. **Makes a pacing plan** for the finish time you want.
4. **Draws a card** to save and share, like the one above.

It works in Spanish, Catalan and English. **Your file never leaves your device**: everything runs in the browser, with no server and no account.

## Does it work?

It is a first working version.

- **On invented races:** it finds the splits with an average error of 3 to 9 seconds without laps. With laps, it handles a missed press well, but one extra press still confuses it in 19 of 150 races. See [the measurements](docs/accuracy.md).
- **On real files:** one has been tried so far. The file was read correctly, but it was recorded in a mode that saves no laps and no distance, and the page does not support that yet. It is next on the list.

## Try it

There is no public page yet. To run it on your computer you need [Node.js](https://nodejs.org) 22.12 or later:

```bash
npm ci        # install
npm run dev   # open the address it prints
```

No file at hand? Use one from `tests/fixtures/synthetic/`.

For development: `npm test` runs the tests, `npm run build` builds the site and `npm run fixtures` rewrites the invented races.

## Learn more

- [How well it finds the splits](docs/accuracy.md)
- [What comes next](ROADMAP.md) and [what was done each day](JOURNAL.md)

The code is under the [MIT licence](LICENSE).

Much of the code is written by AI agents on a schedule. One agent builds each piece and a different one checks it: [how they work](docs/workers.md).
