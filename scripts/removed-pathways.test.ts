import { describe, it, expect } from "vitest";
import {
  findRemovedIds,
  pathwayIds,
  redirectedPathwayIds,
  shownPathwayIds,
} from "./removed-pathways.ts";
import v2Minimal from "../testdata/valid/pathwayMetadata_v2_minimal.json" with { type: "json" };

describe("pathwayIds", () => {
  it("reads ids from metadata files and skips timeseries and id-less files", () => {
    const ids = pathwayIds([
      {
        name: "ngfs/NGFS-CP-GCAM-2024.json",
        data: { id: "NGFS-CP-GCAM-2024" },
      },
      {
        name: "ngfs/NGFS-CP-GCAM-2024_timeseries.json",
        data: { id: "not-a-pathway" },
      },
      { name: "notes.json", data: { title: "no id" } },
      { name: "broken.json", data: null },
      { name: "readme.md", data: { id: "not-json" } },
    ]);
    expect([...ids]).toEqual(["NGFS-CP-GCAM-2024"]);
  });
});

describe("shownPathwayIds", () => {
  // Production leaves out pathways that fail the schema, so such a file must
  // not count as keeping a live address working.
  it("counts only pathways valid against the metadata schema", () => {
    const ids = shownPathwayIds([
      { name: "a/valid.json", data: v2Minimal },
      {
        name: "a/invalid.json",
        data: { ...v2Minimal, id: "invalid", pathwayType: 42 },
      },
      {
        name: "a/no-schema.json",
        data: { ...v2Minimal, id: "no-schema", $schema: undefined },
      },
      { name: "a/unparseable.json", data: null },
      {
        name: "a/x_timeseries.json",
        data: { ...v2Minimal, id: "timeseries" },
      },
    ]);
    expect([...ids]).toEqual(["pathway-v2-minimal"]);
  });
});

describe("redirectedPathwayIds", () => {
  it("takes ids from pathway routes that redirect, and nothing else", () => {
    const ids = redirectedPathwayIds({
      routes: [
        {
          route: "/pathway/NGFS-CP-2024",
          redirect: "/pathway/NGFS-CP-REMIND-2024",
          statusCode: 301,
        },
        // A header rule on a pathway route doesn't redirect.
        { route: "/pathway/IEA-NZE-2025", headers: { "x-a": "b" } },
        // Not a single pathway's address.
        { route: "/pathway/*", redirect: "/" },
        { route: "/assets/*", headers: { "cache-control": "immutable" } },
      ],
    });
    expect([...ids]).toEqual(["NGFS-CP-2024"]);
  });

  it("handles a config with no routes", () => {
    expect(redirectedPathwayIds({ navigationFallback: {} }).size).toBe(0);
    expect(redirectedPathwayIds(null).size).toBe(0);
  });
});

describe("findRemovedIds", () => {
  const published = ["A", "B", "C", "D"];

  it("finds published ids that are neither kept nor redirected", () => {
    expect(
      findRemovedIds(published, new Set(["A", "E"]), new Set(["C"])),
    ).toEqual(["B", "D"]);
  });

  it("is happy when everything published is kept or redirected, and with new ids", () => {
    expect(
      findRemovedIds(
        published,
        new Set(["A", "B", "D", "NEW"]),
        new Set(["C"]),
      ),
    ).toEqual([]);
  });
});
