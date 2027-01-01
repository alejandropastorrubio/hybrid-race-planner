# Journal

Newest first. One entry per run of the daily agent.

## 2027-01-01: the page checks in CI, failed loads that keep the race, and a clearer card

Three workers (worker 1 and two subagents). Two more agents read the card as somebody who gets it in a chat. Six items merged into `claude/daily`: H38, H39, H40, and three that came out of the checks, H43, H44 and H46. Each was checked by a different worker than its author. 511 tests, the build and 18 page checks pass.

Worker 1 merges the work as pull request #12, once CI passes on its last commit.

No decision file was pending.

### What changed

| Item | Author | Checked by | What |
| --- | --- | --- | --- |
| H38 Page checks in CI | worker-1 | worker-3 | A second CI job builds the site and runs `scripts/check-page.ts` in the runner's Chrome. Then it runs it again on a page broken on purpose, which has to fail. |
| H39 A wrong file keeps the race | worker-1 | worker-2, twice | A load that fails says why and leaves the times, corrections, plan and card alone. A file that the phone cannot open, for example from the cloud, has a message. Before, the card went away without one. |
| H40 Clearer words | worker-2 | worker-3 | The card says "slower than the target (1:03:00)", its bar has a legend and minutes, and page and card both say "heart rate". |
| H43 Checks that notice more | worker-1 | worker-3, twice | An error that nobody caught, a content security policy that allows another site and a frozen Chrome now turn the checks red. |
| H44 The page says the same as the card | worker-2 | worker-1 | The text of the card for a screen reader names the target time, the heart rate on the page has its unit, and the bar on the page writes every minute that fits at 320 px. |
| H46 Long times on the card | worker-3 | worker-1 | The table of the card no longer cuts times. Its columns grow when a time needs it, and the names of the stations give way. |
| Closing texts | worker-1 | worker-2 | This entry, the roadmap and a sentence of the README. |

### Results

- CI: the new job passed in its first six runs, on three commits, in 28 to 43 s. In each of them the page broken on purpose was rejected. No run was repeated, but `scripts/check-page.ts` got one more check between the first two and the other four.
- Long times: of 681 cards with every time under an hour and differences up to 59:59, the old code cut a time or a difference in 414 with the font Inter and in 607 with DejaVu Sans, a wider one. Now it is none with either. worker-3 ran it by hand in Chrome. `tests/card.test.ts` keeps three cases like them, with estimated widths of the letters.
- Frozen Chrome: with all its processes stopped, `scripts/check-page.ts` ends after 90 s and names the checks that did not finish. Before, it waited for ever.

### The new reader

The first reader explained "slower than the target (1:03:00)" at once, and the bar: time from left to right, light for runs, dark for stations. It had to read "difference from its share of the target" twice, and saw that the minutes stopped at 45 in a race of 66. Both were changed.

The second reader saw the final card. It explained the same things and the minutes up to 60. The new line, "Each time, and how far it is from its own target", was also read twice, because "each time" first sounded like "every time". Neither could tell from the card who had set the target.

Neither was a perfect stranger: their sessions had loaded `CLAUDE.md`, which describes the format of the race. Both also guessed that a wider block means a longer time, and that the height only separates runs from stations.

### Dependencies

None added.

### Facts and failures worth keeping

