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
- [x] **H12. Mobile and accessibility pass.**
  Needs: H11, H17, H23, H24. Files: `index.html`, `src/main.ts`, `src/style.css`, `scripts/check-page.ts`.
  Done when: it works with a keyboard and a screen reader at 375 pixels wide, with the checks listed in the journal. Checked with the accessibility tree of Chrome and axe-core; a real screen reader is part of H26.
- [x] **H13. Write-up** for the README with screenshots made from synthetic data.
  Needs: H12, H21, H22, H23, H24. Files: `README.md`, `docs/images/`.

## From the first real file

These come from Alejandro's decisions of 2026-12-24 (`docs/decisions/`). A real race was recorded in the watch's HIIT mode: no `lap` messages, a distance that stays at zero, and presses that are partly missing and partly extra. Nothing from that file is in the repository; every test uses synthetic data.

- [x] **H21. Marks from the HIIT mode.** When a FIT file has no usable laps, read its `set` (message 225) and `split` (message 312) messages as marks, and merge the pieces of a few seconds into a neighbour. The result goes in `Activity.laps`, with the new optional field `Activity.lapSource: "sets"` so the page can say where it came from. In the same file, FIT compressed timestamps use 32-bit signed bitwise maths and break after 2058: use `t - t % 32`.
  Needs: H5. Files: `src/parsers/fit.ts`, `src/types.ts`, `scripts/make-hiit-file.ts`, `tests/fit.test.ts`, `tests/fit-hiit.test.ts`.
  Done when: a synthetic FIT file with this shape (sets with short rests, no laps, zero distance), written by a script, gives the true marks, and a FIT file with real laps still uses its laps.
- [x] **H22. Extra and missed presses together, and impossible splits.** One extra and one missed press leave the right number of pieces with the wrong names. The line-up has to consider both at once, with and without distance; a distance that is zero everywhere counts as none. Without distance, use the times: a piece far too short points to an extra press, a piece far too long to a missed one. A run of under two minutes gets the warning `impossible-time` and another line-up is tried.
  Needs: H6. Files: `src/splits/laps.ts`, `tests/splits-laps.test.ts`, new test files.
  Done when: the error is measured on simulated files for every press, one missed, one extra and both together, each with and without distance; no result gives a run under two minutes without a warning; and no wrong result without distance is marked confident.
- [x] **H23. Times by hand.** When no race is found, or the result is not confident, let the user type or correct the 16 times, starting from the marks in the file. Say in plain words what was missing, for example that the watch recorded no laps and no distance, and suggest a mode with laps for next time.
  Needs: H11, H21, H22. Files: `index.html`, `src/main.ts`, `src/app/session.ts`, `src/style.css`, `src/i18n/`, `scripts/check-page.ts`.
  Done when: a synthetic HIIT file and a file with no race both reach a card through times typed by hand, and the page says what was missing in all three languages.
- [x] **H24. A run piece is more than the run.** Athletes press when they enter and leave a station, so the piece in between holds the run and the walk through the transition area. Say so on the page, in the plan and on the card, in all three languages, and do not present that piece as the time for 1 km.
  Needs: H8, H10, H11. Files: `index.html`, `src/i18n/`, `src/card.ts`, `src/plan.ts`, `tests/card.test.ts`.
  Done when: the page, the plan and the card all say it, the card stays readable at phone size in the three languages, and no text calls the piece a 1 km time.

- [x] **H25. The plan on the page.** The page asked for a target time but showed the plan only as differences on the card. Show the 16 targets, and update them as the settings change.
  Needs: H8, H23. Files: `index.html`, `src/main.ts`, `src/style.css`, `src/i18n/`, `scripts/check-page.ts`.
  Done when: the 16 targets on the page add up to the target time and follow it, checked in the browser.

## Follow-ups found in checks

Small items found while peers checked each other's work.

- [x] **H17. Parser messages in every language.** `ParseError` messages are English sentences shown inside a translated text. Give `ParseError` a code and translate each code in `src/i18n/`.
  Needs: H3, H4, H5, H9, H19, H21, H23. Files: `src/types.ts`, `src/parsers/`, `src/i18n/`, `src/main.ts`.
  Done when: no English text appears on the page in Spanish or Catalan for any parser error the tests can trigger.
