// @vitest-environment node
//
// "not applicable" is never prose in a core driver or dependency (#1105). A
// null core driver already means "not a core driver for this pathway", and a
// dependency that does not apply has no row. The importer once wrote the
// workbook's "not applicable" cells as text: 137 drivers reading
// "not applicable." and 391 dependency rows with evidence "No evidence", which
// the UI showed as real content.
//
// Reads the files with fs rather than importing pathwayMetadata.ts, which
// loads every data file and can run a test worker out of memory.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const DATA_DIR = join(process.cwd(), "src", "data");
const NOT_APPLICABLE = /^\s*not applicable\b/i;

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return jsonFiles(full);
    return e.isFile() && e.name.endsWith(".json") ? [full] : [];
  });
}

type Metadata = {
  coreDrivers?: Record<string, string | null>;
  dependencies?: Array<{
    dependency_name: string;
    sector: string;
    dependency_description: string;
  }>;
};

describe("src/data not-applicable prose (#1105)", () => {
  // Timeseries files are left out before parsing, as pathwayMetadata.ts's glob
  // leaves them out: they hold no core drivers or dependencies, and together
  // they are some 55 MB. timeseriesNaming.test.ts keeps the suffix exact.
  const docs = jsonFiles(DATA_DIR)
    .filter((file) => !file.endsWith("_timeseries.json"))
    .map((file) => ({
      file: relative(DATA_DIR, file),
      data: JSON.parse(readFileSync(file, "utf8")) as Metadata,
    }))
    .filter(({ data }) => data.coreDrivers || data.dependencies);

  it("finds pathway metadata files", () => {
    expect(docs.length).toBeGreaterThan(0);
  });

  it("has no core driver that starts with 'not applicable'", () => {
    const hits = docs.flatMap(({ file, data }) =>
      Object.entries(data.coreDrivers ?? {})
        .filter(([, v]) => typeof v === "string" && NOT_APPLICABLE.test(v))
        .map(([field]) => `${file}: coreDrivers.${field}`),
    );
    expect(hits).toEqual([]);
  });

  it("has no dependency whose description starts with 'not applicable'", () => {
    const hits = docs.flatMap(({ file, data }) =>
      (data.dependencies ?? [])
        .filter((d) => NOT_APPLICABLE.test(d.dependency_description ?? ""))
        .map((d) => `${file}: ${d.dependency_name} (${d.sector})`),
    );
    expect(hits).toEqual([]);
  });
});
