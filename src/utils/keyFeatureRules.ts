/**
 * The rules for reading scoped keyFeatures that the app and the validator must
 * agree on (#869, cookbook decision 0023): the scope sentinels, the
 * forbidden field × sector combinations, the scope-level sentinel value, which
 * countries a pathway's own geography token covers, and a pathway's widest scope
 * on each axis.
 *
 * Type-only imports, deliberately. `scripts/schema-check-files.ts` runs under
 * ts-node, which can follow `.ts`-extension imports of plain modules but not the
 * app's bundler-only ones (`geographyUtils` pulls in a JSON locale). Keeping this
 * module dependency-free lets `validateScopes.ts` import it the way it already
 * imports `timeseriesTaxonomy.ts`, so the resolver and the validator read one
 * definition instead of two copies that drift.
 */
import type { PathwayMetadataV2 } from "../types/pathwayMetadata.v2";

type Geography = PathwayMetadataV2["geography"];
type CountryCode = NonNullable<Geography["country"]>[string][number];

/**
 * The eleven scoped fields of `keyFeatures`. The one name for them: the feature
 * config, the tooltips and the resolver all use it, and it lives here so the
 * validator can too.
 */
export type KeyFeatureKey = keyof PathwayMetadataV2["keyFeatures"];

/** Sector sentinel: the union of *this pathway's own* declared sectors. */
export const ACROSS_SECTORS = "across sectors";
/** Geography sentinels: everything, and a multi-region non-global aggregate. */
export const GLOBAL_SCOPE = "Global";
export const ACROSS_REGIONS = "across regions";

/**
 * A cell that says "this field is recorded at another scope level, not here".
 *
 * Not an answer, unlike an authored `No information`: the resolver skips it and
 * keeps walking the fallback chain, exactly as it would for a missing entry. In
 * an array-valued field it stands for the whole cell, so an array containing it
 * is skipped too — see {@link isScopeLevelNotApplicable}.
 */
export const SCOPE_LEVEL_NOT_APPLICABLE = "Not applicable at this scope level";

/**
 * Field × sector combinations that cannot apply by definition: power cannot be
 * electrified, because it already is electricity. Distinct from
 * {@link SCOPE_LEVEL_NOT_APPLICABLE}, which is about where a value is recorded
 * rather than whether one can exist.
 *
 * A forbidden combination carries no value at all — not a marker, not
 * `No information` — so nothing in the data says it is forbidden; this list and
 * {@link ACROSS_SECTORS_ONLY_KEY_FEATURES} are the one place that does. The
 * validator rejects any entry at one, and the resolver drops the sector from
 * the chain without reading it, so the page can say the feature does not apply
 * rather than that nothing is recorded. Read both through
 * {@link isForbiddenKeyFeatureSector}.
 */
export const FORBIDDEN_KEY_FEATURE_SECTORS: Readonly<
  Partial<Record<KeyFeatureKey, readonly string[]>>
> = {
  electrification: ["Power"],
};

/**
 * Fields recorded only `across sectors`, so every single sector is a forbidden
 * combination (#1108). Energy efficiency is energy use per USD of GDP, and no
 * pathway splits GDP out by sector, so there is no per-sector value to record.
 * An allowlist rather than every sector under
 * {@link FORBIDDEN_KEY_FEATURE_SECTORS}, so a sector added later is forbidden
 * too instead of silently allowed.
 */
export const ACROSS_SECTORS_ONLY_KEY_FEATURES: readonly KeyFeatureKey[] = [
  "energyEfficiency",
];

export function isForbiddenKeyFeatureSector(
  field: KeyFeatureKey,
  sector: string,
): boolean {
  if (ACROSS_SECTORS_ONLY_KEY_FEATURES.includes(field)) {
    return sector !== ACROSS_SECTORS;
  }
  return FORBIDDEN_KEY_FEATURE_SECTORS[field]?.includes(sector) ?? false;
}

/**
 * Is this cell the scope-level sentinel? True for the scalar, and for any array
 * containing it: the sentinel describes the cell, so an array that mixes it with
 * real values is still a skipped cell rather than a partial answer, and
 * validateScopes rejects that mix so it never reaches the data.
 */
export function isScopeLevelNotApplicable(value: unknown): boolean {
  return Array.isArray(value)
    ? value.includes(SCOPE_LEVEL_NOT_APPLICABLE)
    : value === SCOPE_LEVEL_NOT_APPLICABLE;
}

/**
 * The pathway's own geography tokens, in declaration order: region labels, then
 * country keys. `Global` is left out — it is a flag, not a token with members —
 * and so are the codes inside a region or country, which are reachable through
 * it but are not something the ribbon offers.
 */
export function declaredGeographyTokens(
  geo: Geography | null | undefined,
): string[] {
  if (!geo || typeof geo !== "object") return [];
  return [...Object.keys(geo.regions ?? {}), ...Object.keys(geo.country ?? {})];
}

