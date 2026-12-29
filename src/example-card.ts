// The card of the first screen, for somebody who has not loaded a file yet.
// It is drawn on the page, so it is in the page's language and always looks
// like the cards the page makes today.

import { segmentsFromDurations } from "./app/session";
import { cardModel, type CardModel } from "./card";
import { assumptionsFromTimes, makePlan } from "./plan";

/** The 16 times of the invented race in public/example-race.xml, in seconds and in race order. */
export const EXAMPLE_TIMES = [272, 246, 277, 144, 282, 201, 281, 211, 291, 265, 296, 106, 294, 210, 297, 281];

/** The invented race against a plan of 1:03:00 made from its own proportions. */
export function exampleCard(): CardModel {
  return cardModel(segmentsFromDurations(0, EXAMPLE_TIMES), makePlan(63 * 60, assumptionsFromTimes(EXAMPLE_TIMES)), { invented: true });
}
