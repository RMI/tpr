import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SITE_ORIGIN, STATIC_PATHS } from "./sitemap.ts";

/**
 * public/llms.txt tells AI tools what the site offers and links to its main
 * pages (#1204). A page that moves would leave a dead link there, so every
 * link on the site's own origin must still resolve (#1230). Page descriptions
 * repeat each page's subtitle; keeping those in step is a manual step, noted
 * in docs/content/update-site-text.md.
 */

/** Files the build writes, outside public/: sitemap.xml and the data index. */
const GENERATED_FILES: readonly string[] = ["/sitemap.xml", "/data/index.json"];

/**
 * A pathway page, `/pathway/<id>`. Only the address's shape is checked here,
 * not that the id exists: that would make this test read pathway data, and a
 * content edit must never fail on llms.txt. A live pathway's address is
 * guarded instead by `npm run check:pathway-ids`, which fails if one goes
 * missing without a redirect, so a live example in llms.txt keeps working.
 */
const PATHWAY_PAGE = /^\/pathway\/[^/]+$/;

function sitePaths(text: string): string[] {
  const links = [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(
    (m) => m[1],
  );
  return links
    .filter((url) => url.startsWith(SITE_ORIGIN + "/") || url === SITE_ORIGIN)
    .map((url) => new URL(url).pathname);
}

describe("public/llms.txt", () => {
  const text = readFileSync("public/llms.txt", "utf8");
  const paths = sitePaths(text);

  it("links to the site's pages", () => {
    // Guards the parsing below: an empty list would pass every other check.
    expect(paths.length).toBeGreaterThan(5);
  });

  it.each(paths)("links to a page or file that exists: %s", (path) => {
    const resolves =
      STATIC_PATHS.includes(path) ||
      GENERATED_FILES.includes(path) ||
      PATHWAY_PAGE.test(path);
    expect(resolves).toBe(true);
  });
});