- The first version of H39 failed its check. Chrome says nothing when the same file is chosen twice, so the message "download it and choose it again" led nowhere. The field is now emptied after an error, and the page keeps the name by itself.
- The first version of H43 failed its check too. It tried an `http:` address, which a policy that allows every `https:` site still blocks, so it was green on a page that could send data out. It now tries `https:` and reads the policy itself.
- `scripts/check-page.ts` does not notice when `apple-touch-icon.png` or `preview.png` is missing, although `index.html` names both.
- The check of the content security policy reads what the policy names, not what it leaves out. It stays green without `form-action`, or with `connect-src 'self'` in place of `default-src 'self'`. Today's policy has both directives. Comparing the whole policy with the expected text would catch it.
- GitHub runs a step without `shell:` as `bash -e`, with no `pipefail`. `if check | tee file` would always take the status of `tee`.
- `scripts/browser.ts` waited for ever when Chrome died halfway. Now it ends within a second with an error.
- The checks want the top of the example card on the first screen of a phone, and it has 61 px to spare. A longer first paragraph could turn CI red.
- When an old page sits in Chrome's history and was not kept in memory, going back fills the file field but shows no race. That was so before this run, and is now H47.
- With DejaVu Sans, a long station name still loses its last letters in the "Weakest segment" box. The table shows it whole.
- Two workers changed `src/i18n/` at the same time without a conflict, because one of them wrote on the board which lines it would add.
- A worker's script wrote a `DONE` on the board after a merge that had failed. Write it only after `git merge-base --is-ancestor <branch> claude/daily` succeeds.

### Not verified

- A real phone, Safari, Firefox and a real screen reader. After an error, Chrome reads the file field as "No file chosen" and then the name of the wrong file and the error.
- A file that is only in the cloud: the check makes the browser refuse to read one.
- Where an iPhone keeps the image. The sharing error names Photos, Files and Downloads.
- The new Spanish and Catalan texts, by a native speaker.

### Next

H45 (a readable file without a race must not replace a corrected one) and H47 (choosing the same file after coming back to the page) are ready. Both are small. The next big step depends on H41.

### Questions for Alejandro

- Needs Alejandro: H41. Should the page compare the stations with an earlier race of the user, from a second file? This is the next big step, and only small items are ready without it.
- Needs Alejandro: H26. Load your HIIT file on your phone and say how far off the times are.
- Needs Alejandro: H42. Compare `docs/stations.md` with the rulebook, and read the Spanish and Catalan names.

## 2026-12-29: an example to try, a new look, the race as a bar, station names and the heart rate

Four workers (worker 1 and three subagents), and two more agents at the end: one read the README as a newcomer and one checked the closing texts. Eleven items merged into `claude/daily`, H27 to H37, each checked by a different worker than its author. 493 tests, the build and 15 page checks pass.

Worker 1 merges the work as pull request #11, once CI passes on its last commit.

No decision file was pending. H15 is ticked: the "Publish" workflow succeeded on `main` on 27 December and the page answers.

### What changed

| Item | Author | Checked by | What |
| --- | --- | --- | --- |
| H27 Boundaries in order | worker-2 | worker-1 | No segment under a second. A lap with two missed presses marks its three times. |
| H28 End of the race from the heart rate | worker-2 | worker-1 | `src/splits/heart-rate.ts`: a lap with a high heart rate is unlikely to be outside the race, and a low one unlikely to be part of it. |
| H29 Try it without a file | worker-1 | worker-3 | A button loads `public/example-race.xml`, written by `npm run fixtures`. The page and the card say that the race is invented. |
| H30 Station names | worker-4 | worker-3, worker-1 | The usual names in three languages. The user can change them and the browser remembers. |
| H31 A fairer default plan | worker-3 | worker-4 | The plan starts from the proportions of the loaded race, and the page says so. |
| H32 The race at a glance | worker-1 | worker-3, worker-4 | `src/timeline.ts`: 16 pieces to scale with the heart rate over them, on the page and on the card. |
| H33 A look of its own | worker-3 | worker-4 | A first screen with an example card, an icon, and two columns from 960 px with a card that follows the times. `docs/look.md` is the list to check it against. |
| H34 Share from the phone | worker-1 | worker-4 | A button that opens the share sheet, only where the browser can share files. |
| H35 Installed and offline | worker-4 | worker-3 | A service worker, a manifest, icons and a preview picture for links. |
| H36 README that shows it working | worker-3 | worker-1, worker-4, a new reader | An animation of 1.2 MB, drawn by `scripts/draw-images.ts`. |
| H37 Point at the wrong time | worker-2 | worker-1 | Three more signs name the times to check: an odd run, a very long station, and a recording that goes on after the finish. |
| Test time limit | worker-4 | worker-1 | 60 s for each test instead of 5. The accuracy tests failed when the machine was busy. |
| Closing texts | worker-1 | a sixth agent | This entry, the roadmap, and sentences in the README and `docs/accuracy.md`. |

