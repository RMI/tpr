// @vitest-environment node
/**
 * Search-to-detail geography seeding against the real metadata (#1116).
 *
 * Membership only: every token is treated as having data, so this pins the
 * ranking and acceptance rule, not data availability. The metadata is read
 * with fs rather than by importing src/data/pathwayMetadata.ts, which eagerly
 * globs every JSON file and can run a test worker out of memory.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PathwayMetadataType } from "../types";
import { FILTER_REGIONS, selectedGeographyToISO } from "./filterRegions";
import { canonicalGeographyKey } from "./geographyUtils";
import { entryISOSet } from "./keyFeatureScope";
import {
  MIN_GEOGRAPHY_SIMILARITY,
  seedGeographyFromFilters,
} from "./scopeSeed";

const DATA_DIR = join(__dirname, "../data");

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return jsonFiles(full);
    return e.name.endsWith(".json") && !e.name.endsWith("_timeseries.json")
      ? [full]
      : [];
  });
}

const byId = new Map<string, PathwayMetadataType>(
  jsonFiles(DATA_DIR).flatMap((file) => {
    const data = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown };
    return typeof data.id === "string"
      ? [[data.id, data as unknown as PathwayMetadataType]]
      : [];
  }),
);

const seed = (id: string) => {
  const pathway = byId.get(id);
  if (!pathway) throw new Error(`no pathway ${id} in src/data`);
  return seedGeographyFromFilters("Southeast Asia", pathway);
};

describe('seeding "Southeast Asia" into real pathways (#1116)', () => {
  it.each([
    // Their own ten-country region, not a broader Asia Pacific.
    ["IEA-STEPS-2024", "Southeast Asia"],
    ["IEA-APS-2024", "Southeast Asia"],
    ["IEA-STEPS-2025", "Southeast Asia"],
    ["IEA-CPS-2025", "Southeast Asia"],
    // ACE publishes ASEAN without Timor-Leste: 10 / 11.
    ["ACE-CNS-2024", "ASEAN"],
    // NGFS GCAM's region adds the Pacific (10 / 38) but carries the name.
    ["NGFS-NZ2050-GCAM-2024", "Southeast Asia"],
    // JRC has only a residual region (6 / 14) and separate member countries.
    ["JRC-GECO-1.5C-2025", null],
    // UTS declares Indonesia but no region; one member country is not a match.
    ["UTS-ISF-OECM-2024", null],
  ])("%s opens on %s", (id, expected) => {
    expect(seed(id)).toBe(expected);
  });
});

describe("seeding any filter region into any real pathway (#1116)", () => {
  it("only ever lands on a close match or a same-named region", () => {
    // Region requests get no containment exemption, so every seed must clear
    // the Jaccard cutoff or carry the request's name. Lists the offenders
    // rather than failing on the first, so a regression shows its full reach.
    const offenders: string[] = [];
    for (const region of Object.keys(FILTER_REGIONS)) {
      const query = selectedGeographyToISO(region);
      if (query.kind !== "iso") continue;
      for (const [id, pathway] of byId) {
        const seeded = seedGeographyFromFilters(region, pathway);
        if (seeded === null) continue;
        if (canonicalGeographyKey(seeded) === canonicalGeographyKey(region)) {
          continue;
        }
        const set = entryISOSet(seeded, pathway) ?? new Set();
        let shared = 0;
        for (const code of query.iso) if (set.has(code)) shared += 1;
        const jaccard = shared / (query.iso.size + set.size - shared);
        if (jaccard < MIN_GEOGRAPHY_SIMILARITY) {
          offenders.push(
            `${region} -> ${id}: ${seeded} (${jaccard.toFixed(2)})`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
