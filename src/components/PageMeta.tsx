import React from "react";
import { useLocation } from "react-router";
import {
  SHARE_IMAGE,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  canonicalUrl,
  pageTitle,
} from "../utils/seoMeta";

interface PageMetaProps {
  /** The page's own name; the site name is added. Omit on the home page. */
  title?: string;
  /** One or two sentences for search results and link previews. */
  description?: string;
  /**
   * Whether to name this address as the page's canonical one. Off for
   * not-found views, which are noindex and have no address worth keeping.
   */
  canonical?: boolean;
}

/**
 * The page's title, search description, canonical address and link-preview
 * tags (#1206). Render one per page; React hoists the tags into <head> and
 * removes them when the page unmounts. main.tsx drops index.html's defaults
 * first, so there is only ever one of each.
 *
 * The canonical address always uses the production origin, so copies of the
 * site on other hosts point search engines to pathways.rmi.org. It leaves out
 * the query string: `?tab=` and filters show the same page.
 */
const PageMeta: React.FC<PageMetaProps> = ({
  title,
  description = SITE_DESCRIPTION,
  canonical = true,
}) => {
  const { pathname } = useLocation();
  const fullTitle = pageTitle(title);
  const url = canonicalUrl(pathname);

  return (
    <>
      <title>{fullTitle}</title>
      <meta
        name="description"
        content={description}
      />
      {canonical && (
        <link
          rel="canonical"
          href={url}
        />
      )}
      <meta
        property="og:type"
        content="website"
      />
      <meta
        property="og:site_name"
        content={SITE_NAME}
      />
      <meta
        property="og:title"
        content={fullTitle}
      />
      <meta
        property="og:description"
        content={description}
      />
      <meta
        property="og:url"
        content={url}
      />
      <meta
        property="og:image"
        content={SITE_ORIGIN + SHARE_IMAGE.path}
      />
      <meta
        property="og:image:width"
        content={String(SHARE_IMAGE.width)}
      />
      <meta
        property="og:image:height"
        content={String(SHARE_IMAGE.height)}
      />
      <meta
        property="og:image:alt"
        content={SHARE_IMAGE.alt}
      />
      <meta
        name="twitter:card"
        content="summary_large_image"
      />
    </>
  );
};

export default PageMeta;