- [x] **H18. GPX edge cases.** A GPX file declared ISO-8859-1 is rejected, and a NUL byte after `</gpx>` reads as incomplete.
  Needs: H4. Files: `src/parsers/gpx.ts`, `tests/gpx.test.ts`.
  Done when: a test for each case fails on the old code and passes on the new.
- [x] **H19. One XML reader.** `gpx.ts` scans XML with its own regular expressions while `tcx.ts` uses `src/parsers/xml.ts`. Move GPX onto `xml.ts`.
  Needs: H18. Files: `src/parsers/gpx.ts`.
  Done when: all GPX tests pass unchanged and the regex scanner is gone.
- [x] **H20. GPX stations come out short.** On the synthetic GPX files stations come out about 15 s short in `splitsFromPace`. Also fix two misleading comments in `src/splits/pace.ts` (`bestCuts` after-race comment; `minimumSteps` holds seconds).
  Needs: H7. Files: `src/splits/pace.ts`, `tests/splits-pace.test.ts`.
  Done when: the mean GPX boundary error printed by `npx vitest run tests/splits-pace.test.ts --reporter=verbose` drops below its current 6.5-8.7 s without raising the TCX error, or the journal reports a clear negative result.

- [x] **H27. Estimated boundaries in order.** `splitInside` in `src/splits/laps.ts` can place two estimated boundaries at the same time, or up to 2 s in the wrong order, which gives a segment of zero or negative length. It was seen only on random lap lists. Also, when one lap holds three segments, the page marks two of the three times to check instead of all of them.
  Needs: H22, H23. Files: `src/splits/laps.ts`, `src/app/session.ts`, `tests/splits-laps.test.ts`, `tests/app.test.ts`.
  Done when: no lap list in a random test gives a segment shorter than one second, the tables of `docs/accuracy.md` do not get worse, and a lap with two missed presses marks its three times.
- [x] **H28. The end of the race from the heart rate.** Most wrong results have the wrong start or end: an extra press in the last station looks the same as a press at the finish followed by standing still. The heart rate drops after the finish and may tell them apart.
  Needs: H22. Files: `src/splits/laps.ts`, `src/splits/lap-times.ts`, `tests/splits-laps-presses.test.ts`, `docs/accuracy.md`.
  Done when: the "1 extra, in the middle of a lap" row of `docs/accuracy.md` improves without making another row worse, or the journal reports a clear negative result. The synthetic heart rate follows a simple model, so say how much of the gain depends on it.
- [x] **H37. Point at the time that is wrong.** Without distance, the page always says that the splits are an estimate, but when a split is wrong it does not say which. In 60 invented HIIT races with one missed and one extra press, 14 had a boundary more than 60 s off. In 11 of them the page named no time to check, and in the other 3 it named the wrong ones. Two of the 14 ended the race about 5 minutes early.
  Two signs could help. The 8 runs of an athlete are similar, so a run far from the others, and the station next to it, should be the first times to check. And recording left over after the finish should be said on the page, with the finish as a time to check.
  Needs: H27 and H28, which change the same files. Files: `src/splits/laps.ts`, `src/splits/lap-times.ts`, `src/app/session.ts`, `src/i18n/`, `tests/splits-laps-presses.test.ts`, `tests/app.test.ts`, `docs/accuracy.md`.
  Done when: a test measures, for one extra press and for one missed and one extra without distance, how many wrong results name a wrong time, and how many right ones name a time for nothing. Both numbers are in `docs/accuracy.md`, the first goes up clearly, and no result is marked confident that was not before.

- [x] **H38. The page checks in CI.** `scripts/check-page.ts` covers things that the unit tests cannot see, but somebody has to run it by hand. The runners of GitHub Actions come with Chrome.
  Needs: H35. Files: `.github/workflows/test.yml`, `scripts/check-page.ts`.
  Done when: CI runs it after the build, a page that is broken on purpose turns CI red, and five runs in a row pass without a change.
