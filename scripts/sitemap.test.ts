import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  STATIC_PATHS,
  UNLISTED_PATHS,
  buildSitemapXml,
  pathwayFiles,
  pathwayPath,
} from "./sitemap.ts";

describe("buildSitemapXml", () => {
  it("lists each URL on the production origin, with lastmod only when known", () => {
    const xml = buildSitemapXml([
      { path: "/" },
      { path: pathwayPath("IEA-NZE-2025"), lastmod: "2026-12-10" },
    ]);

    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "  <url>",
        "    <loc>https://pathways.rmi.org/</loc>",
        "  </url>",
        "  <url>",
        "    <loc>https://pathways.rmi.org/pathway/IEA-NZE-2025</loc>",
        "    <lastmod>2026-12-10</lastmod>",
        "  </url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
  });

  it("escapes characters XML reserves", () => {
    const xml = buildSitemapXml([{ path: "/a?b=1&c=<2>" }], "https://x.test");
    expect(xml).toContain("<loc>https://x.test/a?b=1&amp;c=&lt;2&gt;</loc>");
  });

  it("encodes characters a pathway id can't carry in a URL as-is", () => {
    expect(pathwayPath("A B/C")).toBe("/pathway/A%20B%2FC");
  });
});

describe("pathwayFiles", () => {
  it("matches timeseries files to pathways by their pathwayId, not their name", () => {
    const files = pathwayFiles([
      { name: "ace/ACE-ATS-2024.json", data: { id: "ACE-ATS-2024" } },
      // Named without the publisher prefix, as in the real repository.
      {
        name: "ace/ATS-2024_timeseries.json",
        data: { pathwayId: ["ACE-ATS-2024"] },
      },
      { name: "x/A.json", data: { id: "A" } },
      { name: "x/B.json", data: { id: "B" } },
      // One timeseries file can serve several pathways.
      { name: "x/shared_timeseries.json", data: { pathwayId: ["A", "B"] } },
      { name: "x/notes.json", data: { title: "no id" } },
    ]);

    expect(Object.fromEntries(files)).toEqual({
      "ACE-ATS-2024": ["ace/ACE-ATS-2024.json", "ace/ATS-2024_timeseries.json"],
      "A": ["x/A.json", "x/shared_timeseries.json"],
      "B": ["x/B.json", "x/shared_timeseries.json"],
    });
  });
});

describe("sitemap page list", () => {
  // A route added to the app without a decision here would silently stay out
  // of the sitemap, so every route must be listed or deliberately left out.
  it("covers every route in App.tsx", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    const routes = [...app.matchAll(/path="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((p) => p !== "*");

    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) {
      expect(
        [...STATIC_PATHS, ...UNLISTED_PATHS],
        `route ${route} is neither listed nor unlisted in scripts/sitemap.ts`,
      ).toContain(route);
    }
  });

  it("doesn't both list and leave out a page", () => {
    expect(STATIC_PATHS.filter((p) => UNLISTED_PATHS.includes(p))).toEqual([]);
  });
});