/**
 * The countries one of THIS pathway's own geography tokens covers, or `null` for
 * everything.
 *
 *   - `Global` → `null`.
 *   - `across regions` → every country the pathway declares, in any region or
 *     standalone.
 *   - a region label → its members. Checked before countries, so a two-letter
 *     region label such as JRC's `"EU"` resolves through its member list rather
 *     than being read as a country code.
 *   - a country key → its codes: NGFS's `CN` is {CN, HK, MO} (#1071).
 *   - any other declared code → itself. "Declared" as `validateScopes` means
 *     it: a code inside a declared country or region, such as `HK` above.
 *   - anything else → the empty set, meaning "unknown", not "nothing": see
 *     {@link containsCodes}.
 *
 * Unlike `scopeISOSet`, which serves search and accepts any ISO-looking token, this
 * only answers for tokens the pathway declares, so a stale selection cannot claim
 * coverage the pathway never stated.
 */
export function declaredTokenCodes(
  token: string,
  geo: Geography | null | undefined,
): ReadonlySet<CountryCode> | null {
  if (token === GLOBAL_SCOPE) return null;
  if (!geo || typeof geo !== "object") return new Set();

  const regions = geo.regions ?? {};
  if (token === ACROSS_REGIONS) {
    return new Set([
      ...Object.values(regions).flat(),
      ...Object.values(geo.country ?? {}).flat(),
    ]);
  }

  const members = regions[token];
  if (Array.isArray(members)) return new Set(members);

  const countryCodes = geo.country?.[token];
  if (Array.isArray(countryCodes)) return new Set(countryCodes);

  const code = token as CountryCode;
  const declared = [
    ...Object.values(geo.country ?? {}),
    ...Object.values(regions),
  ].some((m) => Array.isArray(m) && m.includes(code));
  return declared ? new Set([code]) : new Set();
}

/**
 * Does `outer` cover every country in `inner`? `null` is everything.
 *
 * An empty `inner` is never contained. It comes from an unknown token (a stale
 * selection, or malformed data), whose coverage is unknown rather than nothing,
 * so no other token can be shown to include it — counting it as a vacuous subset
 * would let any region "contain" a token the pathway never described.
 */
export function containsCodes(
  outer: ReadonlySet<string> | null,
  inner: ReadonlySet<string>,
): boolean {
  if (inner.size === 0) return false;
  if (outer === null) return true;
  for (const code of inner) if (!outer.has(code)) return false;
  return true;
}

/**
 * The widest sector a keyFeature row on this pathway can carry: `across sectors`
 * if any row uses it; otherwise the pathway's single declared sector; otherwise
 * `null`, for a multi-sector pathway that records no `across sectors` row (the
 * PHDOE-CES1 shape) or one with no sectors at all.
 *
 * Rows of {@link ACROSS_SECTORS_ONLY_KEY_FEATURES} do not count: they sit
 * `across sectors` because they must, not because the pathway reports at that
 * scope. Counting them would open a single-sector pathway on `across sectors`,
 * whose chain never reaches the one sector its other fields are recorded at, so
 * every other feature would read "No information" (#1108).
 */
export function widestSector(
  pathway: Pick<PathwayMetadataV2, "sectors" | "keyFeatures">,
): string | null {
  // `unknown` so a stale v1 scalar degrades to "no rows" rather than throwing.
  const fields: unknown[] = Object.entries(pathway.keyFeatures ?? {})
    .filter(
      ([field]) =>
        !ACROSS_SECTORS_ONLY_KEY_FEATURES.includes(field as KeyFeatureKey),
    )
    .map(([, entries]) => entries);
  const usesAcrossSectors = fields.some(
    (entries) =>
      Array.isArray(entries) &&
      entries.some(
        (entry: { sector?: unknown } | null) =>
          entry?.sector === ACROSS_SECTORS,
      ),
  );
  if (usesAcrossSectors) return ACROSS_SECTORS;

  const sectors = pathway.sectors ?? [];
  return sectors.length === 1 ? (sectors[0]?.name ?? null) : null;
}

/**
 * The widest geography this pathway declares: `Global` if it is global;
 * otherwise the first declared token whose countries contain every other
 * token's (ACE's single `ASEAN`, an SDSN pathway's single country, a region
 * listed alongside its own members); otherwise `across regions`, the aggregate
 * of regions none of which contains the rest.
 */
export function widestGeography(
  pathway: Pick<PathwayMetadataV2, "geography">,
): string {
  const geo = pathway.geography;
  if (geo?.global === true) return GLOBAL_SCOPE;

  const tokens = declaredGeographyTokens(geo);
  const widest = tokens.find((candidate) => {
    const outer = declaredTokenCodes(candidate, geo);
    return tokens.every(
      (other) =>
        other === candidate ||
        containsCodes(outer, declaredTokenCodes(other, geo) ?? new Set()),
    );
  });
  return widest ?? ACROSS_REGIONS;
}
