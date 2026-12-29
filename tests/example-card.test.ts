import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readActivity, readRace } from "../src/app/session";
import { EXAMPLE_TIMES, exampleCard } from "../src/example-card";

describe("the card of the first screen", () => {
  it("has the times that the page finds in the invented race", () => {
    const file = new Uint8Array(readFileSync(new URL("../public/example-race.xml", import.meta.url))).buffer;
    expect(readRace(readActivity("tcx", file), "tcx").seconds).toEqual(EXAMPLE_TIMES);
  });

  it("compares them with a plan that somebody could want", () => {
    const card = exampleCard();
    expect(card.finishSeconds).toBe(3954);
    expect(card.plannedSeconds).toBe(3780);
    expect(card.strongest).not.toEqual(card.weakest);
  });
});