- [x] **H39. A wrong file does not take the race away.** Loading a file that cannot be read hides the race that was on the page, with every time the user had corrected. So does the invented race when it cannot be loaded.
  Needs: H29, H33. Files: `src/main.ts`, `scripts/check-page.ts`.
  Done when: after a failed load the page shows the error, and the race, its corrections and its plan are still there.
- [x] **H40. Words a new reader tripped on.** Somebody who had not seen the project read the first screen of the README and the pictures. "Behind the plan" sounds like a plan made before the race, and it is the target typed after it. The page says "heart rate" and the card "average pulse". The bar has no legend on the card. When sharing fails, the page says to send the image from the user's photos, and an iPhone probably saves it in Files.
  Needs: H32, H33, H36. Files: `src/i18n/`, `src/card.ts`, `src/main.ts`, `docs/images/`, `public/preview.png`.
  Done when: the card says what it compares with, both use the same word in the three languages, the card stays readable at phone size, and another reader who has not seen the project can explain "behind" and the bar from the card alone.
- [x] **H43. The page checks notice more.** An error in the page that changes nothing in sight, or a page that may send data to another site, passes `scripts/check-page.ts`. When Chrome freezes, the results of the other checks are lost.
  Needs: H38. Files: `scripts/browser.ts`, `scripts/check-page.ts`.
  Done when: an uncaught error and a content security policy that is missing or allows another site each turn the checks red, and with a frozen Chrome the script ends by itself and names the checks that did not finish.
- [x] **H44. The page says the same as the card.** The card names the target time and gives the heart rate its unit. Its text for a screen reader and the page do not, and the bar on the page leaves out the last minute label of a race of 66 minutes.
  Needs: H39, H40, H43. Files: `src/main.ts`, `src/timeline.ts`, `src/i18n/`, `scripts/check-page.ts`.
  Done when: both say the same in the three languages, and the labels fit at 320 pixels.
- [x] **H46. Long times on the card.** The table of the card cuts times of 10 minutes or more when the phone's font is wide, and some from 20 minutes with Inter too. A slow station of 10 minutes is a real case.
  Needs: H40. Files: `src/card.ts`, `tests/card.test.ts`, `docs/images/`, `public/preview.png`.
  Done when: no time or difference of a segment under an hour is cut or overlaps, in the three languages and with a wide font, and no text on the card is smaller than 36 pixels.
- [ ] **H45. A file without a race.** A file that can be read but holds no race, such as a short walk, replaces a race that the user had corrected with 16 empty times. H39 only covers files that cannot be read.
  Needs: H39. Files: `src/main.ts`, `index.html`, `src/i18n/`, `scripts/check-page.ts`.
  Done when: with a race on the page, such a file leaves it alone and the page says that it found no race in the file, with a button to type the times of that file instead. Without a race on the page, everything stays as now.
- [ ] **H47. The same file after coming back.** When Chrome returns to the page without having kept it in memory, it puts the file back in the field, but the page shows no race, and choosing that file again does nothing. A phone that closes the tab to save memory may do the same. Emptying the field when it is pressed may be enough, and would replace what H39 does after an error.
  Needs: H39. Files: `src/main.ts`, `scripts/check-page.ts`.
  Done when: a check in the browser goes away, comes back without the page in memory, chooses the same file and gets its race.

## A page that shows what it does

From the review of 27 December 2026 (`docs/decisions/2026-12-27-front-of-the-project.md`). The page works, but somebody without a race file sees one button and nothing else, and the README shows still pictures. Order matters: H29 first, because the other items are easier to show with it.

- [x] **H29. Try it without a file.** A button under the file control that loads an invented race, clearly marked as invented, and goes all the way to the splits and the plan.
  Needs: H11. Files: `index.html`, `src/main.ts`, `src/app/session.ts`, `src/i18n/`, `public/`, `scripts/check-page.ts`.
  Done when: one tap shows a race in the three languages, the page says that it is not real, loading a file of one's own replaces it, and still no request leaves the site.
