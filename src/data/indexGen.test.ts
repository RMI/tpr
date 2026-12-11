// @vitest-environment node
// src/data/index.gen.ts is git-ignored, and scripts/vitest-global-setup.ts
// generates it before the tests run. Check that it did, and that the module
// agrees with the public/data copy the site fetches.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { index } from "./index.gen";

const ROOT = join(import.meta.dirname, "..", "..");

describe("generated timeseries index", () => {
  it("matches public/data/index.json", () => {
    const json: unknown = JSON.parse(
      readFileSync(join(ROOT, "public", "data", "index.json"), "utf8"),
    );
    expect(index).toEqual(json);
  });

  it("lists at least one dataset, each with a file under public/", () => {
    const datasets = Object.values(index.byDataset);
    expect(datasets.length).toBeGreaterThan(0);
    const missing = datasets
      .map((d) => d.path)
      .filter((p) => !existsSync(join(ROOT, "public", p)));
    expect(missing).toEqual([]);
  });
});
