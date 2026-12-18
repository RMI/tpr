// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTimeseriesFiles } from "./build-timeseries-files.ts";
import v2Minimal from "../testdata/valid/pathwayMetadata_v2_minimal.json" with { type: "json" };

const TIMESERIES_V2 =
  "http://pathways.rmi.org/schema/pathwayTimeseries.v2.json";

const row = (over: Record<string, unknown> = {}) => ({
  year: 2030,
  geography: "Global",
  sector: "power",
  sectorSegment: ["Power generation"],
  technology: "solar",
  metric: "capacity",
  value: 1,
  unit: "GW",
  ...over,
});

const timeseries = (over: Record<string, unknown> = {}) => ({
  $schema: TIMESERIES_V2,
  id: "P1_timeseries",
  pathwayId: ["P1"],
  name: "Test series",
  description: "A test series.",
  publication: v2Minimal.publication,
  pathwayName: "Test",
  emissionsScope: "CO2",
  data: [row()],
  ...over,
});

let root: string | undefined;

/** A repo root whose src/data holds `files` (path -> JSON value or raw text). */
async function repoWith(files: Record<string, unknown>): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "build-timeseries-"));
  for (const [name, content] of Object.entries(files)) {
    const full = join(root, "src", "data", name);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(
      full,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return root;
}

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

/** Build quietly: the script logs its progress. */
async function build(dir: string, opts: { publicData?: boolean } = {}) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  return buildTimeseriesFiles({ root: dir, ...opts });
}

const indexWritten = (dir: string) =>
  existsSync(join(dir, "src", "data", "index.gen.ts"));

