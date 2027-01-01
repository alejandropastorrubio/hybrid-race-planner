# The training plan

Under the card, the page makes a plan of 4 weeks for the weak points of a race. The browser keeps the plan and the sessions that are done. On the next visit, the next session is the first thing on the page.

## How the weak points are found

1. **From your place in each station.** If the results of your race show it, type your place and the number of athletes in your category. The page works out how many of the others were faster: `(place - 1) / (athletes - 1)`. Place 800 of 1,000 gives 80%. It marks the two points with the highest share.
2. **From your own times.** Without places, the page can only see whether you slowed down. It marks the runs when the last 3 took at least 10% longer than runs 2 to 4. Run 1 is left out because it starts at the line and not at a station.
3. **By hand.** You can always mark up to 3 points yourself.

The page never calls a station weak because of its time. Wall balls take longer than a farmers carry for everybody, so a long time says nothing without other athletes to compare with.

### Why the page has no times of other athletes

A table of every result would be more comfortable than typing a place. The project does not have one, on purpose:

- The rules of this project forbid fetching race results, and the terms of use of the organiser of the best-known races forbid scraping them.
- In October 2026 that organiser [asked several sites that compare results to stop](https://the5krunner.com/2026/10/15/hyrox-cease-and-desist-scrapers/), and said that it grants no licence for now. This was read in the excerpts of a web search: the article itself could not be opened.
- No data set with a clear licence was found in a search on 1 January 2027. The published studies that turned up are mostly about professional athletes, and one has 11 recreational ones. Going by their excerpts, none gives station times that would be a fair comparison for most users.

Your own place is a number that you already have. The page does not send it or keep it: only the plan stays on the device.

## What the plan holds

Each week has 2, 3 or 4 sessions.

| Session | Week 1 | Week 2 | Week 3 | Week 4 |
| --- | --- | --- | --- | --- |
| Your stations in pieces | 4 x 1/4 | 6 x 1/4 | 3 x 1/2 | the whole station, timed |
| From the run into the station | 3 rounds | 4 rounds | 5 rounds | 2 rounds |
| 1 km repeats | 4 | 5 | 6 | 3 |
| 400 m repeats | 6 | 8 | 10 | 5 |
| Easy run | 30 min | 35 min | 40 min | 20 min |

- The fractions are parts of what the race asks for in that station, from [the table of stations](stations.md). A quarter of the wall balls is 25 repetitions.
- A round is 1 km of running and a quarter of a station, with the weak stations in turn.
- With only the runs marked, the rounds use the burpees and the lunges, because they need no machine.
- In week 4 the page shows the time of the station in the race, to compare. The station comes without 8 km in the legs, so being faster is expected and does not prove an improvement by itself.
- A station whose name the user changed may be a different exercise. The plan then says "a quarter of what your race asks for", and gives no tip.

| Sessions a week | Only stations | Stations and runs | Only runs |
| --- | --- | --- | --- |
| 2 | stations, rounds | stations, rounds | 1 km, rounds |
| 3 | + easy run | + 1 km | + easy run |
| 4 | + 1 km | + easy run | + 400 m |

## What supports it, and what does not

- **Running matters most.** In [a study of a simulated race](https://pmc.ncbi.nlm.nih.gov/articles/PMC11994925/) with 11 recreational athletes, the runs took longer than the stations (51 against 33 minutes), and those who trained more endurance finished sooner. So every plan has running, also when only stations are marked. Eleven people are few.
- **A lighter last week.** Two reviews of endurance athletes, [one of 2007](https://pubmed.ncbi.nlm.nih.gov/17762369/) and [one of 2023](https://pubmed.ncbi.nlm.nih.gov/37163550/), found that cutting the volume by 41 to 60% before a competition, without easing the intensity, improves the result. Week 4 has half the repeats and minutes of week 3. The reviews are about the days before a race, not about this kind of plan.
- **Everything else is our own choice**: the sets, the rests, the 10% limit, the order of the sessions, and the tips. They follow common practice, were not taken from a study, and no coach has reviewed them.

The studies were read through the excerpts of a web search, not in full. Nobody has followed the plan yet, so there is no evidence that it makes anybody faster.

The plan is general. It knows nothing about injuries, age or what else you train, and the page says so next to it.

## In the code

`src/training.ts` finds the weak points and makes the sessions, `src/training-text.ts` turns them into words and `src/training-view.ts` is the section of the page. The tests are in `tests/training.test.ts`, and `scripts/check-page.ts` goes through the section in Chrome.
