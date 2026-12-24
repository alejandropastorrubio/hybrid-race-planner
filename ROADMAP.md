# Roadmap

Each item says what it needs first, which files it changes and when it is done. Items with nothing left under "Needs" can be built at the same time. Put tests for a new module in a new test file. `docs/workers.md` explains how the work is shared.

## Agreed interfaces

H1 creates these types in `src/types.ts`. Everything else is built on them.

- **`Activity`:** `points` (time in seconds from the start, and distance in metres, heart rate, latitude and longitude when present) and `laps` (start and end in seconds).
- **`Segment`:** `kind` (`run` or `station`), `index` from 1 to 8, and start and end in seconds.
- **`Plan`:** a target in seconds for each segment, plus the assumptions used.
- **Parsers:** `parse(file: ArrayBuffer) => Activity`. They throw an error the user can understand when a file is not valid.

## Foundations

- [x] **H1. Skeleton.** Vite and TypeScript, no backend, unit tests, a CI build on GitHub Actions and the types above.
  Needs: nothing. Files: project configuration, `src/types.ts`, `.github/workflows/test.yml`.
  Done when: the tests and the build run from a fresh clone with one command each.
- [x] **H2. Synthetic race files.** A script that writes TCX and GPX files for races and training simulations with known splits.
  Needs: H1. Files: `scripts/make-race-files.ts`, `tests/fixtures/`.
  Done when: it writes the same files twice with the same seed, with and without laps, plus a JSON file with the true splits.

## Reading the file

Each parser is tested on a small handwritten file of its own, so none waits for H2.

- [x] **H3. TCX parser.**
  Needs: H1. Files: `src/parsers/tcx.ts`.
  Done when: laps, heart rate and distance are read, and a broken file gives a clear error.
- [x] **H4. GPX parser.**
  Needs: H1. Files: `src/parsers/gpx.ts`.
  Done when: distance is computed from coordinates and a broken file gives a clear error.
- [x] **H5. FIT parser.** A small, maintained, permissively licensed library, or a minimal one of our own.
  Needs: H1. Files: `src/parsers/fit.ts`.
  Done when: it reads a synthetic FIT file made by the tests, and the choice and its licence are in the journal.

## Splits and plan

- [x] **H6. Splits from laps.** Find the 8 runs and 8 stations from lap times.
  Needs: H2. Files: `src/splits/laps.ts`.
  Done when: its error against the true splits is measured on every synthetic file with laps.
- [x] **H7. Splits without laps.** Find them from pace and pauses.
  Needs: H2. Files: `src/splits/pace.ts`.
  Done when: its error is measured on every synthetic file, and it says when it is not sure.
- [x] **H8. Pacing plan.** From a target finish time to a target for each segment.
  Needs: H1. Files: `src/plan.ts`.
  Done when: the targets add up to the finish time, each assumption can be changed, and the method is explained in plain words.

## Interface

- [x] **H9. Languages.** Spanish, Catalan and English texts behind one function.
  Needs: H1. Files: `src/i18n/`.
  Done when: a test fails if any language is missing a text.
- [x] **H10. Debrief card.** An image to share with splits, strongest and weakest segments, and the difference from the plan.
  Needs: H1. Files: `src/card.ts`.
  Done when: it is drawn in the browser from made-up segments and is readable at phone size.
- [x] **H11. The page.** Load a file, correct the splits, set a target and get the card.
  Needs: H3, H4, H6, H7, H8, H9 and H10. Files: `index.html`, `src/main.ts`, `src/style.css`.
  Done when: a synthetic file goes all the way to a card, and no request leaves the browser after the page loads.
- [ ] **H12. Mobile and accessibility pass.**
  Needs: H11. Files: `src/main.ts`, `src/style.css`.
  Done when: it works with a keyboard and a screen reader at 375 pixels wide, with the checks listed in the journal.
- [ ] **H13. Write-up** for the README with screenshots made from synthetic data.
  Needs: H12. Files: `README.md`, `docs/images/`.

## Follow-ups found in checks

Small items found while peers checked this run's work. None is claimed.

- [ ] **H17. Parser messages in every language.** `ParseError` messages are English sentences shown inside a translated text. Give `ParseError` a code and translate each code in `src/i18n/`.
  Needs: H3, H4, H5, H9. Files: `src/types.ts`, `src/parsers/`, `src/i18n/`, `src/main.ts`.
  Done when: no English text appears on the page in Spanish or Catalan for any parser error the tests can trigger.
- [ ] **H18. Parser edge cases.** A GPX file declared ISO-8859-1 is rejected; a NUL byte after `</gpx>` reads as incomplete; FIT compressed timestamps use 32-bit signed bitwise maths and break after 2058 (use `t - t % 32`).
  Needs: H4, H5. Files: `src/parsers/gpx.ts`, `src/parsers/fit.ts`, their tests.
  Done when: a test for each case fails on the old code and passes on the new.
- [ ] **H19. One XML reader.** `gpx.ts` scans XML with its own regular expressions while `tcx.ts` uses `src/parsers/xml.ts`. Move GPX onto `xml.ts`.
  Needs: H18. Files: `src/parsers/gpx.ts`.
  Done when: all GPX tests pass unchanged and the regex scanner is gone.
- [ ] **H20. GPX stations come out short.** On the synthetic GPX files stations come out about 15 s short in `splitsFromPace`. Also fix two misleading comments in `src/splits/pace.ts` (`bestCuts` after-race comment; `minimumSteps` holds seconds).
  Needs: H7. Files: `src/splits/pace.ts`, `tests/splits-pace.test.ts`.
  Done when: the mean GPX boundary error printed by `npx vitest run tests/splits-pace.test.ts --reporter=verbose` drops below its current 6.5-8.7 s without raising the TCX error, or the journal reports a clear negative result.

## Needs Alejandro

- [ ] **H14. A real file.** Needs Alejandro: which watch and export format, and one real file to test locally. It is never committed.
- [ ] **H15. GitHub Pages.** Needs Alejandro: turn it on in the repository settings once H11 is done.
- [ ] **H16. Licence and name.** Needs Alejandro: choose a licence and a public name. Until there is a licence, nobody may reuse the code.
