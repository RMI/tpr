import { describe, it, expect } from "vitest";
import countryCodeSchema from "../schema/common/countryCode.v1.json" with { type: "json" };
import { FILTER_REGIONS } from "../utils/filterRegions";
import type { GeographyCode, PathwayMetadataType } from "../types";
import type { TimeseriesIndex } from "../utils/timeseriesIndex";
import {
  benchmarkSectorNames,
  comingNextText,
  COVERAGE,
  type Coverage,
  currentRegionsText,
  dedicatedCountries,
  entryCountries,
  followedByText,
  PLANNED_COVERAGE,
  type PlannedEntry,
  sectorsText,
  withPathways,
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

  /** What's wrong with one planned entry, in words the content team can act on. */
  function entryProblems(entry: PlannedEntry): string[] {
    const problems: string[] = [];
    const label = entry.name || JSON.stringify(entry);
    if (!entry.name.trim()) problems.push(`${label}: give it a "name"`);
    // An empty list counts as missing: it would plan nothing for a name the
    // text still shows.
    const hasCountries = (entry.countries?.length ?? 0) > 0;
    if (hasCountries === Boolean(entry.filterRegion))
      problems.push(
        `${label}: give either "countries" (at least one) or "filterRegion", not both`,
      );
    if (entry.filterRegion && !(entry.filterRegion in FILTER_REGIONS))
      problems.push(
        `${label}: "${entry.filterRegion}" is not one of the site's filter regions`,
      );
    for (const code of entry.countries ?? [])
      if (!isoCodes.has(code))
        problems.push(`${label}: "${code}" is not a two-letter ISO code`);
    return problems;
  }

  it("has no problems in its planned entries", () => {
    expect(entries.flatMap(entryProblems)).toEqual([]);
  });

  it("catches the mistakes an edit could make", () => {
    const bad: PlannedEntry[] = [
      { name: "India", countries: [] },
      { name: "India" },
      { name: "India", countries: ["IN"], filterRegion: "Asia (Continental)" },
      { name: "", countries: ["IN"] },
      { name: "India", countries: ["XX"] },
      { name: "Europe", filterRegion: "Europa" },
    ];
    for (const entry of bad)
      expect(entryProblems(entry), JSON.stringify(entry)).toHaveLength(1);
  });

  it("plans each country only once", () => {
    expect(new Set(PLANNED_COVERAGE).size).toBe(PLANNED_COVERAGE.length);
  });

  it("only has a later stage when something comes next", () => {
    if (COVERAGE.comingAfterThat.length > 0)
      expect(COVERAGE.comingNext.length).toBeGreaterThan(0);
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

describe("dedicatedCountries", () => {
  const pathway = (geography: PathwayMetadataType["geography"]) =>
    ({ geography }) as PathwayMetadataType;

  it("collects the countries of pathways that aren't global", () => {
    const covered = dedicatedCountries([
      pathway({ regions: { ASEAN: ["TH", "VN"] }, country: { PH: ["PH"] } }),
      pathway({ global: true, regions: { "East Asia": ["CN", "JP"] } }),
    ]);
    expect([...covered].sort()).toEqual(["PH", "TH", "VN"]);
  });
});

// The text counts a planned region as current the way the map colours it, so
// the two can't disagree (#1218).
describe("withPathways", () => {
  const eu: PlannedEntry = { name: "the EU", countries: ["DE", "FR"] };
  const india: PlannedEntry = { name: "India", countries: ["IN"] };
  const eastAsia: PlannedEntry = { name: "East Asia", countries: ["CN", "JP"] };
  const coverage: Coverage = {
    currentRegions: ["Southeast Asia"],
    comingNext: [eu],
    comingAfterThat: [india, eastAsia],
  };
  const covered = (...codes: GeographyCode[]) => new Set(codes);

  it("moves a covered region from coming next to current, and the next stage up", () => {
    expect(withPathways(coverage, covered("DE", "FR"))).toEqual({
      currentRegions: ["Southeast Asia", "the EU"],
      comingNext: [india, eastAsia],
      comingAfterThat: [],
    });
  });

  it("moves a covered region out of the later stage", () => {
    expect(withPathways(coverage, covered("IN"))).toEqual({
      currentRegions: ["Southeast Asia", "India"],
      comingNext: [eu],
      comingAfterThat: [eastAsia],
    });
  });

  it("keeps a partly covered region planned", () => {
    expect(withPathways(coverage, covered("DE", "JP"))).toEqual(coverage);
  });

  it("names a region only once if it is already listed as current", () => {
    const listed = {
      ...coverage,
      currentRegions: ["Southeast Asia", "the EU"],
    };
    expect(withPathways(listed, covered("DE", "FR")).currentRegions).toEqual([
      "Southeast Asia",
      "the EU",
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
});
