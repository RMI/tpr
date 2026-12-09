import { describe, it, expect } from "vitest";
import countryCodeSchema from "../schema/common/countryCode.v1.json" with { type: "json" };
import { FILTER_REGIONS } from "../utils/filterRegions";
import type { TimeseriesIndex } from "../utils/timeseriesIndex";
import {
  benchmarkSectorNames,
  comingNextText,
  COVERAGE,
  type Coverage,
  currentRegionsText,
  entryCountries,
  followedByText,
  PLANNED_COVERAGE,
  sectorsText,
} from "./coverage";

const plan = (
  currentRegions: string[],
  next: string[],
  after: string[] = [],
): Coverage => ({
  currentRegions,
  comingNext: next.map((name) => ({ name, countries: ["GB"] })),
  comingAfterThat: after.map((name) => ({ name, countries: ["GB"] })),
});

// The content team edits coverage.json directly, so these checks are what
// stands between a typo and the site (#1168).
describe("coverage.json", () => {
  const entries = [...COVERAGE.comingNext, ...COVERAGE.comingAfterThat];
  const isoCodes = new Set(countryCodeSchema.enum);

  it("names at least one region with dedicated pathways", () => {
    expect(COVERAGE.currentRegions.length).toBeGreaterThan(0);
    for (const name of COVERAGE.currentRegions)
      expect(name.trim()).not.toBe("");
  });

  it("gives every planned entry a name and either countries or a filter region", () => {
    for (const entry of entries) {
      expect(entry.name.trim(), JSON.stringify(entry)).not.toBe("");
      expect(
        Boolean(entry.countries) !== Boolean(entry.filterRegion),
        `${entry.name}: give "countries" or "filterRegion", not both`,
      ).toBe(true);
    }
  });

  it("uses the site's filter regions and two-letter ISO country codes", () => {
    for (const entry of entries) {
      if (entry.filterRegion)
        expect(Object.keys(FILTER_REGIONS), entry.name).toContain(
          entry.filterRegion,
        );
      for (const code of entry.countries ?? [])
        expect(isoCodes.has(code), `${entry.name}: "${code}"`).toBe(true);
    }
  });

  it("plans each country only once", () => {
    expect(new Set(PLANNED_COVERAGE).size).toBe(PLANNED_COVERAGE.length);
  });

  it("only has a later stage when something comes next", () => {
    if (COVERAGE.comingAfterThat.length > 0)
      expect(COVERAGE.comingNext.length).toBeGreaterThan(0);
  });

  it("still plans what the map planned before it moved here", () => {
    expect([...PLANNED_COVERAGE].sort()).toEqual(
      [...FILTER_REGIONS["European Union (EU)"], "GB", "CA", "IN", "CN"].sort(),
    );
  });
});

describe("entryCountries", () => {
  it("expands a filter region and adds any listed countries", () => {
    expect(
      entryCountries({ name: "x", filterRegion: "European Union (EU)" }),
    ).toEqual([...FILTER_REGIONS["European Union (EU)"]]);
    expect(entryCountries({ name: "x", countries: ["GB", "CA"] })).toEqual([
      "GB",
      "CA",
    ]);
  });
});

describe("coverage wording", () => {
  it("joins one, two and three names", () => {
    expect(currentRegionsText(plan(["Southeast Asia"], []))).toBe(
      "Southeast Asia",
    );
    expect(comingNextText(plan([], ["the EU", "Canada"]))).toBe(
      "the EU and Canada",
    );
    expect(comingNextText(plan([], ["the EU", "the UK", "Canada"]))).toBe(
      "the EU, the UK, and Canada",
    );
  });

  it("leaves out what isn't planned", () => {
    expect(comingNextText(plan([], []))).toBe("");
    expect(followedByText(plan([], ["Canada"]))).toBe("");
    expect(followedByText(plan([], ["Canada"], ["India", "China"]))).toBe(
      ", followed by India and China",
    );
  });

  it("says sector or sectors", () => {
    expect(sectorsText(["Power"])).toBe("the power sector");
    expect(sectorsText(["Power", "Steel"])).toBe("the power and steel sectors");
  });
});

describe("benchmarkSectorNames", () => {
  const index = (...sectorLists: unknown[]) =>
    ({
      byPathway: {},
      byDataset: Object.fromEntries(
        sectorLists.map((sectors, i) => [
          `d${i}`,
          {
            datasetId: `d${i}`,
            pathwayIds: [],
            path: "",
            summary: { sectors },
          },
        ]),
      ),
    }) as TimeseriesIndex;

  it("lists the sectors with benchmark data once each, in taxonomy order", () => {
    expect(
      benchmarkSectorNames(index(["steel"], ["power"], ["power"])),
    ).toEqual(["Power", "Steel"]);
  });

  it("ignores sector keys the taxonomy doesn't know", () => {
    expect(benchmarkSectorNames(index(["power", "unknown"], "bad"))).toEqual([
      "Power",
    ]);
  });

  it("is the power sector in today's data", () => {
    expect(sectorsText(benchmarkSectorNames())).toBe("the power sector");
  });
});
