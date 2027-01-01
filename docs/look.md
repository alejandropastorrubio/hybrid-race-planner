# What the page has to look like

A list to go through with screenshots when the look of the page changes. `node --experimental-strip-types scripts/check-page.ts --screenshots <folder>` writes them, after `npm run build`: the files `look-*.png` show the first screen and a race at 375 x 812 and 1280 x 800, in light and dark.

**Before a file is loaded**

1. The first screen says what you get, in a title and one paragraph, and shows the two ways to start: a file, or the invented race.
2. The example card is in sight: its top at 375 pixels, all of it at 1280. The line under it says that the race is invented.
3. At 1280 pixels the card stands on the right, over the dark band. It covers no text and no control.

**With a race**

4. The example card is gone.
5. At 375 pixels everything is in one column, in the order of the work: file, times, plan, card, training.
6. At 1280 pixels the card is next to the times without pressing anything, follows them when they change, and stays in sight while the page scrolls. It never covers the training, which takes the whole width under it.

**With a training plan and no race**

7. The plan is at the top, before the file, and the next session is on the first screen of a phone.

**Always**

8. There is one accent colour, green. Red is for errors and for time lost. Ahead and behind also have a sign, so nothing depends on colour alone.
9. Nothing is cut, nothing overlaps, and the page does not scroll sideways, in the three languages.
10. The ring of the keyboard focus can be seen on every control, also on the dark band.
11. The text of the band and of the sections is easy to read in both themes. `tests/style.test.ts` measures the contrast.
12. The icon can be told apart at 16 pixels, on a light and on a dark tab.
13. Fonts and pictures are the system's or the page's own. No request goes to another site.
