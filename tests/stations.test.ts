import { describe, expect, it } from "vitest";
import { segmentLabel } from "../src/card";
import { LANGUAGES } from "../src/i18n";
import {
  MAX_STATION_NAME,
  NO_OWN_NAMES,
  cleanStationName,
  readStationNames,
  stationNames,
  usualStationName,
  withStationName,
  writeStationNames,
} from "../src/stations";

describe("the usual names", () => {
  it("are the 8 stations in race order", () => {
    expect(stationNames("en")).toEqual([
      "Ski erg",
      "Sled push",
      "Sled pull",
      "Burpee broad jumps",
      "Rowing",
      "Farmers carry",
      "Sandbag lunges",
      "Wall balls",
    ]);
  });

  it.each(LANGUAGES)("in %s, are 8 different names that fit on the card", (language) => {
    const names = stationNames(language);
    expect(new Set(names).size).toBe(8);
    for (const name of names) expect(cleanStationName(name), name).toBe(name);
  });

  it("rejects a station that does not exist", () => {
    expect(() => usualStationName("en", 0)).toThrow(RangeError);
    expect(() => usualStationName("en", 9)).toThrow(RangeError);
  });
});

describe("names typed by the user", () => {
  it("replace the usual name in every language, and leave the others", () => {
    const own = withStationName(NO_OWN_NAMES, "en", 2, "Prowler");
    for (const language of LANGUAGES) {
      expect(stationNames(language, own)[1]).toBe("Prowler");
      expect(stationNames(language, own)[7]).toBe(usualStationName(language, 8));
    }
  });

  it("go back to the usual name when emptied or typed again as usual", () => {
    const own = withStationName(NO_OWN_NAMES, "es", 5, "Bici");
    expect(withStationName(own, "es", 5, "  ")).toEqual(NO_OWN_NAMES);
    expect(withStationName(own, "es", 5, "Remo")).toEqual(NO_OWN_NAMES);
  });

  it.each([
    ["  Air   bike ", "Air bike"],
    ["Air\n\tbike\u0000", "Air bike"],
    ["x".repeat(60), "x".repeat(MAX_STATION_NAME)],
    ["\u{1F6B2}".repeat(30), "\u{1F6B2}".repeat(MAX_STATION_NAME)],
    [`${"x".repeat(MAX_STATION_NAME - 1)} yz`, "x".repeat(MAX_STATION_NAME - 1)],
    ["", null],
    [" \u200b\u2060 ", null],
  ])("%j becomes %j", (typed, expected) => {
    expect(cleanStationName(typed)).toBe(expected);
  });
});

describe("keeping the names", () => {
  it("reads back what it wrote", () => {
    const own = withStationName(withStationName(NO_OWN_NAMES, "en", 1, 'A "quoted" name'), "en", 8, "Balón");
    expect(readStationNames(writeStationNames(own))).toEqual(own);
  });

  it.each([null, "", "{", "null", "7", '"text"', "{}", "[]", '["a"]', JSON.stringify(new Array(9).fill("a"))])(
    "gives the usual names for %j",
    (saved) => {
      expect(readStationNames(saved)).toEqual(NO_OWN_NAMES);
    },
  );

  it("cleans what it reads, and drops what is not a name", () => {
    const saved = JSON.stringify([1, " Bike  ", null, {}, "", "y".repeat(99), true, "Wall balls"]);
    expect(readStationNames(saved)).toEqual([null, "Bike", null, null, null, "y".repeat(MAX_STATION_NAME), null, "Wall balls"]);
  });
});

describe("segmentLabel", () => {
  it("numbers the runs and names the stations", () => {
    expect(segmentLabel("es", { kind: "run", index: 4 })).toBe("Carrera 4");
    expect(segmentLabel("es", { kind: "station", index: 4 })).toBe("Burpee con salto largo");
    expect(segmentLabel("ca", { kind: "station", index: 4 }, stationNames("ca", NO_OWN_NAMES))).toBe("Burpee amb salt llarg");
  });
});
