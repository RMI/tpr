import type {
  GeographyCode,
  PathwayMetadataType,
  PathwayScopeSelection,
  SearchFilters,
} from "../types";
import { ABSENT_FILTER_TOKEN } from "./absent";
import {
  canonicalGeographyKey,
  flattenGeography,
  sortGeographiesForDetails,
} from "./geographyUtils";
import {
  GLOBAL_SCOPE,
  entryISOSet,
  geographyScopeOverlaps,
} from "./keyFeatureScope";
import { FILTER_REGIONS, selectedGeographyToISO } from "./filterRegions";
import { ALL_AVAILABLE, type ScopeAvailability } from "./scopeAvailability";

/**
 * Collapse a search facet selection to a single token, or null.
 *
 * The detail page's scope is single-select while search facets are multi-select,
 * so an inherited value may be an array. More than one selection collapses to
 * `null` rather than to its first element: facet order is vocabulary order, not
 * the reader's intent, so picking one would silently discard the rest of their
 * own selection and present the survivor as if they had chosen it alone. One
 * click on the ribbon recovers whichever they meant.
 *
 * The "None" bucket is stripped first — it is a predicate about which *pathways*
 * to list, not a scope to read data at, which is the same reasoning behind
 * `dropAbsent` in keyFeatureScope.
 */
export function collapseSelection(
  value: string | string[] | null | undefined,
): string | null {
  if (value == null) return null;
  const tokens = (Array.isArray(value) ? value : [value]).filter(
    (token) => token !== ABSENT_FILTER_TOKEN,
  );
  return tokens.length === 1 ? tokens[0] : null;
}

/**
 * The sector to pre-select, or null.
 *
 * Search and the ribbon share one vocabulary here — the search options are built
 * from these very display names — so this is exact equality. A sector the
 * pathway does not declare yields null; never guess a sibling sector.
 *
 * `across sectors` is deliberately not a candidate: it is a keyFeature scope
 * token, not a declared sector, and `sector === null` already occupies the
 * across-sectors position.
 *
 * A declared sector with nothing to show also yields null: the ribbon could not
 * select it either (#1017).
 */
export function seedSectorFromFilters(
  value: string | string[] | null | undefined,
  pathway: PathwayMetadataType,
  availability: ScopeAvailability = ALL_AVAILABLE,
): string | null {
  const token = collapseSelection(value);
  if (token === null) return null;
  const declared = (pathway.sectors ?? []).map((s) => s.name as string);
  return declared.includes(token) && availability.hasSector(token)
    ? token
    : null;
}

/**
 * Minimum Jaccard similarity for a candidate that neither shares the request's
 * name nor contains a single-country request. Inclusive.
 */
export const MIN_GEOGRAPHY_SIMILARITY = 0.5;

/**
 * How closely a candidate's countries match what the reader asked for.
 * Exported so tests can check seeds against the same measure the seeder uses.
 */
export function geographyOverlap(
  candidate: string,
  query: Set<GeographyCode>,
  pathway: PathwayMetadataType,
): { jaccard: number; coverage: number; excess: number; contains: boolean } {
  const set = entryISOSet(candidate, pathway);
  if (set === null || query.size === 0) {
    return { jaccard: 0, coverage: 0, excess: 0, contains: false };
  }

  let shared = 0;
  for (const code of query) if (set.has(code)) shared += 1;
  return {
    jaccard: shared / (query.size + set.size - shared),
    coverage: shared / query.size,
    excess: set.size - shared,
    contains: shared === query.size,
  };
}

/**
 * The geography to pre-select, or null.
 *
 * The two vocabularies differ by design (#783): the inherited token comes from
 * the publication-independent filter vocabulary, while the candidates are the
 * pathway's own tokens. So the incoming token is resolved with
 * `selectedGeographyToISO` — correct here, because it really is a search value —
 * and candidates are gated with `geographyScopeOverlaps`, reused verbatim so the
 * seed can never disagree with the search matcher about the same pathway.
 *
 * Survivors are ranked by **Jaccard similarity** (shared countries over all
 * countries in either), so countries a candidate drags in count as much as
 * countries it misses (#1116). Ranking by coverage alone let any bigger region
 * win: the filter vocabulary's "Southeast Asia" carries 11 codes including TL,
 * so IEA 2024's 40-country Asia Pacific (covers 11/11, Jaccard 0.28) beat its
 * own 10-country Southeast Asia (Jaccard 0.91). Containment alone is no better —
 * ACE publishes the region without TL — but Jaccard scores ACE 10/11 and picks it.
 *
 * A candidate is only accepted if one of these holds:
 *  - the request is **one country and the candidate contains it**, so a
 *    search for Thailand still lands on a Southeast Asia region (Jaccard 1/10)
 *    rather than on Global — the smallest such region ranks first. Region
 *    requests get no such exemption: there the containing candidates are
 *    bigger regions (IEA 2024's Asia Pacific for South Asia, 0.20; NGFS's
 *    Former Soviet Union for Central Asia, 0.42), the very thing #1116 is about;
 *  - its Jaccard is at least {@link MIN_GEOGRAPHY_SIMILARITY}, so a residual
 *    region (JRC's "Rest South East Asia", 0.43) or one member country (UTS's
 *    Indonesia, 0.09) is not presented as the reader's selection;
 *  - its **name matches** the request after `canonicalGeographyKey`, so a
 *    publisher's own "Southeast Asia" is accepted even when its membership is
 *    looser (NGFS GCAM adds the Pacific: 0.26). The name only gets a candidate
 *    past the cutoff; it is still ranked by Jaccard, so a closer region wins.
 *
 * No accepted candidate yields null, never the pathway's Global token:
 * `resolveGeography` already treats a null request as "use the broadest", so
 * seeding Global adds nothing, and a highlighted Global badge would falsely
 * claim we had narrowed to the reader's selection.
 *
 * Only tokens with something to show are candidates (#1017), so a search for
 * Thailand lands on a region with data rather than on an outlined TH.
 */