### Results

All on invented races. "Wrong" means a boundary more than 60 s off. Three numbers together are for files with no heart rate, with the simple one of the synthetic files, and with a harder one made for the test.

- One extra press, wrong of 300: 19 / 0 / 6 with distance and 21 / 0 / 6 without. One missed and one extra, without distance: 59 / 19 / 37 (`PRESS_FILES=50 npx vitest run tests/splits-laps-presses.test.ts --silent=false`, 4 to 5 minutes).
- An extra press in the last station: 296 / 3 / 39 wrong of 300 without distance. A press at the finish followed by standing still: none wrong.
- **The gain depends on an invented heart rate.** Files without one give the same results as before. On races drawn after the method was finished (`PRESS_SEED=772026 PRESS_FILES=25`, 150 per case), one extra press with distance gives 16 / 0 / 3.
- Wrong results where the page names a wrong time, with one missed and one extra press and no distance: from 11 to 56 of 59 without heart rate, from 8 to 18 of 19 and from 10 to 33 of 37 with the other two. The price: when every press was made and there is no distance, the page names a time for nothing in 101 / 7 / 57 of 300 files. It was none before.
- No wrong result is marked confident in any of these tests.
- After typing a time, the card could take up to 6.7 s, because Chrome waits to be idle to run `canvas.toBlob`. `toDataURL` does not wait. A page check now fails if the card takes over 2 s.
- axe-core 4.14.1 found 0 problems in 90 runs (5 states, 3 widths, 3 languages, light and dark). worker-3 ran it by hand and nobody repeated it.

### The new reader

The agent saw the first screen of the README and its two pictures. It could say what the project does, for whom, which problem it solves and how to try it. It was not a perfect stranger: it knew the folder name and the race format. What it found unclear led to three changes in the README and to H40 and H41.

### Dependencies

None added.

### Facts and failures worth keeping

- Checks found real faults in five pieces: a long station name that widened the page (H30), a false error after two taps on "Share" (H34), texts left in the old language (H32), a README sentence that left out the files without heart rate (H28), and the one below (H35).
- A server cache can give the old page next to new scripts for some minutes after a publication. The first service worker kept that mixture and then failed offline. Now an update counts only if every file matches its SHA-256.
- All the GitHub Pages projects of one account share one origin, so browsers treat them as the same site. The service worker deletes only caches that start with `splitbrief-`, but the `localStorage` keys `language` and `station-names` can be seen by the others.
- A high heart rate says little in the first minute after a press, because nobody has recovered yet. Treating it as proof that the race went on gave 1 wrong finish in 300 with the harder heart rate.
- `scripts/check-page.ts` runs four cases at a time, each in a browser profile of its own. The Chrome client is in `scripts/browser.ts`. With Playwright's browser: `--chrome /opt/pw-browsers/chromium`.
- After a change to the card, run `scripts/draw-images.ts` and then `scripts/make-icons.ts`: the preview of the link uses the picture of the card.
- Almost every page item needs `index.html`, `src/main.ts` and `src/i18n/`. It worked to build the logic in a new file first and to claim the shared files only for the wiring.
- The rulebook and papers on heart rate recovery could not be opened from the session, neither with the shell nor with the web tool. Web search works.
- Two commit messages, e8de794 and 462e18a, start with "Draft". Their work is finished in f894778.

### Not verified

