// scripts/build-timeseries-files.ts
// Build a compact linkage index of the v2 timeseries files under src/data/**,
// and the per-dataset files the site serves for plotting and download.
//
// Every problem is fatal (#1121): a file that does not parse, a timeseries
// without an `id` or `pathwayId`, two files with the same `id`, and any error
// while copying a file or writing its CSV. Nothing is written, and the CLI
// (build-timeseries-files.cli.ts) exits 1. It works in two passes: first it
// reads and indexes every file, and lists every problem that pass finds; only
// if there are none does it copy the files and write the CSVs, listing every
// problem of that pass. So a copy or CSV problem (an unknown metric, say) shows
// up once the first pass is clean. The index-only mode (`publicData: false`,
// `--index-only`), used by tests and lint, skips the second pass.
// `npm run schema:check` reports all of these files in one run, with more
// detail, and also rejects an unknown sector, metric or technology; this is
// the build's own guard, for when it runs alone (`prebuild`, `predev`).
//
// This module has no side effects on import. The CLI runs it, and so does the
// vitest globalSetup (vitest-global-setup.ts), in process.
//
// Env flags:
//   - TS_INDEX_DEBUG=1 : verbose logs for skipped non-timeseries files & rows
//
// Detection: a timeseries file is one whose $schema contains
// "pathwayTimeseries.v2.json".
//
// Output:
//   - src/data/index.gen.ts and public/data/index.json with { byPathway, byDataset }.
//   - public/data/<publisher>/<file>.json (a copy, fetched by the plots) and .csv
//     (the download).

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getSectorDefinition,
  getMetricDefinition,
  getTechnologyDefinition,
} from "../src/utils/timeseriesTaxonomy.ts";
import {
  jsonToCsv,
  publisherLabel,
  sectorSegmentColumns,
} from "./timeseries-csv.ts";

const DEBUG = process.env.TS_INDEX_DEBUG === "1";

// The repo root, from this file's location rather than the cwd, so the vitest
// globalSetup finds it whatever directory the runner starts in.
const DEFAULT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

type Header = {
  $schema?: string;
  id?: unknown;
  pathwayId?: unknown;
  name?: string;
  summary?: unknown;
};

type IndexItem = {
  datasetId: string;
  label?: string;
  path: string;
  summary?: unknown;
};

type TimeseriesIndex = {
  byPathway: Record<string, IndexItem[]>;
  byDataset: Record<
    string,
    {
      datasetId: string;
      pathwayIds: string[];
      label?: string;
      path: string;
      summary?: unknown;
    }
  >;
};

const TS_SCHEMA_MATCHERS = ["pathwayTimeseries.v2.json"];

function logDebug(...args: any[]) {
  if (DEBUG) console.log("[timeseries-index][debug]", ...args);
}
function logInfo(...args: any[]) {
  console.log("[timeseries-index]", ...args);
}

function sanitizeStrings<T>(obj: T): T {
  const clean = (v: unknown): unknown =>
    typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v;

  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k, clean(v)]),
  ) as T;
}

async function isDir(p: string) {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function* walk(dir: string): AsyncGenerator<string> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile() && e.name.toLowerCase().endsWith(".json")) yield full;
  }
}

function isTimeseriesHeader(h: unknown): h is Header {
  if (!h || typeof h !== "object") return false;
  const s = (h as Header).$schema;
  if (typeof s !== "string") return false;
  return TS_SCHEMA_MATCHERS.some((m) => s.includes(m));
}

function isNonEmptyStringArray(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((x) => typeof x === "string" && x !== "")
  );
}

