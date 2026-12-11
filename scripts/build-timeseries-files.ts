// scripts/build-timeseries-files.ts
// Build a compact linkage index from arbitrary JSON under src/data/**, and the
// per-dataset files the site serves for plotting and download.
//
// Behavior (env flags):
//   - TS_INDEX_STRICT=1 : exit(1) if any timeseries is malformed (missing datasetId/id or pathwayID)
//   - TS_INDEX_DEBUG=1  : verbose logs for skipped files & reasons
//
// Detection & normalization:
//   - Identify timeseries by $schema containing "pathwayTimeseries.v2.json"
//     (or the full URL).
//   - datasetId  := datasetId | id
//   - pathwayIDs := pathwayID (string|array) | pathwayIds | pathwayId
//   - label      := label | name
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
  UnknownTaxonomyError,
} from "../src/utils/timeseriesTaxonomy.ts";
import {
  jsonToCsv,
  publisherLabel,
  sectorSegmentColumns,
} from "./timeseries-csv.ts";

const STRICT = process.env.TS_INDEX_STRICT === "1";
const DEBUG = process.env.TS_INDEX_DEBUG === "1";

type Header = {
  $schema?: string;
  datasetId?: string;
  id?: string;
  // You use singular key "pathwayID" (array or string). We also accept common variants.
  pathwayID?: string | string[];
  pathwayIds?: string[];
  pathwayId?: string | string[];
  label?: string;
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

// The repo root, from this file's location rather than the cwd, so the vitest
// globalSetup finds it whatever directory the runner starts in.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "src", "data");

const TS_SCHEMA_MATCHERS = ["pathwayTimeseries.v2.json"];

function logDebug(...args: any[]) {
  if (DEBUG) console.log("[timeseries-index][debug]", ...args);
}
function logInfo(...args: any[]) {
  console.log("[timeseries-index]", ...args);
}
function logWarn(...args: any[]) {
  console.warn("[timeseries-index]", ...args);
}
function logError(...args: any[]) {
  console.error("[timeseries-index]", ...args);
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

// Minimal comment stripping to tolerate // and /* */ in JSON files.
function parseJsonWithComments(raw: string): any {
  let s = raw.replace(/\/\*[\s\S]*?\*\//g, ""); // remove /* block */ comments
  s = s.replace(/(^|\s)\/\/.*$/gm, ""); // remove // line comments (line-wise)
  return JSON.parse(s);
}

function isTimeseriesHeader(h: Header | null | undefined): h is Header {
  if (!h || typeof h !== "object") return false;
  const s = h.$schema;
  if (typeof s !== "string") return false;
  return TS_SCHEMA_MATCHERS.some((m) => s.includes(m));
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

function toArray(v: unknown): string[] | null {
  if (typeof v === "string") return [v];
  if (Array.isArray(v) && v.every((x) => typeof x === "string"))
    return v as string[];
  return null;
}

export type BuildTimeseriesOptions = {
  /**
   * Also copy each dataset to public/data, write its CSV, and write
   * public/data/index.json. Default true. With false, each dataset still
   * points at its CSV URL, as after a successful full build. (A full build
   * whose CSV step fails for a dataset, other than on unknown taxonomy, leaves
   * that one pointing at its .json.) Tests and lint need only index.gen.ts, so
   * they pass false and skip writing ~285 MB on every run.
   */
  publicData?: boolean;
};

// Called by the CLI (build-timeseries-files.cli.ts) and, in process, by the
// vitest globalSetup (vitest-global-setup.ts). It throws rather than exiting;
// the CLI exits 1. This module has no top-level side effects.
export async function buildTimeseriesFiles({
  publicData = true,
}: BuildTimeseriesOptions = {}): Promise<void> {
  if (!(await isDir(DATA_DIR))) {
    throw new Error(`Not found: ${DATA_DIR}`);
  }

  const byPathway: TimeseriesIndex["byPathway"] = {};
  const byDataset: TimeseriesIndex["byDataset"] = {};

  const invalidTimeseries: string[] = [];
  const debugParseErrors: string[] = [];
  const debugNonTimeseries: string[] = [];

  for await (const file of walk(DATA_DIR)) {
    let parsed: Header | null = null;

    // Silently skip JSON we can't parse; optionally record debug info.
    try {
      const raw = await fs.readFile(file, "utf8");
      parsed = parseJsonWithComments(raw) as Header;
    } catch (e: any) {
      if (DEBUG)
        debugParseErrors.push(
          `${path.relative(ROOT, file)} :: ${e?.message ?? "parse error"}`,
        );
      continue;
    }

    if (!isTimeseriesHeader(parsed)) {
      if (DEBUG) debugNonTimeseries.push(path.relative(ROOT, file));
      continue; // not a timeseries → skip silently (or debug-log)
    }

    // ---- Normalize keys per your BAS file shape ----
    const datasetId = (parsed.datasetId ?? parsed.id) as string | undefined;

    // pathwayIDs: prefer singular key "pathwayID", else fallback to other common keys.
    let pids: string[] | null =
      toArray(parsed.pathwayID) ??
      (Array.isArray(parsed.pathwayIds)
        ? parsed.pathwayIds
        : toArray(parsed.pathwayId));

    if (!datasetId || !pids || pids.length === 0) {
      invalidTimeseries.push(path.relative(ROOT, file));
      continue; // skip malformed timeseries; strict mode may fail later
    }

    // Normalize label/path
    const label = (parsed.label ?? parsed.name) as string | undefined;
    const webPath = toWebPath(file);

    // ---------- Compute lightweight summary ----------
    // We avoid heavy work; single pass over data if it exists.
    const rawData: unknown = (parsed as any)?.data;
    let computed: Record<string, unknown> = {};
    if (Array.isArray(rawData) && rawData.length > 0) {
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
        if (typeof row?.sector === "string" && row.sector)
          sectors.add(row.sector);
        // Unique geographies (prefer 'geography', fallback 'region')
        const g =
          typeof row?.geography === "string"
            ? row.geography
            : typeof row?.region === "string"
              ? row.region
              : undefined;
        if (g) geos.add(g);
        // Unique metrics
        if (typeof row?.metric === "string" && row.metric)
          metrics.add(row.metric);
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
    }

    // Merge with any author-provided summary in the file (computed wins on conflicts)
    const userSummary =
      parsed.summary && typeof parsed.summary === "object"
        ? (parsed.summary as Record<string, unknown>)
        : {};
    const summary = { ...userSummary, ...computed };

    const item: IndexItem = { datasetId, label, summary, path: webPath };

    // byDataset (datasetId should be unique; last one wins deterministically by traversal)
    byDataset[datasetId] = {
      datasetId,
      pathwayIds: [...new Set(pids)].sort(),
      label,
      summary,
      path: webPath,
    };

    // byPathway
    for (const pid of pids) {
      if (!byPathway[pid]) byPathway[pid] = [];
      byPathway[pid].push(item);
    }
  }

  // Deterministic ordering
  for (const pid of Object.keys(byPathway)) {
    byPathway[pid].sort((a, b) => a.datasetId.localeCompare(b.datasetId));
  }

  const out: TimeseriesIndex = {
    byPathway,
    byDataset,
  };

  // -------------------------------
  // Copy dataset files to public/ and rewrite paths to /data/...
  // -------------------------------
  // Build reverse index so we can rewrite all occurrences in byPathway
  const itemsByDatasetId: Record<
    string,
    { arr: Array<{ path: string }>; idx: number }[]
  > = {};
  for (const [, arr] of Object.entries(out.byPathway)) {
    arr.forEach((item, idx) => {
      const key = item.datasetId;
      if (!itemsByDatasetId[key]) itemsByDatasetId[key] = [];
      itemsByDatasetId[key].push({ arr, idx });
    });
  }

  const PUBLIC_DATA_DIR = path.join(ROOT, "public", "data");
  if (publicData) await fs.mkdir(PUBLIC_DATA_DIR, { recursive: true });

  for (const [dsId, ds] of Object.entries(out.byDataset)) {
    logDebug(`Processing datasetId: ${dsId}`);
    // ds.path currently looks like "/data/…file.json" (derived from src earlier).
    // Convert to an absolute src path:
    const srcAbs = path.join(ROOT, "src", ds.path.replace(/^\//, "")); // -> "<root>/src/data/.../file.json"
    // Preserve subfolders under data/
    const relUnderData = ds.path.replace(/^\/?data\/?/, ""); // "foo/bar.json"
    const publicUrl = `/data/${relUnderData.replace(/\.json$/i, ".csv")}`;
    const pointAtCsv = () => {
      // Rewrite in byDataset
      ds.path = publicUrl;
      // Rewrite all appearances in byPathway
      const slots = itemsByDatasetId[dsId] ?? [];
      for (const slot of slots) {
        slot.arr[slot.idx].path = publicUrl;
      }
    };
    if (!publicData) {
      pointAtCsv();
      continue;
    }
    const destAbsJson = path.join(PUBLIC_DATA_DIR, relUnderData); // "<root>/public/data/foo/bar.json"
    await fs.mkdir(path.dirname(destAbsJson), { recursive: true });
    try {
      await fs.copyFile(srcAbs, destAbsJson);

      // --- CSV conversion ---
      const raw = await fs.readFile(srcAbs, "utf8");
      const parsed = parseJsonWithComments(raw);

      const getRowMetadata = (
        sectorRaw: string,
        metricRaw: string,
        technologyRaw: string,
      ): object => {
        // Normalize keys; treat null / "null" / empty as "no key"
        const sector = sectorRaw?.trim();
        const metric =
          metricRaw && metricRaw !== "null" ? metricRaw.trim() : "";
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
        const optionalParts = [licensePart, linksPart]
          .filter(Boolean)
          .join(", ");
        const optionalBlock = optionalParts ? ` (${optionalParts})` : "";
        // Final string
        const source = `${publisherLabel(pub.publisher)}, ${pub.year}, ${pub.title.full}${optionalBlock}`;

        // Look up definitions from centralized taxonomy.
        // These WILL throw if unknown, which is what we want in strict mode.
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

      // Build “export-ready” rows by mapping parsed.data
      const exportRows =
        Array.isArray(parsed.data) && parsed.data.length > 0
          ? parsed.data.map((rowRaw) => {
              logDebug(`    Processing row: ${JSON.stringify(rowRaw)}`);
              const row = rowRaw as Record<string, unknown>;
              const sector = String(row.sector ?? "");
              const metric =
                row.metric === null || row.metric === undefined
                  ? ""
                  : String(row.metric);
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
                definition_sector_segment:
                  segmentColumns.definition_sector_segment,
              };
              logDebug(`    Export row: ${JSON.stringify(out)}`);
              return out;
            })
          : [];

      logDebug(`  Preparing to export ${exportRows.length} rows to CSV.`);

      const csvData = exportRows.length > 0 ? jsonToCsv(exportRows) : "";
      const destAbsCsv = destAbsJson.replace(/\.json$/i, ".csv");
      await fs.writeFile(destAbsCsv, csvData, "utf8");
      logDebug(`  Generated CSV: ${publicUrl}`);
      pointAtCsv();
    } catch (err) {
      console.error("Error copying or processing file:", srcAbs, err);
      if (err instanceof UnknownTaxonomyError) {
        // Fatal error — unknown metric/technology, fail build
        throw err;
      }
      // If copy fails, leave original path (SWA won't find it, but we don't crash the build).
      if (DEBUG) logDebug("copyFile or CSV failed (skipping):", srcAbs);
    }
  }
  if (publicData) {
    logInfo(
      `Copied dataset files to ${path.relative(ROOT, PUBLIC_DATA_DIR)} and generated CSVs.`,
    );
  }
  // -------------------------------
  // Emit TS module for build-time import + JSON for inspection/fetch
  // -------------------------------
  const GEN_TS = path.join(ROOT, "src", "data", "index.gen.ts");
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
    logInfo(`${path.relative(ROOT, GEN_TS)} is up to date.`);
  } else {
    const tmp = `${GEN_TS}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tmp, tsExport, "utf8");
      await fs.rename(tmp, GEN_TS);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
    logInfo(`Wrote ${path.relative(ROOT, GEN_TS)}.`);
  }

  if (publicData) {
    const PUBLIC_INDEX = path.join(PUBLIC_DATA_DIR, "index.json");
    await fs.writeFile(
      PUBLIC_INDEX,
      JSON.stringify(out, null, 2) + "\n",
      "utf8",
    );
    logInfo(`Wrote ${path.relative(ROOT, PUBLIC_INDEX)}`);
  }

  if (DEBUG) {
    if (debugParseErrors.length) {
      logDebug(`Parse-skipped files (${debugParseErrors.length}):`);
      for (const m of debugParseErrors) logDebug("  -", m);
    }
    if (debugNonTimeseries.length) {
      logDebug(`Non-timeseries JSON skipped (${debugNonTimeseries.length}):`);
      for (const f of debugNonTimeseries) logDebug("  -", f);
    }
  }

  if (invalidTimeseries.length) {
    const sample = invalidTimeseries.slice(0, 5);
    logWarn(
      `Skipped ${invalidTimeseries.length} invalid timeseries (missing datasetId/id or pathwayID). Example(s): ${sample.join(
        ", ",
      )}`,
    );
    if (STRICT) {
      throw new Error("STRICT mode: failing due to invalid timeseries.");
    }
  }
}