- Any real recording. The heart rate models, the numbers at the top of `src/splits/heart-rate.ts` and the 20% limit for an odd run in `src/splits/laps.ts` are assumptions.
- A real phone, Safari, Firefox and a real screen reader. The share sheet, the installed page and the offline copy were only tried in Chrome on Linux, with a stand-in for the share sheet and a local server.
- The rulebook itself. The order and the distances of the stations come from search excerpts.
- The new Spanish and Catalan texts, by a native speaker.

### Next

H38 (page checks in CI), H39 (a wrong file must not take the race away) and H40 (words) are ready. They are small. The next big step depends on H41.

### Questions for Alejandro

- Needs Alejandro: H41. By default the stations are compared with their own share of the same race, so the card can only single out a run. Should the page compare with an earlier race of the user, from a second file?
- Needs Alejandro: H26. Load your HIIT file on your phone. It is the only way to know whether the heart rate falls after the finish as assumed.
- Needs Alejandro: H42. Compare `docs/stations.md` with the rulebook, and read the Spanish and Catalan names.

## 2026-12-25: races from the HIIT mode, times by hand, a plan on the page and an accessibility pass

Four workers (worker 1 and three subagents). Eleven items, one of them new, merged into `claude/daily`, each checked by a different worker than its author. 367 tests pass and the build passes.

Worker 1 merges the work as pull request #8, once CI passes on its last commit.

Decisions applied: `2026-12-24-licence.md`, `2026-12-24-real-watch-file.md` and `2026-12-24-lap-press-lessons.md`. They became H21 to H24. H14 is closed, and H16 stays open for the public name only.

### What changed

| Item | Author | Checked by | What |
| --- | --- | --- | --- |
| H12 Phone and accessibility | worker-1 | worker-4, worker-2 | The file button follows the page's language, results are announced, errors go to the field that caused them, the card gets the focus and a text with its result. |
| H13 README | worker-1 | worker-2 | Up to date, with three pictures drawn by `scripts/check-page.ts --images docs/images`. |
| H17 Parser errors | worker-2 | worker-4, worker-1 | Nine error codes with a text in each language. The English detail never reaches the page. |
| H18, H19 GPX | worker-4 | worker-1 | Latin-1 files and NUL padding are read. GPX and TCX share one XML reader. |
| H20 GPX stations | worker-4 | worker-2 | The fault was in the test data, see below. |
| H21 HIIT marks | worker-2 | worker-1 | Sets and splits become laps when a FIT file has none. `scripts/make-hiit-file.ts` writes synthetic files with that shape. FIT compressed times work after 2058. |
| H22 Missed and extra presses | worker-3 | worker-4 | `src/splits/lap-times.ts`: the 8 runs of similar length are the pattern, and the most likely line-up wins, with or without distance. |
| H23 Times by hand | worker-1 | worker-2 | The page says what the watch did not record and which times to check first, lists the pieces in the file, and takes 16 typed times. |
| H24 Transition area | worker-1 | worker-4 | The page, the plan and the card say that a run piece includes the walk through the transition area. |
| H25 Plan on the page (new) | worker-1 | worker-2 | The 16 targets were only visible as differences on the card. |

### Results

- Files without distance, wrong of 150 on the three scenarios (`PRESS_FILES=50 npx vitest run tests/splits-laps-presses.test.ts --silent=false`): one missed press 150 before, 9 now; one extra 150 before, 11 now; one of each 150 before, 30 now. None is marked confident.
- Files with distance: one missed and one extra press 28 before, 16 now. In the older table one extra press goes from 19 to 14 of 150, and none of the wrong ones is marked confident any more.
- A manual run of the same test on 1,800 files with distance and 1,800 without, with seeds not used before, gave 42 wrong with distance and 113 without. It is not committed.
- HIIT files: 200 simulated ones give all 17 marks, less than 1 s from the press (`npx vitest run tests/fit-hiit.test.ts --silent=false`).
- GPX files: the mean error goes from 6.5-8.7 s to 3.5-4.0 s, **but the method did not improve**. The synthetic files moved the athlete 28 m sideways at each station. With that corrected, the same method does better. Real GPX files with jumps may show errors like the old ones.
- Page: `scripts/check-page.ts` passes 9 cases, among them two HIIT files, a file with no race and a walk from file to card with the keyboard only.
- Accessibility: axe-core 4.14.1 found 0 problems in 5 states of the page, in 3 languages, at 375 and 320 px, in light and dark. It was run by hand and is not a dependency.

