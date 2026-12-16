// Which public pathway addresses a change would break, kept free of file and
// git access so it can be tested on its own. check-pathway-ids.cli.ts reads
// the production branch, the working tree and staticwebapp.config.json.
import { assembleData } from "../src/utils/loadData.ts";
import pathwayMetadataV2 from "../src/schema/pathwayMetadata.v2.json" with { type: "json" };
import { commonSchemas } from "../src/schema/common/index.ts";
import type { PathwayMetadataV2 } from "../src/types/pathwayMetadata.v2.d.ts";

/** Pathway ids in parsed data files. Timeseries files are skipped by name. */
export function pathwayIds(
  files: ReadonlyArray<{ name: string; data: unknown }>,
): Set<string> {
  const ids = new Set<string>();
  for (const { name, data } of files) {
    if (!name.endsWith(".json") || name.endsWith("_timeseries.json")) continue;
    const id = (data as { id?: unknown } | null)?.id;
    if (typeof id === "string") ids.add(id);
  }
  return ids;
}

/**
 * Ids of the pathways a production build would show: metadata files valid
 * against today's schema. Production leaves invalid pathways out, so an
 * invalid file doesn't keep a live address working.
 */
export function shownPathwayIds(
  files: ReadonlyArray<{ name: string; data: unknown }>,
): Set<string> {
  const metadata = files.filter(
    (f) => f.data !== null && !f.name.endsWith("_timeseries.json"),
  );
  return new Set(
    assembleData<PathwayMetadataV2>(
      metadata,
      pathwayMetadataV2,
      commonSchemas,
      {
        includeInvalid: false,
      },
    ).map((p) => p.id),
  );
}

const PATHWAY_ROUTE = /^\/pathway\/([^/*]+)$/;

/**
 * Pathway ids whose address staticwebapp.config.json redirects elsewhere,
 * e.g. `{ "route": "/pathway/OLD-ID", "redirect": "/pathway/NEW-ID",
 * "statusCode": 301 }`.
 */
export function redirectedPathwayIds(config: unknown): Set<string> {
  const routes = (config as { routes?: unknown } | null)?.routes;
  const ids = new Set<string>();
  if (!Array.isArray(routes)) return ids;
  for (const r of routes as Array<{ route?: unknown; redirect?: unknown }>) {
    if (typeof r?.route !== "string" || typeof r.redirect !== "string")
      continue;
    const m = PATHWAY_ROUTE.exec(r.route);
    if (m) ids.add(decodeURIComponent(m[1]));
  }
  return ids;
}

/** Published ids that are neither still present nor redirected, sorted. */
export function findRemovedIds(
  published: Iterable<string>,
  current: ReadonlySet<string>,
  redirected: ReadonlySet<string>,
): string[] {
  return [...published]
    .filter((id) => !current.has(id) && !redirected.has(id))
    .sort();
}
