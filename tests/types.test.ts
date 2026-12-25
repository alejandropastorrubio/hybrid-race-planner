import { describe, expect, it } from "vitest";
import { ParseError, SEGMENTS_PER_KIND, raceOrder } from "../src/types";

describe("raceOrder", () => {
  it("lists 8 runs and 8 stations, alternating and starting with a run", () => {
    const order = raceOrder();
    expect(order).toHaveLength(2 * SEGMENTS_PER_KIND);
    expect(order[0]).toEqual({ kind: "run", index: 1 });
    expect(order[1]).toEqual({ kind: "station", index: 1 });
    expect(order[15]).toEqual({ kind: "station", index: 8 });
    order.forEach((segment, i) => {
      expect(segment.kind).toBe(i % 2 === 0 ? "run" : "station");
      expect(segment.index).toBe(Math.floor(i / 2) + 1);
    });
  });
});

describe("ParseError", () => {
  it("is an Error with its own name, a code and the given message", () => {
    const error = new ParseError("no-samples", "This file has no samples.", { format: "TCX" });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ParseError");
    expect(error.message).toBe("This file has no samples.");
    expect(error.code).toBe("no-samples");
    expect(error.params).toEqual({ format: "TCX" });
  });
});