- [x] **H30. Real station names.** The page says "Station 1" to "Station 8". Offer the usual names in their usual order, checked against a public rulebook with the page cited, and let the user change them. The page, the plan and the card use them.
  Needs: H11. Files: `src/types.ts`, `src/i18n/`, `src/card.ts`, `src/main.ts`, `index.html`, tests.
  Done when: the card shows the names in the three languages at phone size, no text uses a race organiser's brand, and a changed name survives a reload. The order was checked through search excerpts of the rulebook, because the session could not open the document. H42 is what is left.
- [x] **H31. A plan that makes sense by default.** Every station starts with the same weight, so a plan gives a short station as much time as a long one, and the card then calls the short one the strongest. When a race is loaded, start from the proportions of that race. Without one, say that the plan splits the time equally.
  Needs: H8, H25. Files: `src/plan.ts`, `src/app/session.ts`, `src/main.ts`, `src/i18n/`, `tests/plan.test.ts`.
  Done when: with a loaded race and its own finish time as the target, the differences of the stations on the card come from rounding only, and a test holds it.
- [x] **H32. The race at a glance.** One horizontal bar with the 16 pieces to scale, runs and stations in two tones, and the heart rate over it when the file has one. On the page above the times, and on the card.
  Needs: H29. Files: a new `src/timeline.ts`, `src/card.ts`, `index.html`, `src/main.ts`, `src/style.css`, tests.
  Done when: it is readable at 375 pixels in light and dark, a text says the same for a screen reader, and it does not rely on colour alone.
- [x] **H33. A look of its own.** A short first screen that says what you get, with a picture of the card. One accent colour, an icon, and two columns on a wide screen, with the card next to the times. No external fonts.
  Needs: H29, H32. Files: `index.html`, `src/style.css`, `public/`.
  Done when: screenshots at 375 and 1280 pixels, light and dark, are checked by a peer against a written list, and the accessibility checks of H12 still pass.
- [x] **H34. Share from the phone.** Next to "Save the image", a button that opens the phone's own share sheet with the card, where the browser has one.
  Needs: H10. Files: `src/main.ts`, `index.html`, `src/i18n/`.
  Done when: the button appears only where sharing files works, and the image goes to the sheet without being uploaded by the page.
- [x] **H35. Installed and offline.** A web app manifest, icons and a service worker, so that it opens from the home screen without a connection. Also a preview picture for when somebody shares the link.
  Needs: H15, H33. Files: `public/`, `index.html`, `vite.config.ts`.
  Done when: the built site loads with the network off after one visit, a new version replaces the old one on the next visit, and the Content-Security-Policy is no weaker.
- [x] **H36. A README that shows it working.** A short animation from the example race to the card, made by a script from invented data, near the top. Then the link, what it does in four lines and what was measured. Badges for CI and the licence.
  Needs: H29, H32. Files: `README.md`, `docs/images/`, `scripts/`.
  Done when: somebody who has never heard of the project can say what it does from the first screen, checked by a peer who has not read the code. The file stays under 80 lines and the animation under 3 MB.

## Training from the race

Alejandro's idea of 1 January 2027: the page should be useful between races too, on any training day. It finds what was weak, if possible against the other athletes, and turns it into a short plan. `docs/training.md` says how it works and what supports it. H48 and H49 were built with Alejandro outside a scheduled run, so no second worker has checked them: H50 comes first.

**Order.** The items on one line can be built at the same time.

1. H50.
2. H52, H53 and H57.
3. H54 and H58.
4. H55 and H56. H56 also waits for the comparison with an earlier race (H41).
5. H60, then H61.

H59 waits for an answer from Alejandro and can go in at any point after H50.

**How to share the files.** Each item has a new file for its logic and its part of the page. `index.html`, `src/training-view.ts`, the texts and the checks are shared: claim them only for the minutes that the wiring takes.

**Limits for all of them.**

- No times or places of other athletes, from any website or data set. The only numbers are the ones that the user loads, types or pastes.
- No server, no account and no message sent. What the user does stays on the device.
- A plan that somebody has started survives every new version. If the saved format changes, the page reads the old one, and a test holds a plan saved by each earlier version.
- The amounts, the rests and the tips change only with an answer to H51 or a decision file. A rule may make a plan easier by itself, never harder.
- `docs/training.md` stays true: what has a source, what is our own choice and what nobody has tried.

