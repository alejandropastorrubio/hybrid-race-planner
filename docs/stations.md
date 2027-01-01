# The names of the stations

The page, the plan and the card call the stations by their usual names, in their usual order. The names are plain descriptions of each exercise. Anyone can change them on the page, under "Names of the stations", and the browser remembers the change on that device.

| Station | English | Spanish | Catalan | Distance or repetitions |
| --- | --- | --- | --- | --- |
| 1 | Ski erg | Ski erg | Ski erg | 1,000 m on the machine |
| 2 | Sled push | Empuje de trineo | Empenta de trineu | 50 m |
| 3 | Sled pull | Arrastre de trineo | Estirada de trineu | 50 m |
| 4 | Burpee broad jumps | Burpee con salto largo | Burpee amb salt llarg | 80 m |
| 5 | Rowing | Remo | Rem | 1,000 m on the machine |
| 6 | Farmers carry | Paseo del granjero | Passeig del granger | 200 m |
| 7 | Sandbag lunges | Zancadas con saco | Gambades amb sac | 100 m |
| 8 | Wall balls | Wall balls | Wall balls | 100 repetitions |

## Where the order comes from

- [Singles rulebook, season 2026/27](https://maintain.hyrox.com/rulebooks/HYROX_RulebookSingles_EN.pdf), from the organiser's [list of rulebooks](https://hyrox.com/rulebook/). It gives the distances, and says that runs and stations are done in a fixed order.
- [A summary of the same rules](https://hybrid.club/races/hyrox/rules) and [a newspaper guide in Spanish](https://www.elimparcial.com/deporte/2026/09/18/que-es-hyrox-pruebas-reglas-categorias-y-como-funciona/) list the 8 stations in this order.

Checked on 29 December 2026 through the excerpts of a web search. The pages themselves could not be opened from the session, so there is no page number here and **nobody has compared this table with the document**. The Spanish and Catalan names are our own translations and were not reviewed by a native speaker.

This project has no link with any race organiser. Other races use other stations or another order, which is why the names can be changed. The names do not affect how the splits are found. In [the training plan](training.md), a station with a changed name has no distance or repetitions of its own, because it may be a different exercise.

## In the code

`src/stations.ts` holds the order and reads and writes the user's own names. The texts are in `src/i18n/`. A name has at most 22 characters, which is what fits on the card at phone size; a very wide one is cut with an ellipsis there.
