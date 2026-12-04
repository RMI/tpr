/**
 * Cross-file checks for v2 timeseries files (#915).
 *
 * `pathwayTimeseries.v2.json` validates each row's *shape*: a non-blank
 * geography string and a list of known segment names. Three rules need more
 * than draft-07 can see, so they live here, run from
 * `scripts/schema-check-files.ts` and from `scripts/import-benchmark-data.ts`:
 *
 * - **Geography is the publication's own label.** A row's `geography` must be
 *   one the pathway's metadata declares — `Global`, a region label, or a
 *   country — for every pathway the file serves. That is what lets the UI match
 *   a scope selection to a series by plain equality, instead of the spelling
 *   folds #945 needed when files said "South East Asia" and metadata said
 *   "Southeast Asia" or "ASEAN".
 * - **Segments belong to the row's sector.** `sectorSegment` uses the same
 *   vocabulary as dataAvailability, but without its sentinels: a timeseries row
 *   is actual data, so it always covers a known part of the value chain.
 * - **The row's sector, metric and technology are ones the build can publish
 *   (#1118).** `scripts/build-timeseries-files.ts` looks every row up in the
 *   taxonomy to write the CSV download, and stops the build on a key it does
 *   not know. So the sector must be one every pathway the file serves declares,
 *   and the metric and technology must be defined for that sector. This uses
 *   the build's own `get*Definition` lookups, so the two cannot drift: Steel
 *   defines no metrics yet, so a Steel row fails here rather than in the build.
 *
 * The metadata lives in other files, which is the other reason this cannot be a
 * schema rule. Errors use the AJV-like `<instancePath> <message>` form. A
 * problem repeated on many rows is reported once with its first path and a row
 * count, since one wrong label in a 1,500-row file is one mistake, not 1,500.
 */
import type { PathwayMetadataV2 } from "../types/pathwayMetadata.v2";
import type { PathwayTimeseriesV2 } from "../types/pathwayTimeseries.v2";
import {
  declaredGeographies,
  NOT_COVERED,
  UNSPECIFIED,
} from "./validateScopes.ts";
import {
  getMetricDefinition,
  getSectorDefinition,
  getTechnologyDefinition,
  SECTORS_BY_KEY,
  segmentBelongsToSector,
  UnknownTaxonomyError,
  UNSEGMENTED,
} from "./timeseriesTaxonomy.ts";

/** `$id` of the schema these checks apply to. */
export const PATHWAY_TIMESERIES_V2_ID =
  "http://pathways.rmi.org/schema/pathwayTimeseries.v2.json";

/**
 * What a pathway's v2 metadata declares about its coverage, keyed by pathway
 * id. Callers may build it from metadata that failed its own schema, so both
 * fields are read defensively.
 */
export type MetadataScopeById = ReadonlyMap<
  string,
  {
    geography: PathwayMetadataV2["geography"] | null | undefined;
    sectors: PathwayMetadataV2["sectors"] | null | undefined;
  }
>;

/** The sector names a pathway declares, tolerating a malformed `sectors`. */
function declaredSectorNames(
  sectors: PathwayMetadataV2["sectors"] | null | undefined,
): Set<string> {
  if (!Array.isArray(sectors)) return new Set();
  return new Set(
    sectors.flatMap((s) =>
      s && typeof s === "object" && typeof s.name === "string" ? [s.name] : [],
    ),
  );
}

/** Whether a taxonomy lookup the build makes would succeed. */
function knownToTaxonomy(lookup: () => unknown): boolean {
  try {
    lookup();
    return true;
  } catch (e) {
    if (e instanceof UnknownTaxonomyError) return false;
    throw e;
  }
}