// Map absolute file path under src/data/** to a web path, defaulting to "/data/..."
function toWebPath(abs: string): string {
  const marker = `${path.sep}src${path.sep}data${path.sep}`;
  const i = abs.lastIndexOf(marker);
  if (i >= 0) {
    const tail = abs
      .slice(i + `${path.sep}src${path.sep}`.length)
      .split(path.sep)
      .join("/");
    // tail starts with "data/..."
    return "/" + tail; // "/data/..."
  }
  // Fallback—shouldn't happen in this repo.
  return "/data/" + path.basename(abs);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The download's rows for one parsed timeseries file. */
function exportRowsFor(parsed: any): Record<string, unknown>[] {
  const getRowMetadata = (
    sectorRaw: string,
    metricRaw: string,
    technologyRaw: string,
  ): Record<string, unknown> => {
    // Normalize keys; treat null / "null" / empty as "no key"
    const sector = sectorRaw?.trim();
    const metric = metricRaw && metricRaw !== "null" ? metricRaw.trim() : "";
    const technology =
      technologyRaw && technologyRaw !== "null" ? technologyRaw.trim() : "";

    logDebug(
      `  getRowMetadata: sector=${sector}, metric=${metric}, technology=${technology}`,
    );

    const pub = parsed.publication;
    // License (optional)
    const licensePart = pub.license ? `License: ${pub.license}` : "";
    // Links (optional array)
    const linksPart =
      Array.isArray(pub.links) && pub.links.length > 0
        ? pub.links.map((l) => `${l.description}: ${l.url}`).join(", ")
        : "";
    // Collect optional parentheses content
    const optionalParts = [licensePart, linksPart].filter(Boolean).join(", ");
    const optionalBlock = optionalParts ? ` (${optionalParts})` : "";
    // Final string
    const source = `${publisherLabel(pub.publisher)}, ${pub.year}, ${pub.title.full}${optionalBlock}`;

    // Look up definitions from centralized taxonomy. These throw on an unknown
    // key, which fails the build; validateTimeseries rejects such rows first.
    const sectorDef = getSectorDefinition(sector);

    const metricDef = metric
      ? getMetricDefinition(sectorDef.key, metric)
      : undefined;

    const techDef = technology
      ? getTechnologyDefinition(sectorDef.key, technology)
      : undefined;

    const outRaw = {
      publisher: publisherLabel(pub.publisher),
      publicationName: parsed.publication.title.full,
      publicationYear: parsed.publication.year,
      pathwayName: parsed.pathwayName,
      source,
      sector: sectorDef.displayName,
      emissionsScope: parsed.emissionsScope,
      metric: metricDef?.displayName ?? "",
      definitionMetric: metricDef?.definition ?? "",
      technology: techDef?.displayName ?? "",
      definitionTechnology: techDef?.definition ?? "",
    };

    // First sanitize whitespace
    const sanitized = sanitizeStrings(outRaw);

    // Then remove empty-string / undefined / null fields
    const cleaned = Object.fromEntries(
      Object.entries(sanitized).filter(([_, v]) => {
        if (v === null || v === undefined) return false;
        if (typeof v === "string" && v.trim() === "") return false;
        return true;
      }),
    );

    logDebug(`    returning metadata: ${JSON.stringify(cleaned)}`);
    return cleaned;
  };

  logDebug(
    `  parsed.data has ${Array.isArray(parsed.data) ? parsed.data.length : 0} rows.`,
  );

  if (!Array.isArray(parsed.data) || parsed.data.length === 0) return [];
  return parsed.data.map((rowRaw: unknown) => {
    logDebug(`    Processing row: ${JSON.stringify(rowRaw)}`);
    const row = rowRaw as Record<string, unknown>;
    const sector = String(row.sector ?? "");
    const metric =
      row.metric === null || row.metric === undefined ? "" : String(row.metric);
    const technology =
      row.technology === null || row.technology === undefined
        ? ""
        : String(row.technology);

    const rowMetadata = getRowMetadata(sector, metric, technology);
    const segmentColumns = sectorSegmentColumns(
      sector,
      Array.isArray(row.sectorSegment)
        ? (row.sectorSegment as string[])
        : undefined,
    );

    const out = {
      publisher: rowMetadata.publisher,
      publication_name: rowMetadata.publicationName,
      publication_year: rowMetadata.publicationYear,
      pathway_name: rowMetadata.pathwayName,
      year: row.year,
      geography: row.geography,
      sector: rowMetadata.sector,
      technology: rowMetadata.technology,
      metric: rowMetadata.metric,
      value: row.value,
      unit: row.unit,
      source: rowMetadata.source,
      emissions_scope: rowMetadata.emissionsScope,
      sector_segment: segmentColumns.sector_segment,
      definition_technology: rowMetadata.definitionTechnology,
      definition_metric: rowMetadata.definitionMetric,
      definition_sector_segment: segmentColumns.definition_sector_segment,
    };
    logDebug(`    Export row: ${JSON.stringify(out)}`);
    return out;
  });
}

/** A one-pass summary of a file's rows, merged into its index entry. */
function computeSummary(rawData: unknown): Record<string, unknown> {
  const computed: Record<string, unknown> = {};
  if (!Array.isArray(rawData) || rawData.length === 0) return computed;
  let minYear: number | undefined;
  let maxYear: number | undefined;
  let rowCount = 0;
  const sectors = new Set<string>();
  const geos = new Set<string>();
  const metrics = new Set<string>();
  const segments = new Set<string>();

  for (const row of rawData as any[]) {
    rowCount++;
    // Year from explicit 'year' or from 'date'
    const y =
      typeof row?.year === "number"
        ? row.year
        : row?.date
          ? new Date(row.date).getUTCFullYear()
          : undefined;
    if (typeof y === "number" && Number.isFinite(y)) {
      if (minYear === undefined || y < minYear) minYear = y;
      if (maxYear === undefined || y > maxYear) maxYear = y;
    }
    // Unique sectors
    if (typeof row?.sector === "string" && row.sector) sectors.add(row.sector);
    // Unique geographies (prefer 'geography', fallback 'region')
    const g =
      typeof row?.geography === "string"
        ? row.geography
        : typeof row?.region === "string"
          ? row.region
          : undefined;
    if (g) geos.add(g);
    // Unique metrics
    if (typeof row?.metric === "string" && row.metric) metrics.add(row.metric);
    // Unique sector segments (v2 rows carry a list)
    if (Array.isArray(row?.sectorSegment))
      for (const seg of row.sectorSegment)
        if (typeof seg === "string" && seg) segments.add(seg);
  }

  if (rowCount > 0) computed.rowCount = rowCount;
  if (minYear !== undefined && maxYear !== undefined) {
    computed.yearRange = [minYear, maxYear];
  }
  if (sectors.size > 0) {
    computed.sectorCount = sectors.size;
    computed.sectors = [...sectors].sort();
  }
  if (geos.size > 0) {
    computed.geographyCount = geos.size;
    computed.geographies = [...geos].sort();
  }
  if (segments.size > 0) computed.sectorSegments = [...segments].sort();
  if (metrics.size > 0) computed.metrics = [...metrics].sort();
  return computed;
}

export type BuildTimeseriesOptions = {
  /** The repo root. Default: the parent of this script's folder. */
  root?: string;
  /**
   * Also copy each dataset to public/data, write its CSV, and write
   * public/data/index.json. Default true. With false, only index.gen.ts is
   * written, with each dataset pointing at its CSV URL as a full build would
   * (a full build that can't write a CSV fails instead). The copy and CSV
   * pass, and the problems it would find, are skipped. Tests and lint need
   * only index.gen.ts, so they pass false and skip writing ~285 MB.
   */
  publicData?: boolean;
};

/**
 * Build the index, and the public copies unless `publicData` is false.
 *
 * Returns the problems found rather than exiting, so tests can call it. The
 * index files are written only when there are none. Problems reading and
 * indexing the files are all listed together; the copy and CSV pass runs only
 * once those are fixed, then lists all of its own.
 */
export async function buildTimeseriesFiles({
  root = DEFAULT_ROOT,
  publicData = true,
}: BuildTimeseriesOptions = {}): Promise<{
  errors: string[];
  datasetCount: number;
}> {
  const DATA_DIR = path.join(root, "src", "data");
  const PUBLIC_DATA_DIR = path.join(root, "public", "data");
  const rel = (p: string) => path.relative(root, p);

  if (!(await isDir(DATA_DIR)))
    return { errors: [`Not found: ${DATA_DIR}`], datasetCount: 0 };

  const errors: string[] = [];
  const byPathway: TimeseriesIndex["byPathway"] = {};
  const byDataset: TimeseriesIndex["byDataset"] = {};
  /** datasetId -> the source file it came from. */
  const sourceById = new Map<string, string>();
  const debugNonTimeseries: string[] = [];

  for await (const file of walk(DATA_DIR)) {
    let parsed: unknown;
    try {
      // Plain JSON, as schema:check reads it. The data has no comments, and
      // the old comment stripper cut any value containing " //" (#1121).
      parsed = JSON.parse(await fs.readFile(file, "utf8"));
    } catch (e) {
      errors.push(`${rel(file)}: not valid JSON: ${errorMessage(e)}`);
      continue;
    }

    if (!isTimeseriesHeader(parsed)) {
      if (DEBUG) debugNonTimeseries.push(rel(file));
      continue;
    }

    const datasetId = parsed.id;
    const pids = parsed.pathwayId;
    if (typeof datasetId !== "string" || datasetId === "") {
      errors.push(`${rel(file)}: timeseries has no "id"`);
      continue;
    }
    if (!isNonEmptyStringArray(pids)) {
      errors.push(
        `${rel(file)}: timeseries has no "pathwayId" list of pathway ids`,
      );
      continue;
    }
    const earlier = sourceById.get(datasetId);
    if (earlier !== undefined) {
      errors.push(
        `${rel(file)}: id "${datasetId}" is also used by ${rel(earlier)}`,
      );
      continue;
    }
    sourceById.set(datasetId, file);

    const label = parsed.name;
    const webPath = toWebPath(file);

    // Merge with any author-provided summary in the file (computed wins on conflicts)
    const userSummary =
      parsed.summary && typeof parsed.summary === "object"
        ? (parsed.summary as Record<string, unknown>)
        : {};
    const summary = {
      ...userSummary,
      ...computeSummary((parsed as any).data),
    };

    byDataset[datasetId] = {
      datasetId,
      pathwayIds: [...new Set(pids)].sort(),
      label,
      summary,
      path: webPath,
    };
    for (const pid of pids) {
      if (!byPathway[pid]) byPathway[pid] = [];
      byPathway[pid].push({ datasetId, label, summary, path: webPath });
    }
  }

  if (DEBUG && debugNonTimeseries.length) {
    logDebug(`Non-timeseries JSON skipped (${debugNonTimeseries.length}):`);
    for (const f of debugNonTimeseries) logDebug("  -", f);
  }
  if (errors.length) return { errors, datasetCount: 0 };

  // Deterministic ordering
  for (const pid of Object.keys(byPathway)) {
    byPathway[pid].sort((a, b) => a.datasetId.localeCompare(b.datasetId));
  }
  const out: TimeseriesIndex = { byPathway, byDataset };

  // -------------------------------
  // Copy dataset files to public/ and point the index at the CSV download
  // -------------------------------
  if (publicData) await fs.mkdir(PUBLIC_DATA_DIR, { recursive: true });

  for (const [dsId, ds] of Object.entries(out.byDataset)) {
    logDebug(`Processing datasetId: ${dsId}`);
    const srcAbs = sourceById.get(dsId) as string;
    // Preserve subfolders under data/
    const relUnderData = ds.path.replace(/^\/?data\/?/, ""); // "foo/bar.json"
    const destAbsJson = path.join(PUBLIC_DATA_DIR, relUnderData);
    const publicUrl = `/data/${relUnderData.replace(/\.json$/i, ".csv")}`;
    // Point both views of the dataset at the download.
    const pointAtCsv = () => {
      ds.path = publicUrl;
      for (const pid of ds.pathwayIds)
        for (const item of out.byPathway[pid])
          if (item.datasetId === dsId) item.path = publicUrl;
    };
    if (!publicData) {
      pointAtCsv();
      continue;
    }
    try {
      await fs.mkdir(path.dirname(destAbsJson), { recursive: true });
      await fs.copyFile(srcAbs, destAbsJson);

      const parsed = JSON.parse(await fs.readFile(srcAbs, "utf8"));
      const exportRows = exportRowsFor(parsed);
      logDebug(`  Preparing to export ${exportRows.length} rows to CSV.`);

      const csvData = exportRows.length > 0 ? jsonToCsv(exportRows) : "";
      const destAbsCsv = destAbsJson.replace(/\.json$/i, ".csv");
      await fs.writeFile(destAbsCsv, csvData, "utf8");
      logDebug(`  Generated CSV: ${publicUrl}`);
      pointAtCsv();
    } catch (e) {
      // Fatal (#1121): leaving the entry on its source .json path would
      // publish a download link that points nowhere.
      errors.push(
        `${rel(srcAbs)}: could not copy it or write its CSV: ${errorMessage(e)}`,
      );
    }
  }
  if (errors.length) return { errors, datasetCount: 0 };
  if (publicData) {
    logInfo(
      `Copied dataset files to ${rel(PUBLIC_DATA_DIR)} and generated CSVs.`,
    );
  }

  // -------------------------------
  // Emit TS module for build-time import + JSON for inspection/fetch
  // -------------------------------
  const GEN_TS = path.join(DATA_DIR, "index.gen.ts");
  const banner =
    "/* AUTO-GENERATED FILE. DO NOT EDIT OR COMMIT (it is git-ignored).\n   Created by scripts/build-timeseries-files.ts: npm run build:timeseries */\n";
  const tsExport =
    banner +
    `export type TimeseriesIndexItem = { datasetId: string; label?: string; path: string; summary?: unknown };
  export type TimeseriesIndex = {
    byPathway: Record<string, TimeseriesIndexItem[]>;
    byDataset: Record<string, { datasetId: string; pathwayIds: string[]; label?: string; path: string; summary?: unknown }>;
  };
  export const index: TimeseriesIndex = ${JSON.stringify(out, null, 2)} as const;
  export default index;
  `;
  // Write only when the content changed, so a dev server or test watcher
  // doesn't see a change on every run. Write a temp file and rename it over
  // the old one, so a dev server or another run (dev, test and lint all
  // generate it) never reads a half-written module.
  const current = await fs.readFile(GEN_TS, "utf8").catch(() => null);
  if (current === tsExport) {
    logInfo(`${rel(GEN_TS)} is up to date.`);
  } else {
    const tmp = `${GEN_TS}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tmp, tsExport, "utf8");
      await fs.rename(tmp, GEN_TS);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
    logInfo(`Wrote ${rel(GEN_TS)}.`);
  }

  if (publicData) {
    const PUBLIC_INDEX = path.join(PUBLIC_DATA_DIR, "index.json");
    await fs.writeFile(
      PUBLIC_INDEX,
      JSON.stringify(out, null, 2) + "\n",
      "utf8",
    );
    logInfo(`Wrote ${rel(PUBLIC_INDEX)}`);
  }

  return { errors, datasetCount: Object.keys(byDataset).length };
}
