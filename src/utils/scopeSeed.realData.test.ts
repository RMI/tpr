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
import {
  MIN_GEOGRAPHY_SIMILARITY,
  geographyOverlap,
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

const pathwayById = (id: string) => {
  const pathway = byId.get(id);
  if (!pathway) throw new Error(`no pathway ${id} in src/data`);
  return pathway;
};

const seed = (id: string, region = "Southeast Asia") =>
  seedGeographyFromFilters(region, pathwayById(id));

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
    // NGFS REMIND's only containing region is Other Asia (11 / 49), and NGFS
    // MESSAGE has no close or same-named region either.
    ["NGFS-NZ2050-REMIND-2024", null],
    ["NGFS-NZ2050-MESSAGE-2024", null],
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
    let seededCount = 0;
    for (const region of Object.keys(FILTER_REGIONS)) {
      const query = selectedGeographyToISO(region);
      if (query.kind !== "iso") continue;
      for (const [id, pathway] of byId) {
        const seeded = seedGeographyFromFilters(region, pathway);
        if (seeded === null) continue;
        seededCount += 1;
        if (canonicalGeographyKey(seeded) === canonicalGeographyKey(region)) {
          continue;
        }
        const { jaccard } = geographyOverlap(seeded, query.iso, pathway);
        if (jaccard < MIN_GEOGRAPHY_SIMILARITY) {
          offenders.push(
            `${region} -> ${id}: ${seeded} (${jaccard.toFixed(2)})`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
    // Guards the guard: a seeder that never seeded anything would pass the
    // check above vacuously.
    expect(seededCount).toBeGreaterThan(0);
  });

  it.each([
    // Pinned so the sweep cannot pass by the seeder declining everything.
    ["North America", "IEA-STEPS-2024", "North America"],
    ["European Union (EU)", "JRC-GECO-1.5C-2025", "EU"],
    // IEA 2024's only containing region is its 40-country Asia Pacific.
    ["South Asia", "IEA-STEPS-2024", null],
  ])("%s on %s opens on %s", (region, id, expected) => {
    expect(seed(id, region)).toBe(expected);
  });
});
