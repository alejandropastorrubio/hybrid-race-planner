# The stations keep their English names in every language

Status: pending
Date: 2027-01-01
Resolves: the part of H42 in `ROADMAP.md` about reading the Spanish and Catalan names

The page, the plan and the card call the stations by their English names in Spanish and Catalan too: Ski erg, Sled push, Sled pull, Burpee broad jumps, Rowing, Farmers carry, Sandbag lunges and Wall balls. The Catalan translations did not read well, and one set of names is simpler than three.

Only the names of the stations change. The rest of the texts stay translated, and a name that the user typed still replaces the usual one.

To apply it: change the names in `src/i18n/es.ts` and `src/i18n/ca.ts`, and what depends on them in `scripts/check-page.ts`, `tests/stations.test.ts` and `docs/stations.md`. H42 stays open for its other half, which still needs Alejandro: comparing the table of `docs/stations.md` with the rulebook.
