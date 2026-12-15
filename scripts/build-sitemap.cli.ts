// `npm run build:sitemap`: write public/sitemap.xml, which Vite copies into
// the build. Runs in `prebuild`.
//
// The pathways are the ones the built app shows: the same schema check and the
// same rule for schema-invalid files (decideIncludeInvalid) as
// src/data/pathwayMetadata.ts. Each pathway's lastmod is the last commit date
// of its metadata or timeseries file. Without full git history (a shallow
// clone) there is no true date, so lastmod is left out rather than guessed.
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { assembleData, decideIncludeInvalid } from "../src/utils/loadData.ts";
import pathwayMetadataV2 from "../src/schema/pathwayMetadata.v2.json" with { type: "json" };
import { commonSchemas } from "../src/schema/common/index.ts";
import type { PathwayMetadataV2 } from "../src/types/pathwayMetadata.v2.d.ts";
import {
  STATIC_PATHS,
  buildSitemapXml,
  pathwayPath,
  type SitemapUrl,
} from "./sitemap.ts";

const PREFIX = "[sitemap]";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "src", "data");
const OUT_FILE = path.join(ROOT, "public", "sitemap.xml");

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

/** True when commit dates can be trusted: a git checkout with full history. */
function hasFullHistory(): boolean {
  try {
    return git(["rev-parse", "--is-shallow-repository"]) === "false";
  } catch {
    return false;
  }
}

/** Last commit date (YYYY-MM-DD) touching any of `files`, if committed. */
function lastCommitDate(files: string[]): string | undefined {
  return git(["log", "-1", "--format=%cs", "--", ...files]) || undefined;
}

try {
  const names = (await fs.readdir(DATA_DIR, { recursive: true }))
    .filter((n) => n.endsWith(".json") && !n.endsWith("_timeseries.json"))
    .sort();
  const entries = await Promise.all(
    names.map(async (name) => ({
      name,
      data: JSON.parse(
        await fs.readFile(path.join(DATA_DIR, name), "utf8"),
      ) as unknown,
    })),
  );

  const pathways = assembleData<PathwayMetadataV2>(
    entries,
    pathwayMetadataV2,
    commonSchemas,
    { includeInvalid: decideIncludeInvalid() },
  );

  // Every file that belongs to a pathway, for its lastmod.
  const filesById = new Map<string, string[]>();
  for (const { name, data } of entries) {
    const id = (data as { id?: unknown }).id;
    if (typeof id !== "string") continue;
    const metadataFile = path.join(DATA_DIR, name);
    const timeseriesFile = path.join(
      path.dirname(metadataFile),
      `${id}_timeseries.json`,
    );
    const files = [metadataFile];
    try {
      await fs.access(timeseriesFile);
      files.push(timeseriesFile);
    } catch {
      // No benchmark data for this pathway.
    }
    filesById.set(id, files);
  }

  const dated = hasFullHistory();
  if (!dated) {
    console.warn(
      `${PREFIX} No full git history (shallow clone or no git), so pathways get no lastmod.`,
    );
  }

  const urls: SitemapUrl[] = [
    ...STATIC_PATHS.map((p) => ({ path: p })),
    ...pathways
      .map((p) => p.id)
      .sort()
      .map((id) => ({
        path: pathwayPath(id),
        lastmod: dated ? lastCommitDate(filesById.get(id) ?? []) : undefined,
      })),
  ];

  await fs.writeFile(OUT_FILE, buildSitemapXml(urls));
  console.log(
    `${PREFIX} Wrote ${path.relative(ROOT, OUT_FILE)}: ${urls.length} URLs (${pathways.length} pathways).`,
  );
} catch (e) {
  console.error(`${PREFIX} Fatal:`, e instanceof Error ? e.message : String(e));
  process.exit(1);
}
