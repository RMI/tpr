import type { PathwayMetadataType } from "../types";
import { editionYear } from "./pathwayEditions";

/*
 * Page titles, descriptions and addresses for search engines and link
 * previews (#1206). PageMeta renders them; these helpers decide the text.
 */

export const SITE_NAME = "Transition Pathways Repository";

/** The one address search results should show. Matches scripts/sitemap.ts. */
export const SITE_ORIGIN = "https://pathways.rmi.org";

/** Default description, also in index.html for tools that don't run JavaScript. */
export const SITE_DESCRIPTION =
  "Find and compare transition pathways to support corporate transition assessments.";

/** The default link-preview image, in public/. */
export const SHARE_IMAGE = {
  path: "/og-image.png",
  width: 1200,
  height: 630,
  alt: "Transition Pathways Repository, created by RMI",
} as const;

/**
 * The full page title: the page's own name first, since search results cut
 * titles off after about 60 characters, then the site name.
 */
export function pageTitle(name?: string): string {
  return name ? `${name} | ${SITE_NAME}` : SITE_NAME;
}

function publisherName(pathway: PathwayMetadataType): string {
  const { publisher } = pathway.publication;
  return publisher.short ?? publisher.full;
}

/**
 * A pathway's page name: `{name} ({publisher}, {year})`. The year tells apart
 * editions that are live side by side, e.g. IEA's 2024 and 2025 NZE.
 */
export function pathwayPageName(pathway: PathwayMetadataType): string {
  return `${pathway.name.full} (${publisherName(pathway)}, ${editionYear(pathway)})`;
}

/** What every pathway page offers, after its summary. */
const PATHWAY_PAGE_OFFER = "Assumptions, scope and data for this scenario.";

/**
 * A pathway's search description: its one-line summary, then what the page
 * offers. Says "scenario" as well as "pathway": it's the word people search
 * for (audit M9). Publisher and year are left to the title, so the length is
 * bounded by the schema alone: a summary is at most 100 characters, which
 * keeps the description within the ~160 that search results show.
 */
export function pathwayPageDescription(pathway: PathwayMetadataType): string {
  const summary = pathway.description.trim().replace(/\.?$/, ".");
  return `${summary} ${PATHWAY_PAGE_OFFER}`;
}

/** The canonical address of a page: the production origin and its path. */
export function canonicalUrl(pathname: string): string {
  return SITE_ORIGIN + pathname;
}
