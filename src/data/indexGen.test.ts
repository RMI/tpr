// @vitest-environment node
// src/data/index.gen.ts is git-ignored, and scripts/vitest-global-setup.ts
// generates it before the tests run, index only (no public/data). Check that it
// did, and that this index-only run points each dataset at its CSV URL, where a
// successful full build puts it. It does not check a full build's own index.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { index } from "./index.gen";

const SRC = join(import.meta.dirname, "..");

describe("generated timeseries index", () => {
  const datasets = Object.values(index.byDataset);

  it("lists at least one dataset", () => {
    expect(datasets.length).toBeGreaterThan(0);
  });

  it("points each dataset at the CSV of a timeseries file in src/data", () => {
    const bad = datasets
      .map((d) => d.path)
      .filter(
        (p) =>
          !/^\/data\/.+\.csv$/.test(p) ||
          !existsSync(join(SRC, p.replace(/\.csv$/, ".json"))),
      );
    expect(bad).toEqual([]);
  });

  it("gives each pathway entry the same path as its dataset", () => {
    const mismatched = Object.values(index.byPathway)
      .flat()
      .filter((item) => item.path !== index.byDataset[item.datasetId]?.path);
    expect(mismatched).toEqual([]);
  });
});
