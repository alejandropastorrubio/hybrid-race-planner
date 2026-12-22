# Journal

Newest first. One entry per run of the daily agent.

## 2026-12-22: foundations, parsers, splits, plan, card and a first page

Four workers (worker 1 and three subagents). Eleven items merged into `claude/daily`, each checked by a different worker than its author: H1 to H11. 241 tests pass and the build passes.

### What changed

| Item | Author | Checked by | What |
| --- | --- | --- | --- |
| H1 Skeleton | worker-1 | worker-3 | Vite 8, TypeScript 7, Vitest 5, CI workflow, shared types in `src/types.ts`. |
| H2 Synthetic files | worker-3 | worker-1 | `npm run fixtures` writes 3 scenarios (race-fast, race-steady, simulation) as TCX with laps, TCX without laps, GPX and true splits. Same seed, same bytes. |
| H3 TCX parser | worker-2 | worker-4 | `src/parsers/tcx.ts` on a small XML reader of our own, `src/parsers/xml.ts`. |
| H4 GPX parser | worker-4 | worker-3 | `src/parsers/gpx.ts`, distance by haversine. |
| H5 FIT parser | worker-4 | worker-1 | `src/parsers/fit.ts`, a decoder of our own (records and laps, CRC checked). |
| H6 Splits from laps | worker-3 | worker-1 | `src/splits/laps.ts`: lines laps up with the 16 segments, handles warm-up, missed and extra presses. |
| H7 Splits from pace | worker-2 | worker-3 | `src/splits/pace.ts`: dynamic programming on a 5 s grid. Also reads TCX times without a zone as UTC. |
| H8 Pacing plan | worker-1 | worker-4 | `src/plan.ts`: 16 whole-second targets that add up to the finish time. |
| H9 Languages | worker-1 | worker-4 | `src/i18n/`: `t(language, key, params)`; a missing text fails the type check and the tests. |
| H10 Debrief card | worker-4 | worker-1 | `src/card.ts`: 1080 x 1350 canvas, text at least 36 px. |
| H11 The page | worker-2 | worker-1 | `index.html`, `src/main.ts`, `src/app/session.ts`. A Content-Security-Policy allows only the site's own files. |

### Results

- Splits without laps, mean / max boundary error: TCX 2.6-3.6 s / 11-18 s, GPX 6.5-8.7 s / 10-25 s on the three synthetic files (`npx vitest run tests/splits-pace.test.ts --reporter=verbose`).
- Splits with laps, 150 simulated files per case: 0 wrong with every lap pressed (lap boundaries 1.9 s mean, 6.0 s max) and with one missed press; 1 wrong with two missed presses; 19 wrong with one extra press, of which 1 is marked confident (`npx vitest run tests/splits-laps.test.ts --silent=false`). "Wrong" means a boundary more than 60 s off.
- The page: `scripts/check-page.ts` takes race-fast.laps.tcx, race-steady.nolaps.tcx and simulation.gpx to a card at 375 px in headless Chrome, and fails on any request after load. The server sent only three files: the page, one CSS and one JS file. Build: 37.1 kB JS (14.2 kB gzip), 2.5 kB CSS.
- Speed: a 4.55 MB TCX with 14,400 samples parses in 136 ms; 20,000 GPX points in 110 ms; a 9.7 h file at 1 Hz splits by pace in 237 ms.

### Dependencies

- `typescript` 7.1.2, `vite` 8.4.5, `vitest` 5.1.2 (H1): the build and test tools. Dev only.
- `@types/node` 22.20.7 (H2, MIT): lets the fixture script import `node:fs` with type checking. Side effect: Node globals also type-check in `src/`, so tsc will not catch browser code that uses `process`.
- FIT: no library. The decoder is written from the FIT protocol published in Garmin's FIT SDK; no SDK code was copied, so no third-party licence applies. It falls under the licence chosen in H16.

### Facts and failures worth keeping

- Vitest 5.1.2 needs Node 22.12 or later; `engines` and the README say so (found by worker-3 in the H1 check).
- Tests run in Node, where `DOMParser` does not exist. That is why the XML readers are our own rather than adding jsdom.
- `npm run fixtures` uses `node --experimental-strip-types`; scripts may only `import type` from `src/`.
- GPX distance summed from raw positions overestimates: 10,022 / 10,890 / 12,035 m against a true 8,480 / 8,480 / 9,980 m, mostly 2.5 m GPS jitter at stations. Averaging positions over 15 s helps; over 25 s or more it cuts corners and makes runs 750 m or shorter.
- Splits from laps cannot tell an extra press during the last station from a press at the finish followed by standing still; about 10 of the 19 extra-press failures are this case.
- The synthetic run 6 ends with 18 s of walking at the same speed as the station after it, so pace alone cannot place that boundary; H7 flags it, and the TCX results say "not confident".
- The card's split table overlaps when a segment and its difference are both an hour or more. The page refuses segments and targets of an hour or more.
- The scratchpad is shared by all workers: prefix scratch files with the worker number. Never run `vitest --root /`: it scanned the filesystem and a process was killed for lack of memory.
- Merge commit 6367ba7 has git's default message, without the Co-Authored-By line. It was not rewritten.

### Not verified

- No real watch file has been read by any parser (H14).
- Keyboard-only and screen-reader use, Safari and Firefox (H12).
- The browser's own "Choose file" button follows the browser language, not the page's. Parser error reasons still appear in English (H17).
- The Spanish and Catalan texts were written by the agents and not reviewed by a native speaker.

### Next

H12 (mobile and accessibility pass) is now ready, then H13. The follow-ups H17 to H20 came out of the checks.

### Questions for Alejandro

- Needs Alejandro: H14. One real watch file, in the format your watch exports, to test locally. It will never be committed.
- Needs Alejandro: H16. A licence and a public name. Until then nobody may reuse the code.
- Please read the Spanish and Catalan texts in `src/i18n/es.ts` and `src/i18n/ca.ts`.
- The station movement distances in `scripts/make-race-files.ts` (0, 50, 50, 80, 0, 200, 100 and 0 m) are assumptions. Should they be checked against a public rulebook?

## 2026-12-18: set up

Repository created with its roadmap and these rules. The daily agent starts tomorrow.