describe("buildTimeseriesFiles", () => {
  it("indexes a valid file, points it at its CSV, and marks the index as generated", async () => {
    const dir = await repoWith({ "pub/P1_timeseries.json": timeseries() });
    const result = await build(dir);
    expect(result).toEqual({ errors: [], datasetCount: 1 });
    const gen = await readFile(
      join(dir, "src", "data", "index.gen.ts"),
      "utf8",
    );
    expect(gen).toContain("AUTO-GENERATED FILE. DO NOT EDIT OR COMMIT");
    expect(gen).toContain("Created by scripts/build-timeseries-files.ts");
    expect(gen).toContain('"path": "/data/pub/P1_timeseries.csv"');
    expect(
      existsSync(join(dir, "public", "data", "pub", "P1_timeseries.csv")),
    ).toBe(true);
  });

  it("fails on a JSON file that does not parse, instead of skipping it (#1121)", async () => {
    const dir = await repoWith({
      "pub/P1_timeseries.json": timeseries(),
      "pub/broken.json": '{ "id": ',
    });
    const { errors } = await build(dir);
    expect(errors).toEqual([
      expect.stringMatching(/^src\/data\/pub\/broken\.json: not valid JSON/),
    ]);
    expect(indexWritten(dir)).toBe(false);
  });

  it("fails on two files with the same id, instead of keeping the last (#1121)", async () => {
    const dir = await repoWith({
      "a/one_timeseries.json": timeseries(),
      "b/two_timeseries.json": timeseries(),
    });
    const { errors } = await build(dir);
    expect(errors).toEqual([
      expect.stringMatching(
        /two_timeseries\.json: id "P1_timeseries" is also used by .*one_timeseries\.json$/,
      ),
    ]);
    expect(indexWritten(dir)).toBe(false);
  });

  it.each([
    ["no id", { id: undefined }, /has no "id"/],
    ["no pathwayId", { pathwayId: undefined }, /has no "pathwayId"/],
    ["an empty pathwayId", { pathwayId: [] }, /has no "pathwayId"/],
    ["a v1-style string pathwayId", { pathwayId: "P1" }, /has no "pathwayId"/],
  ])("fails on a timeseries with %s", async (_, over, message) => {
    const dir = await repoWith({
      "pub/P1_timeseries.json": timeseries(over),
    });
    const { errors } = await build(dir);
    expect(errors).toEqual([expect.stringMatching(message)]);
    expect(indexWritten(dir)).toBe(false);
  });

  it("fails when a CSV cannot be written, instead of linking the source .json (#1121)", async () => {
    // A row the taxonomy cannot look up: validateTimeseries rejects it, but
    // the build must not publish around it if it gets this far.
    const dir = await repoWith({
      "pub/P1_timeseries.json": timeseries({
        data: [row({ sector: "steel", technology: null })],
      }),
    });
    const { errors } = await build(dir);
    expect(errors).toEqual([
      expect.stringMatching(
        /^src\/data\/pub\/P1_timeseries\.json: could not copy it or write its CSV: .*"capacity".*"steel"/,
      ),
    ]);
    expect(indexWritten(dir)).toBe(false);
  });

  it("keeps a value containing // or /* intact (#1121)", async () => {
    const dir = await repoWith({
      "pub/P1_timeseries.json": timeseries({
        name: "Series // with /* slashes */",
        pathwayName: "A https://example.com // path",
      }),
    });
    const { errors } = await build(dir);
    expect(errors).toEqual([]);
    const gen = await readFile(
      join(dir, "src", "data", "index.gen.ts"),
      "utf8",
    );
    expect(gen).toContain('"label": "Series // with /* slashes */"');
    const csv = await readFile(
      join(dir, "public", "data", "pub", "P1_timeseries.csv"),
      "utf8",
    );
    expect(csv).toContain("A https://example.com // path");
  });

  it("ignores JSON that is not a timeseries", async () => {
    const dir = await repoWith({
      "pub/P1.json": v2Minimal,
      "pub/P1_timeseries.json": timeseries(),
    });
    expect(await build(dir)).toEqual({ errors: [], datasetCount: 1 });
  });

  it("leaves an unchanged index.gen.ts alone", async () => {
    const dir = await repoWith({ "pub/P1_timeseries.json": timeseries() });
    await build(dir, { publicData: false });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await buildTimeseriesFiles({ root: dir, publicData: false });
    expect(log).toHaveBeenCalledWith(
      "[timeseries-index]",
      "src/data/index.gen.ts is up to date.",
    );
  });

  describe("with publicData: false (tests and lint)", () => {
    it("writes only index.gen.ts, pointing at the CSV a full build writes", async () => {
      const dir = await repoWith({ "pub/P1_timeseries.json": timeseries() });
      expect(await build(dir, { publicData: false })).toEqual({
        errors: [],
        datasetCount: 1,
      });
      const gen = await readFile(
        join(dir, "src", "data", "index.gen.ts"),
        "utf8",
      );
      expect(gen).toContain('"path": "/data/pub/P1_timeseries.csv"');
      expect(existsSync(join(dir, "public"))).toBe(false);
    });

    it("still fails on the indexing pass's problems, writing nothing", async () => {
      const dir = await repoWith({
        "pub/a_timeseries.json": timeseries({ id: undefined }),
      });
      const { errors } = await build(dir, { publicData: false });
      expect(errors).toEqual([
        'src/data/pub/a_timeseries.json: timeseries has no "id"',
      ]);
      expect(indexWritten(dir)).toBe(false);
    });

    it("skips the CSV pass, so a row the taxonomy can't look up is left to schema:check", async () => {
      const dir = await repoWith({
        "pub/P1_timeseries.json": timeseries({
          data: [row({ sector: "steel", technology: null })],
        }),
      });
      expect(await build(dir, { publicData: false })).toEqual({
        errors: [],
        datasetCount: 1,
      });
    });
  });

  it("lists every problem of the indexing pass in one run", async () => {
    const dir = await repoWith({
      "pub/broken.json": "nope",
      "pub/a_timeseries.json": timeseries({ id: undefined }),
      "pub/b_timeseries.json": timeseries({ pathwayId: [] }),
    });
    const { errors } = await build(dir);
    expect(errors).toHaveLength(3);
  });
});
