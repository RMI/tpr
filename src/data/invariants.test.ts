// @vitest-environment node
/**
 * Invariants of the real data in src/data that the pre-merge review of epic/v2
 * found broken with no test to say so (#1119). Each one guards a seam between
 * the data, the validator and the app; the IDs are the review's.
 *
 * D2 and G4 fail on today's data until #1108 and #1116 are fixed. They are
 * left failing on purpose, so the bugs stay visible.
 *
 * The metadata is read with fs, not by importing ./pathwayMetadata.ts: that
 * module eagerly globs every JSON file through Vite, which is slow and can run
 * a test worker out of memory (P1 is about exactly that glob).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { PathwayMetadataType } from "../types";
import {
  isScopeLevelNotApplicable,
  SCOPE_LEVEL_NOT_APPLICABLE,
} from "../utils/keyFeatureRules";
import { asEntries } from "../utils/keyFeatureScope";
import { getGlobalFacetOptions } from "../utils/searchUtils";
import { seedGeographyFromFilters } from "../utils/scopeSeed";
import { scopeAvailability } from "../utils/scopeAvailability";
import {
  datasetsForPathway,
  getTimeseriesIndex,
} from "../utils/timeseriesIndex";

const DATA_DIR = join(process.cwd(), "src", "data");
const METADATA_V2 = "http://pathways.rmi.org/schema/pathwayMetadata.v2.json";

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return jsonFiles(full);
    return e.name.endsWith(".json") ? [full] : [];
  });
}

/** Every v2 pathway metadata file, with its path relative to src/data. */
const pathways: Array<{ file: string; pathway: PathwayMetadataType }> =
  jsonFiles(DATA_DIR)
    .filter((f) => !f.endsWith("_timeseries.json"))
    .map((f) => ({
      file: relative(DATA_DIR, f),
      data: JSON.parse(readFileSync(f, "utf8")) as { $schema?: unknown },
    }))
    .filter(({ data }) => data.$schema === METADATA_V2)
    .map(({ file, data }) => ({
      file,
      pathway: data as unknown as PathwayMetadataType,
    }));

const byId = (id: string) => {
  const found = pathways.find((p) => p.pathway.id === id);
  if (!found) throw new Error(`no pathway ${id} in src/data`);
  return found.pathway;
};

it("finds the metadata it checks", () => {
  // Guards the guards: a broken walk would make every test below pass vacuously.
  expect(pathways.length).toBeGreaterThan(50);
});

describe("P1: the app bundle never inlines timeseries files", () => {
  it("pathwayMetadata.ts excludes *_timeseries.json from its glob (#1104)", () => {
    const source = readFileSync(join(DATA_DIR, "pathwayMetadata.ts"), "utf8");
    const glob = /import\.meta\.glob\(\s*\[([^\]]*)\]/.exec(source);
    expect(
      glob,
      "pathwayMetadata.ts no longer calls import.meta.glob([...])",
    ).not.toBeNull();
    const patterns = [...glob![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(patterns).toContain("!./**/*_timeseries.json");
  });
});

describe("D2: no key feature is recorded only as the scope-level sentinel", () => {
  // A field whose every entry is SCOPE_LEVEL_NOT_APPLICABLE says "recorded at
  // another scope level" with no other level to find it at. The resolver skips
  // every entry and the page shows nothing, as if the field were missing.
  // Fails until #1108 is fixed: 13 SDSN energyEfficiency fields.
  it("every key-feature field with entries has a real value somewhere", () => {
    const offenders = pathways.flatMap(({ file, pathway }) =>
      Object.entries(pathway.keyFeatures ?? {}).flatMap(([field, entries]) => {
        const list = asEntries(entries);
        return list.length > 0 &&
          list.every((e) => isScopeLevelNotApplicable(e.value))
          ? [`${file}: keyFeatures.${field}`]
          : [];
      }),
    );
    expect(offenders).toEqual([]);
  });
});

describe("S1: no search facet offers the scope-level sentinel (#1107)", () => {
  it("getGlobalFacetOptions over the real metadata never lists it", () => {
    const options = getGlobalFacetOptions(pathways.map((p) => p.pathway));
    const offenders = Object.entries(options).flatMap(([facet, list]) =>
      (list as Array<{ value: unknown; label: unknown }>)
        .filter(
          (o) =>
            o.value === SCOPE_LEVEL_NOT_APPLICABLE ||
            o.label === SCOPE_LEVEL_NOT_APPLICABLE,
        )
        .map(() => facet),
    );
    expect(offenders).toEqual([]);
  });
});

describe('G4: seeding "Southeast Asia" lands on the matching region or nothing (#1116)', () => {
  // What the detail page opens on after a search for Southeast Asia, with the
  // availability the page itself uses. The IEA 2024 editions, JRC and UTS fail
  // until #1116 is fixed; the IEA 2025 editions pass only because their Asia
  // Pacific happens to leave out Timor-Leste.
  const seed = (id: string) => {
    const pathway = byId(id);
    return seedGeographyFromFilters(
      "Southeast Asia",
      pathway,
      scopeAvailability(
        pathway,
        datasetsForPathway(getTimeseriesIndex(), pathway.id),
        { keyFeatures: true },
      ),
    );
  };

  it.each([
    ["IEA-STEPS-2024", "Southeast Asia"],
    ["IEA-APS-2024", "Southeast Asia"],
    ["IEA-STEPS-2025", "Southeast Asia"],
    ["IEA-CPS-2025", "Southeast Asia"],
    // JRC has no Southeast Asia: its "Rest South East Asia" adds Mongolia,
    // North Korea and Taiwan, and leaves out ID, MY, TH and VN.
    ["JRC-GECO-1.5C-2025", null],
    // UTS declares Indonesia but no region; one member country is not a match.
    ["UTS-ISF-OECM-2024", null],
  ])("%s opens on %s", (id, expected) => {
    expect(seed(id)).toBe(expected);
  });
});