export function seedGeographyFromFilters(
  value: string | string[] | null | undefined,
  pathway: PathwayMetadataType,
  availability: ScopeAvailability = ALL_AVAILABLE,
): string | null {
  const token = collapseSelection(value);
  if (token === null) return null;

  const candidates = sortGeographiesForDetails(
    flattenGeography(pathway.geography),
  ).filter(availability.hasGeography);
  const query = selectedGeographyToISO(token);
  if (query.kind === "absent") return null;

  // Only a Global entry answers Global, mirroring geographyScopeOverlaps.
  if (query.kind === "global") {
    return candidates.includes(GLOBAL_SCOPE) ? GLOBAL_SCOPE : null;
  }

  const matches = candidates.filter((candidate) =>
    geographyScopeOverlaps(candidate, token, pathway),
  );
  const tokenKey = canonicalGeographyKey(token);
  // Decided by what the reader searched for, not by how many codes it
  // resolves to: a filter region gets no containment exemption however small,
  // and a country keeps it however many codes it may one day carry.
  const countryRequest = !Object.hasOwn(FILTER_REGIONS, token);

  // Global passes the gate unconditionally, so it is excluded from ranking
  // rather than from matching — a narrower token that also matches is always
  // the better answer to a specific request.
  const ranked = matches
    .filter((candidate) => candidate !== GLOBAL_SCOPE)
    .map((candidate, index) => ({
      candidate,
      index,
      ...geographyOverlap(candidate, query.iso, pathway),
    }))
    .filter(
      (entry) =>
        entry.coverage > 0 &&
        ((countryRequest && entry.contains) ||
          entry.jaccard >= MIN_GEOGRAPHY_SIMILARITY ||
          canonicalGeographyKey(entry.candidate) === tokenKey),
    )
    .sort(
      (a, b) =>
        b.jaccard - a.jaccard ||
        b.coverage - a.coverage ||
        a.excess - b.excess ||
        a.index - b.index,
    );

  return ranked[0]?.candidate ?? null;
}

/**
 * Pre-select the detail page's scope from the search selection the reader
 * arrived with (#872). Each axis degrades to null independently, meaning "the
 * search said nothing about this axis" — `resolveInitialScope` then supplies the
 * default for it.
 */
export function seedScopeFromFilters(
  filters: Pick<SearchFilters, "sector" | "geography">,
  pathway: PathwayMetadataType,
  availability: ScopeAvailability = ALL_AVAILABLE,
): PathwayScopeSelection {
  return {
    sector: seedSectorFromFilters(filters.sector, pathway, availability),
    geography: seedGeographyFromFilters(
      filters.geography,
      pathway,
      availability,
    ),
  };
}

/** The sector the tool is built around; every pathway migrated so far has it. */
export const DEFAULT_SECTOR = "Power";

/**
 * What the detail page opens on when the search said nothing.
 *
 * Geography takes the pathway's widest declared token —
 * `sortGeographiesForDetails` already ranks global > region > country, so its
 * first entry is the broadest: `Global` for the IEA pathways, `South East Asia`
 * for ACE.
 *
 * Sector takes Power where the pathway declares it, since that is the sector
 * the tool is built around and the only one with timeseries. Otherwise the
 * first declared sector, so the axis still carries a value — the ribbon has no
 * clear affordance, and an axis with nothing selected would be unreachable
 * again once the reader had picked something.
 *
 * Both axes only consider tokens with something to show (#1017), since the
 * ribbon cannot select the others. With none, the axis is null: nothing on it
 * is selectable anyway, and null leaves the page unfiltered.
 */
export function defaultScopeFor(
  pathway: PathwayMetadataType,
  availability: ScopeAvailability = ALL_AVAILABLE,
): PathwayScopeSelection {
  const sectors = (pathway.sectors ?? [])
    .map((s) => s.name as string)
    .filter(availability.hasSector);
  const geographies = sortGeographiesForDetails(
    flattenGeography(pathway.geography),
  ).filter(availability.hasGeography);

  return {
    sector: sectors.includes(DEFAULT_SECTOR)
      ? DEFAULT_SECTOR
      : (sectors[0] ?? null),
    geography: geographies[0] ?? null,
  };
}

/**
 * The scope the detail page opens with: whatever the search selected, and the
 * default for each axis the search left unset.
 *
 * Per-axis rather than all-or-nothing, so arriving from a search for Thailand
 * alone gives Thailand plus the default sector rather than dropping the sector
 * default entirely.
 */
export function resolveInitialScope(
  filters: Pick<SearchFilters, "sector" | "geography">,
  pathway: PathwayMetadataType,
  availability: ScopeAvailability = ALL_AVAILABLE,
): PathwayScopeSelection {
  const seeded = seedScopeFromFilters(filters, pathway, availability);
  const fallback = defaultScopeFor(pathway, availability);

  return {
    sector: seeded.sector ?? fallback.sector,
    geography: seeded.geography ?? fallback.geography,
  };
}