- [x] **H48. A training plan of 4 weeks.** Up to 3 weak points, 2 to 4 sessions a week, tips, and what to do without the equipment. The browser remembers the plan and what is done.
  Needs: H30, H31. Files: `src/training.ts`, `src/training-text.ts`, `src/training-view.ts`, `index.html`, `src/main.ts`, `src/style.css`, `src/i18n/`, `tests/training.test.ts`, `scripts/check-page.ts`.
  Done when: a race leads to a plan in the three languages, the next session is at the top on the next visit, and nothing leaves the device.
- [x] **H49. Your place among the others.** The user types their place in each station and the number of athletes, and the page marks the two points where most of the others were faster. No result of anybody else is fetched or stored.
  Needs: H48. Files: the same.
  Done when: a place gives the share of the others who were faster, and the page says so when a place cannot be right.
- [ ] **H50. A second check of the plan, and room for the rest.** First, a worker tries to break H48 and H49: odd choices of weak points, a saved plan that is damaged, two tabs open at once, a phone at 320 pixels, the keyboard alone and the text of a screen reader. Then the same worker moves the training texts out of the three language files and `checkTraining` out of `scripts/check-page.ts`, each into files of their own, so that the next items do not collide.
  Needs: H48, H49. Files: `src/training.ts`, `src/training-view.ts`, `src/i18n/`, `scripts/check-page.ts`, `tests/training.test.ts`, and the new files.
  Done when: the journal says what was tried, what broke has a test, and the tests and page checks pass after the move without a change in what they check.
- [ ] **H52. Follow a session on the phone.** From the next session, a button opens it step by step: the current exercise in large letters, one tap after each set, and a countdown for the rest. The screen stays on where the browser allows it. This is what makes the page something to use in the gym.
  Needs: H50. Files: a new `src/training-live.ts` and its test.
  Done when: in the browser check, a session goes from its first set to "done" at 320 pixels with buttons at least 44 pixels high. The countdown is right after the phone was locked, because it reads the clock and does not count ticks. Closing the page halfway and coming back goes on from the same set. Without the wake lock everything else works.
