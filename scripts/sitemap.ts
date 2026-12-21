// The sitemap's contents, kept free of file and git access so it can be tested
// on its own. build-sitemap.cli.ts gathers the pathways and dates and writes
// the file.

export const SITE_ORIGIN = "https://pathways.rmi.org";

/**
 * Pages listed besides the pathways. Every route in src/App.tsx must be here
 * or in UNLISTED_PATHS; sitemap.test.ts checks that.
 */
export const STATIC_PATHS: readonly string[] = [
  "/",
  "/pathway",
  "/case-studies",
  "/contact",
  "/legal",
  "/resources/methodology",
  "/resources/how-to-choose-a-pathway",
  "/resources/faq",
  "/resources/use-cases",
  "/resources/updates",
];

/**
 * Routes left out on purpose: /compare shows whatever its `?ids=` names, so it
 * has no content of its own, and /get-updates is a signup form. The pathway
 * route is listed once per pathway instead.
 */
export const UNLISTED_PATHS: readonly string[] = [
  "/compare",
  "/get-updates",
  "/pathway/:id",
];

export type SitemapUrl = {
  /** Site-relative path, starting with "/". */
  path: string;
  /** Date the page's content last changed, as YYYY-MM-DD. */
  lastmod?: string;
};

/**
 * For each pathway id, the files that hold its content: its metadata file and
 * every timeseries file whose `pathwayId` lists it. Timeseries files are
 * matched by content, not name: ATS-2024_timeseries.json serves ACE-ATS-2024.
 */
export function pathwayFiles(
  files: ReadonlyArray<{ name: string; data: unknown }>,
): Map<string, string[]> {
  const byId = new Map<string, string[]>();
  const add = (id: string, name: string) =>
    byId.set(id, [...(byId.get(id) ?? []), name]);
  for (const { name, data } of files) {
    if (name.endsWith("_timeseries.json")) {
      const ids = (data as { pathwayId?: unknown } | null)?.pathwayId;
      if (Array.isArray(ids))
        for (const id of ids) if (typeof id === "string") add(id, name);
    } else {
      const id = (data as { id?: unknown } | null)?.id;
      if (typeof id === "string") add(id, name);
    }
  }
  return byId;
}

export const pathwayPath = (id: string): string =>
  `/pathway/${encodeURIComponent(id)}`;

const escapeXml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

export function buildSitemapXml(
  urls: readonly SitemapUrl[],
  origin: string = SITE_ORIGIN,
): string {
  const entries = urls.map(({ path, lastmod }) => {
    const loc = `    <loc>${escapeXml(origin + path)}</loc>`;
    const mod = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : "";
    return `  <url>\n${loc}${mod}\n  </url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}
