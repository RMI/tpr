// The site's coverage wording, made from data so it doesn't need a code change
// when coverage grows (#1168):
// - regions and plans come from coverage.json, which the content team edits;
// - sectors come from the benchmark data, through the timeseries index.
import coverage from "./coverage.json" with { type: "json" };
import type { GeographyCode } from "../types";
import { FILTER_REGIONS } from "../utils/filterRegions";
import { getTimeseriesIndex } from "../utils/timeseriesIndex";
import { SECTORS_BY_KEY } from "../utils/timeseriesTaxonomy";

export interface PlannedEntry {
  name: string;
  countries?: string[];
  filterRegion?: string;
}

export interface Coverage {
  currentRegions: string[];
  comingNext: PlannedEntry[];
  comingAfterThat: PlannedEntry[];
}

export const COVERAGE: Coverage = coverage;

// Same list style as the rest of the site, whatever the reader's locale.
const conjoin = (items: readonly string[]): string =>
  new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(
    items,
  );

/** The countries one planned entry stands for, from its codes or its region. */
export function entryCountries(entry: PlannedEntry): GeographyCode[] {
  const region = entry.filterRegion
    ? (FILTER_REGIONS as Record<string, readonly GeographyCode[]>)[
        entry.filterRegion
      ]
    : undefined;
  return [...(region ?? []), ...((entry.countries ?? []) as GeographyCode[])];
}

/** Every planned country, in rollout order, for the coverage map. */
export const PLANNED_COVERAGE: readonly GeographyCode[] = [
  ...COVERAGE.comingNext,
  ...COVERAGE.comingAfterThat,
].flatMap(entryCountries);

/** "Southeast Asia", or "Southeast Asia and the United Kingdom". */
export function currentRegionsText(c: Coverage = COVERAGE): string {
  return conjoin(c.currentRegions);
}

/**
 * "the European Union, the United Kingdom, and Canada"; empty when nothing is
 * planned, so a page can leave its sentence out.
 */
export function comingNextText(c: Coverage = COVERAGE): string {
  return conjoin(c.comingNext.map((e) => e.name));
}

/** ", followed by India and China", or empty when nothing comes after that. */
export function followedByText(c: Coverage = COVERAGE): string {
  const after = conjoin(c.comingAfterThat.map((e) => e.name));
  return after ? `, followed by ${after}` : "";
}

/** Display names of the sectors that have benchmark data, in taxonomy order. */
export function benchmarkSectorNames(index = getTimeseriesIndex()): string[] {
  const keys = new Set<string>();
  for (const dataset of Object.values(index.byDataset)) {
    const sectors = (dataset.summary as { sectors?: unknown } | undefined)
      ?.sectors;
    if (Array.isArray(sectors))
      for (const key of sectors) if (typeof key === "string") keys.add(key);
  }
  return Object.entries(SECTORS_BY_KEY)
    .filter(([key]) => keys.has(key))
    .map(([, def]) => def.displayName);
}

/** "the power sector", or "the power and steel sectors". */
export function sectorsText(names: readonly string[]): string {
  const list = conjoin(names.map((n) => n.toLowerCase()));
  return `the ${list} sector${names.length === 1 ? "" : "s"}`;
}

/** The wording for today's benchmark data. */
export const BENCHMARK_SECTORS_TEXT = sectorsText(benchmarkSectorNames());