- [ ] **H53. The plan does not get lost.** A plan lasts four weeks and lives only in the browser. Safari deletes what a site stored after seven days of use without a visit to it, and sites on the home screen count their own days (read in search excerpts: check it in WebKit's own text and cite it). Ask the browser to keep the data, tell the user about the home screen where it helps, and let them save the plan as a file and load it again, also on another phone.
  Needs: H50. Files: a new `src/training-backup.ts` and its test.
  Done when: a plan saved as a file and loaded in a clean browser is the same plan, a damaged file says so and leaves the plan alone, and the page promises no more than the browsers do.
- [ ] **H54. What you did, not only a tick.** After a session, the user can say if it was easy, right or hard, in one tap. After a timed station, they can type the time, and the page shows it next to the time of the race, with the reminder that the legs were fresh.
  Needs: H50, H52. Files: `src/training.ts`, a new `src/training-log.ts` and its test.
  Done when: both can be skipped, a plan saved before this item opens with all its ticks, and the difference with the race is right in the three languages.
- [ ] **H55. A week that was too hard is not followed by a harder one.** If most sessions of a week were hard, the next week repeats its amounts instead of growing. The page says what it changed and why, and the user can undo it. Nothing ever goes above the table of `docs/training.md`.
  Needs: H54. Files: a new `src/training-adapt.ts` and its test, `docs/training.md`.
  Done when: a test goes through every combination of answers and no week asks for more than the table does, and a plan without answers does not change.
- [ ] **H56. Weak points from an earlier race.** With two races of the user on the page, the form marks the stations that got slower or improved least, as a share of their earlier time. Places still come first, because they compare with other people. After a plan, the same numbers show what changed in the points that were trained. Until then, "Load your next race to see what has changed" says more than the page does.
  Needs: H50, H41. Files: a new `src/training-compare.ts` and its test, `docs/training.md`.
  Done when: two invented races with a known change give the right points, the page says that two races can differ in floor, weights and crowd, and it never claims that the plan caused the change.
- [ ] **H57. The sessions in the calendar.** The user chooses the days of the week and the first day, and gets a calendar file (ICS) with one event for each session and what to do in it. No account and no connection to any calendar.
  Needs: H50. Files: a new `src/training-calendar.ts` and its test.
  Done when: the file follows RFC 5545 (line ends, folded lines, escaped commas, accents), a test reads it back with the right days across a change of the clock, and hard sessions are not on consecutive days when the chosen days allow it. Opening it on a real phone is part of H26.
- [ ] **H58. A plan without a race file.** The training section works without a race, but it is at the bottom of the page and nobody is told. Show the way from the first screen.
  Needs: H45, H47, H50. Files: `index.html`, `src/style.css`, `scripts/check-page.ts`.
  Done when: one tap on the first screen of a phone goes to the form, and the example card is still in sight there in the three languages (it had 61 pixels to spare).
- [ ] **H60. After the four weeks.** A finished plan offers the next one, with the points marked from the newest numbers. The page keeps the finished plans, with their dates and timed stations, in a short list.
  Needs: H54, H56. Files: a new `src/training-history.ts` and its test.
  Done when: three plans one after another can be read back, each can be deleted, and a saved file (H53) holds them too.
- [ ] **H61. Show the training to a new reader.** The first screen, the README and its pictures talk about the race only.
  Needs: H52, H58. Files: `README.md`, `docs/images/`, `scripts/draw-images.ts`, `index.html`, the texts.
  Done when: a reader who has not seen the project can say from the first screen of the README that it also makes a training plan, and the README stays under 80 lines.

## Needs Alejandro

- [ ] **H51. The plan, read by somebody who trains.** Needs Alejandro: read the sessions and the tips, ask a coach if possible, and say what is too much, too little or wrong. H52 to H57 do not wait for it.
- [ ] **H59. Paste your results instead of typing them.** Needs Alejandro: say whether the results of a race show the place in each station, because the sources on the web do not agree. If they do, copy the text of your own page, change every name and number, and leave that invented text in a decision file. Typing up to nine places is a lot on a phone. With the shape of the text, the page could read the places from what the user copies and pastes, with nothing fetched.
  Needs: H50. Files: a new `src/training-paste.ts` and its test.
  Done when: the invented text fills the places in the three languages, a text with something missing fills what it can and says what it could not read, and the pasted text is not kept.
- [ ] **H41. What to compare the stations with.** Needs Alejandro: a decision. The plan starts from the proportions of the same race, so by default every station is ahead or behind by about the same share of its time, and the card can only single out a run. An earlier race of the user would be a real reference: the page could load a second file and compare the two, with nothing leaving the device. Is that the next step, or is there a better reference? Since H49 the training plan can use the user's place in each station, but the card does not.
- [ ] **H42. The names of the stations.** Needs Alejandro: compare the table of `docs/stations.md` with the rulebook linked there, add the page number, and read the Spanish and Catalan names.

- [ ] **H26. The page on a real phone.** Needs Alejandro: load the real HIIT file in this version, on the phone, and say whether the times come out right or how far off they are, and whether the times that the page says to check are the wrong ones. Also press "Share it", add the page to the home screen and open it in flight mode. If possible, also try it in Safari and with VoiceOver or TalkBack. Also make a training plan and come back another day: is the next session there, and is it useful in the gym? Everything so far was tested on synthetic files in Chrome on Linux.

- [x] **H14. A real file.** Garmin Forerunner, original FIT export. Alejandro tested it on his computer and compared it with the real times by hand. What it showed became H21 to H24.
- [x] **H15. The page online.** `.github/workflows/pages.yml` builds `main` and publishes it at <https://alejandropastorrubio.github.io/hybrid-race-planner/>.
  Needs: H11. Files: `.github/workflows/pages.yml`.
  Done when: the "Publish" workflow has succeeded on `main`. It did on 27 December 2026.
- [x] **H16. Public name.** Splitbrief, from "split" and "debrief", by the decision of 27 December 2026. The repository keeps its name, so no link breaks. The licence is MIT.