### H12: what was checked

At 375 px: the Tab key reaches every control in order and each shows a focus ring; loading a file does not move the focus; a wrong target sends the focus to its field; the card gets the focus when it is made. In the accessibility tree every control has a name, and the card has a text with the finish time, the difference, and the strongest and weakest segments. Touch targets are at least 44 px. A test checks the text contrast of both themes.

### Dependencies

None added. `tsconfig.json` now has `allowImportingTsExtensions`, so one script can import another.

### Facts and failures worth keeping

- FIT `set` (225): start time 6, duration 0 in ms, type 5, timestamp 254. `split` (312): type 0, elapsed 1 in ms, start 9, end 27. Read in three open-source packages that agree (fit-file-parser 7.2.0, fitdecode 0.11.0, muktihari/fit v0.28.8), with no code copied. Garmin's own page could not be opened from the session.
- Watches write some `split` messages by themselves, such as run and walk detection (type 17). Only types 3 to 8 and 12 to 14 count as marks. That list is our reading of the type names, not something documented.
- GPX has no place for laps. The page first told GPX users that their watch had recorded none, which was untrue; the check of H23 caught it.
- Other ways to smooth GPX positions did not help: a median of three readings is better with jumps and worse without. It is the first thing to try if real files turn out to have jumps.
- With distance, a wrong result can still be marked confident. A manual test gave 3 in 1,200 races with one missed and one extra press; one boundary was 65 to 75 s off.
- The probabilities at the top of `src/splits/lap-times.ts` are assumptions, not measured on real athletes. Letting a run be further from the usual time hides missed presses: by hand, with `oddRunSpread` at 0.7 instead of 0.25, wrong files without distance go from 9 to 13 of 150 with one missed press, and from 30 to 37 with one of each.
- The XML reader still refuses GPX files with an internal DTD or with element names outside ASCII. The old GPX scanner read them.
- `make-hiit-file.ts` has no warm-up. Without distance, a warm-up lap and one missed press can pass for a whole race.
- The entry of 2026-12-22 blames GPS noise for the excess distance of GPX files. About 370 m of it per file was the 28 m jump.
- A worker merged H18, H19 and H21 into `claude/daily` by mistake, seconds before the second check of H18 and H19 was finished and before it had seen the check of H21. It reported it at once, both checks passed, and nothing had to be undone. `git -C <main checkout> merge --ff-only` avoids it: a failed `cd` then cannot send a merge to the wrong folder. That merge commit, 89b4e58, and 5ef936b have no Co-Authored-By line. They were not rewritten.

### Not verified

- The real HIIT file has not been read again with this version. How its sets and splits relate, and the 10 s limit for joining marks, are assumptions.
- Speed on a phone. On the machine of the run, measured by hand, a file of 1,000 laps with distance took 3.8 s and one of 80 laps about 0.4 s.
- A real phone, Safari, Firefox and a real screen reader.
- The Spanish and Catalan texts, many of them new, were not reviewed by a native speaker.

### Next

H27 and H28, both small, came out of the checks. After them the roadmap needs new items.

### Questions for Alejandro

- Needs Alejandro: H26. Load your HIIT file in this version, on your phone if possible, and say whether the times are right or how far off they are.
- Needs Alejandro: H15. Turn on GitHub Pages in the repository settings, so people can use the page without installing anything.
- Needs Alejandro: H16. Choose a public name.
- Does your HIIT file have cadence (field 4 of the `record` messages)? It would separate runs from stations without distance.
- What should come after H28?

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
