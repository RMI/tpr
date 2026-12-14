import { describe, it, expect } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, shouldFail } from "./schema-check-files.ts";
import v2Minimal from "../testdata/valid/pathwayMetadata_v2_minimal.json" with { type: "json" };

const TIMESERIES_V2 =
  "http://pathways.rmi.org/schema/pathwayTimeseries.v2.json";

/** v2Minimal, but covering Power, so a Power timeseries can serve it. */
const powerPathway = {
  ...v2Minimal,
  sectors: [{ name: "Power", technologies: [] }],
};

const powerRow = (over: Record<string, unknown> = {}) => ({
  year: 2030,
  geography: "South East Asia",
  sector: "power",
  sectorSegment: ["Power generation"],
  technology: "solar",
  metric: "capacity",
  value: 1,
  unit: "GW",
  ...over,
});

const timeseries = (rows: unknown[]) => ({
  $schema: TIMESERIES_V2,
  id: "pathway-v2-minimal_timeseries",
  pathwayId: [v2Minimal.id],
  name: "Test series",
  description: "A test series.",
  publication: v2Minimal.publication,
  pathwayName: "Test",
  emissionsScope: "CO2",
  data: rows,
});

describe("shouldFail", () => {
  it("fails on schema errors only in strict mode (#449)", () => {
    expect(
      shouldFail({
        strict: true,
        invalid: 1,
        unroutable: 0,
        timeseries: 0,
        unparseable: 0,
      }),
    ).toBe(true);
    expect(
      shouldFail({
        strict: false,
        invalid: 1,
        unroutable: 0,
        timeseries: 0,
        unparseable: 0,
      }),
    ).toBe(false);
  });

  it("fails on a file no schema accepts in every mode", () => {
    expect(
      shouldFail({
        strict: false,
        invalid: 1,
        unroutable: 1,
        timeseries: 0,
        unparseable: 0,
      }),
    ).toBe(true);
    expect(
      shouldFail({
        strict: true,
        invalid: 1,
        unroutable: 1,
        timeseries: 0,
        unparseable: 0,
      }),
    ).toBe(true);
  });

  it("fails on an invalid timeseries file in every mode (#1118)", () => {
    expect(
      shouldFail({
        strict: false,
        invalid: 1,
        unroutable: 0,
        timeseries: 1,
        unparseable: 0,
      }),
    ).toBe(true);
    expect(
      shouldFail({
        strict: true,
        invalid: 1,
        unroutable: 0,
        timeseries: 1,
        unparseable: 0,
      }),
    ).toBe(true);
  });

  it("fails on a file that is not valid JSON in every mode", () => {
    for (const strict of [true, false])
      expect(
        shouldFail({
          strict,
          invalid: 1,
          unroutable: 0,
          timeseries: 0,
          unparseable: 1,
        }),
      ).toBe(true);
  });

  it("passes a clean run", () => {
    expect(
      shouldFail({
        strict: true,
        invalid: 0,
        unroutable: 0,
        timeseries: 0,
        unparseable: 0,
      }),
    ).toBe(false);
  });
});

describe("run", () => {
  async function inTempDir(
    files: Record<string, unknown>,
  ): Promise<Awaited<ReturnType<typeof run>>> {
    const dir = await mkdtemp(join(tmpdir(), "schema-check-"));
    try {
      for (const [name, data] of Object.entries(files))
        await writeFile(
          join(dir, name),
          typeof data === "string" ? data : JSON.stringify(data),
        );
      return await run(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("counts a retired v1 file as unroutable", async () => {
    const result = await inTempDir({
      "v1.json": {
        ...v2Minimal,
        $schema: "http://pathways.rmi.org/schema/pathwayMetadata.v1.json",
      },
    });
    expect(result.invalid).toHaveLength(1);
    expect(result.unroutableCount).toBe(1);
  });

  it("counts a file naming a shared fragment as unroutable", async () => {
    const result = await inTempDir({
      "fragment.json": {
        ...v2Minimal,
        $schema: "http://pathways.rmi.org/schema/common/label.v1.json",
      },
    });
    expect(result.invalid).toHaveLength(1);
    expect(result.unroutableCount).toBe(1);
  });

  it("does not count a schema-invalid v2 file as unroutable", async () => {
    const result = await inTempDir({
      "bad.json": { ...v2Minimal, pathwayType: "Nonsense" },
    });
    expect(result.invalid).toHaveLength(1);
    expect(result.unroutableCount).toBe(0);
  });

  it("passes a valid metadata file with a valid timeseries", async () => {
    const result = await inTempDir({
      "p.json": powerPathway,
      "p_timeseries.json": timeseries([powerRow()]),
    });
    expect(result.invalid).toEqual([]);
    expect(result.validCount).toBe(2);
  });

  it("counts a timeseries row the build cannot publish as fatal (#1118)", async () => {
    const result = await inTempDir({
      "p.json": powerPathway,
      "p_timeseries.json": timeseries([
        powerRow({
          sector: "steel",
          sectorSegment: ["Steelmaking"],
          technology: null,
        }),
      ]),
    });
    expect(result.invalid.map((p) => p.errors)).toEqual([
      [
        '/data/0/sector sector "steel" (Steel) is not a sector pathway pathway-v2-minimal declares',
        '/data/0/metric "capacity" is not a metric the taxonomy defines for Steel',
      ],
    ]);
    expect(result.timeseriesCount).toBe(1);
  });

  it("counts a schema-invalid timeseries as fatal too (#1117's electricVehicles row)", async () => {
    const result = await inTempDir({
      "p.json": powerPathway,
      "p_timeseries.json": timeseries([
        powerRow({ technology: "electricVehicles" }),
      ]),
    });
    expect(result.invalid).toHaveLength(1);
    expect(result.timeseriesCount).toBe(1);
    expect(
      shouldFail({
        strict: false,
        invalid: result.invalid.length,
        unroutable: result.unroutableCount,
        timeseries: result.timeseriesCount,
        unparseable: result.unparseableCount,
      }),
    ).toBe(true);
  });

  it("keeps an invalid metadata file lenient, and still checks its timeseries against it", async () => {
    const result = await inTempDir({
      "p.json": { ...powerPathway, pathwayType: "Nonsense" },
      "p_timeseries.json": timeseries([powerRow()]),
    });
    expect(result.invalid.map((p) => p.name)).toEqual([
      expect.stringMatching(/p\.json$/),
    ]);
    expect(result.timeseriesCount).toBe(0);
    expect(
      shouldFail({
        strict: false,
        invalid: result.invalid.length,
        unroutable: result.unroutableCount,
        timeseries: result.timeseriesCount,
        unparseable: result.unparseableCount,
      }),
    ).toBe(false);
  });

  it("reports every file that is not valid JSON, instead of crashing", async () => {
    const result = await inTempDir({
      "p.json": powerPathway,
      "broken.json": '{ "id": ',
      "empty.json": "",
    });
    expect(result.unparseableCount).toBe(2);
    expect(result.invalid.map((p) => p.errors[0])).toEqual([
      expect.stringMatching(/^not valid JSON: /),
      expect.stringMatching(/^not valid JSON: /),
    ]);
    // The parseable file is still checked.
    expect(result.validCount).toBe(1);
  });
});