const SEGMENT_SENTINELS: ReadonlySet<string> = new Set([
  UNSPECIFIED,
  NOT_COVERED,
  UNSEGMENTED,
]);

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The countries a pathway declares, keyed by lower-cased English name, so a
 * rejected label like "Japan" or "China" can say which code to write instead
 * (#1071: a country is always its code, even when it includes territories).
 * Codes inside countries and regions count, as they do for
 * `declaredGeographies`.
 *
 * Uses Intl's short names ("United States", "China") rather than
 * geographyUtils' i18n-iso-countries names: that module imports its locale JSON
 * without an import attribute, so the ts-node scripts that run this file cannot
 * load it. An exact name match is a hint, not a rule, so a label written another
 * way ("United States of America") just gets the plain error.
 */
function declaredCountriesByName(
  geo: PathwayMetadataV2["geography"] | null | undefined,
): Map<string, string> {
  const codes = [
    ...Object.keys(geo?.country ?? {}),
    ...Object.values(geo?.country ?? {}).flat(),
    ...Object.values(geo?.regions ?? {}).flat(),
  ];
  const byName = new Map<string, string>();
  for (const code of codes) {
    // The metadata may have failed its own schema (schema-check-files.ts
    // passes it in anyway), and Intl throws on anything that is not a code.
    if (typeof code !== "string" || !/^[A-Z]{2}$/.test(code)) continue;
    const name = REGION_NAMES.of(code);
    if (name && name !== code) byName.set(name.toLowerCase(), code);
  }
  return byName;
}

export function validateTimeseries(
  doc: PathwayTimeseriesV2,
  metadataScopeById: MetadataScopeById,
): string[] {
  const errors: string[] = [];

  doc.pathwayId.forEach((id, i) => {
    if (!metadataScopeById.has(id))
      errors.push(`/pathwayId/${i} "${id}" is not the id of any pathway`);
  });
  const declaredBy = doc.pathwayId.flatMap((id) => {
    const scope = metadataScopeById.get(id);
    if (!scope) return [];
    return [
      {
        id,
        declared: declaredGeographies(scope.geography),
        countryByName: declaredCountriesByName(scope.geography),
        sectors: declaredSectorNames(scope.sectors),
      },
    ];
  });

  // message -> first path and how many rows repeat it
  const repeated = new Map<string, { path: string; count: number }>();
  const report = (path: string, message: string) => {
    const seen = repeated.get(message);
    if (seen) seen.count++;
    else repeated.set(message, { path, count: 1 });
  };

  doc.data.forEach((row, i) => {
    for (const { id, declared, countryByName } of declaredBy) {
      if (declared.has(row.geography)) continue;
      const code = countryByName.get(row.geography.trim().toLowerCase());
      report(
        `/data/${i}/geography`,
        `"${row.geography}" is not a geography pathway ${id} declares` +
          (code ? ` -- use "${code}"` : ""),
      );
    }

    const sectorName = SECTORS_BY_KEY[row.sector]?.displayName;
    checkTaxonomy(row, i, sectorName);
    row.sectorSegment.forEach((segment, j) => {
      const path = `/data/${i}/sectorSegment/${j}`;
      if (SEGMENT_SENTINELS.has(segment))
        report(
          path,
          `"${segment}" is not allowed: a timeseries row is data, so it names the segment it covers`,
        );
      else if (sectorName === undefined)
        report(
          path,
          `sector "${row.sector}" has no segments defined, so it cannot carry "${segment}"`,
        );
      else if (segmentBelongsToSector(segment, sectorName) !== "yes")
        report(path, `"${segment}" is not a segment of ${sectorName}`);
    });
  });

  // #1118: what build-timeseries-files.ts needs to publish the row.
  function checkTaxonomy(
    row: PathwayTimeseriesV2["data"][number],
    i: number,
    sectorName: string | undefined,
  ) {
    // sectorName comes from SECTORS_BY_KEY, the table getSectorDefinition
    // reads; asking the lookup itself keeps this tied to what the build does.
    if (
      sectorName === undefined ||
      !knownToTaxonomy(() => getSectorDefinition(row.sector))
    ) {
      report(
        `/data/${i}/sector`,
        `sector "${row.sector}" has no timeseries taxonomy, so its rows cannot be published`,
      );
      return;
    }
    for (const { id, sectors } of declaredBy)
      if (!sectors.has(sectorName))
        report(
          `/data/${i}/sector`,
          `sector "${row.sector}" (${sectorName}) is not a sector pathway ${id} declares`,
        );
    if (!knownToTaxonomy(() => getMetricDefinition(row.sector, row.metric)))
      report(
        `/data/${i}/metric`,
        `"${row.metric}" is not a metric the taxonomy defines for ${sectorName}`,
      );
    if (
      row.technology !== null &&
      !knownToTaxonomy(() =>
        getTechnologyDefinition(row.sector, row.technology as string),
      )
    )
      report(
        `/data/${i}/technology`,
        `"${row.technology}" is not a technology the taxonomy defines for ${sectorName}`,
      );
  }

  for (const [message, { path, count }] of repeated)
    errors.push(
      `${path} ${message}${count > 1 ? ` (and ${count - 1} more rows)` : ""}`,
    );
  return errors;
}
