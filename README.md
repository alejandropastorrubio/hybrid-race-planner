# Hybrid race planner

Plan and review hybrid fitness races of 8 km of running and 8 workout stations. Load the file from your watch to get your splits, a pacing plan for your target time and a debrief card to share. Everything runs in the browser: your file is never uploaded.

**Status:** starting. Nothing to try yet. See [ROADMAP.md](ROADMAP.md) and [JOURNAL.md](JOURNAL.md).

## Run it locally

Needs Node.js 22.12 or later (Vitest 5 requires it).

```bash
npm ci          # install the pinned dependencies
npm test        # unit tests (Vitest)
npm run build   # type check and build the static site into dist/
npm run dev     # local server while developing
```
