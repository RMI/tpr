// The site's coverage wording, made from data so it doesn't need a code change
// when coverage grows (#1168):
// - regions and plans come from coverage.json, which the content team edits,
//   and a planned region counts as current once pathways cover it;
// - sectors come from the benchmark data, through the timeseries index.
import coverage from "./coverage.json" with { type: "json" };
import { pathwayMetadata } from "../data/pathwayMetadata";
import type { GeographyCode, PathwayMetadataType } from "../types";
import { FILTER_REGIONS } from "../utils/filterRegions";
import { pathwayISOCoverage } from "../utils/geographyUtils";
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

/**
 * The countries with pathways built for them: every country a pathway covers,
 * unless the pathway is global. The coverage map and the text both use this,
 * so they agree on what is covered.
 */
export function dedicatedCountries(
  pathways: readonly PathwayMetadataType[],
): Set<GeographyCode> {
  const covered = new Set<GeographyCode>();
  for (const pathway of pathways) {
    if (pathway.geography?.global) continue;
    for (const code of pathwayISOCoverage(pathway.geography)) covered.add(code);
  }
  return covered;
}

/**
 * The coverage as the site states it. A planned entry counts as current once
 * every one of its countries has pathways built for it, as the map shows it,
 * so the text never says a covered region is still coming. A partly covered
 * entry stays planned. If nothing is left coming next, the later stage moves
 * up.
 */
export function withPathways(
  c: Coverage,
  dedicated: ReadonlySet<GeographyCode>,
): Coverage {
  const isCovered = (entry: PlannedEntry) => {
    const codes = entryCountries(entry);
    return codes.length > 0 && codes.every((code) => dedicated.has(code));
  };
  const nowCurrent = [...c.comingNext, ...c.comingAfterThat]
    .filter(isCovered)
    .map((entry) => entry.name);
  const next = c.comingNext.filter((entry) => !isCovered(entry));
  const after = c.comingAfterThat.filter((entry) => !isCovered(entry));
  return {
    currentRegions: [...new Set([...c.currentRegions, ...nowCurrent])],
    comingNext: next.length > 0 ? next : after,
    comingAfterThat: next.length > 0 ? after : [],
  };
}

/** What the site says: coverage.json, updated by the pathways on the site. */
export const SITE_COVERAGE: Coverage = withPathways(
  COVERAGE,
  dedicatedCountries(pathwayMetadata),
);

/** "Southeast Asia", or "Southeast Asia and the United Kingdom". */
export function currentRegionsText(c: Coverage = SITE_COVERAGE): string {
  return conjoin(c.currentRegions);
}

/**
 * "the European Union, the United Kingdom, and Canada"; empty when nothing is
 * planned, so a page can leave its sentence out.
 */
export function comingNextText(c: Coverage = SITE_COVERAGE): string {
  return conjoin(c.comingNext.map((e) => e.name));
}

/** ", followed by India and China", or empty when nothing comes after that. */
export function followedByText(c: Coverage = SITE_COVERAGE): string {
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
