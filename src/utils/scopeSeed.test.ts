import { describe, it, expect } from "vitest";
import {
  collapseSelection,
  seedSectorFromFilters,
  seedGeographyFromFilters,
  seedScopeFromFilters,
  defaultScopeFor,
  resolveInitialScope,
} from "./scopeSeed";
import { geographyScopeOverlaps } from "./keyFeatureScope";
import { ABSENT_FILTER_TOKEN } from "./absent";
import { flattenGeography } from "./geographyUtils";
import type { PathwayMetadataType } from "../types";

function pathway(over: Partial<PathwayMetadataType> = {}): PathwayMetadataType {
  return {
    sectors: [
      { name: "Power", technologies: [] },
      { name: "Steel", technologies: [] },
    ],
    geography: {
      global: true,
      regions: {
        "South East Asia": ["ID", "TH", "VN"],
      },
      country: { US: ["US"], SG: ["SG"] },
    },
    ...over,
  } as unknown as PathwayMetadataType;
}

/**
 * The ACE shape: one published region, spelled with a space, omitting TL — the
 * exact discrepancy that made containment matching unusable (commit 34e975a).
 */
const ace = pathway({
  sectors: [{ name: "Power", technologies: [] }],
  geography: {
    global: false,
    regions: {
      "South East Asia": [
        "BN",
        "ID",
        "KH",
        "LA",
        "MM",
        "MY",
        "PH",
        "SG",
        "TH",
        "VN",
      ],
    },
    country: {},
  },
} as unknown as Partial<PathwayMetadataType>);

describe("collapseSelection", () => {
  it("passes a single token through", () => {
    expect(collapseSelection("Power")).toBe("Power");
    expect(collapseSelection(["Power"])).toBe("Power");
  });

  it("treats nothing selected as no preference", () => {
    expect(collapseSelection(null)).toBeNull();
    expect(collapseSelection(undefined)).toBeNull();
    expect(collapseSelection([])).toBeNull();
  });

  it("collapses a multi-selection to no preference, not to its first element", () => {
    // Facet order is vocabulary order, not intent — picking one would silently
    // discard the rest of the reader's own selection.
    expect(collapseSelection(["Power", "Steel"])).toBeNull();
  });

  it("strips the None bucket before collapsing", () => {
    // "None" selects pathways without the field; it is not a scope to read at.
    expect(collapseSelection([ABSENT_FILTER_TOKEN, "Power"])).toBe("Power");
    expect(collapseSelection([ABSENT_FILTER_TOKEN])).toBeNull();
    expect(collapseSelection(ABSENT_FILTER_TOKEN)).toBeNull();
  });
});

describe("seedSectorFromFilters", () => {
  it("pre-selects a sector the pathway declares", () => {
    expect(seedSectorFromFilters("Steel", pathway())).toBe("Steel");
  });

  it("declines a sector the pathway does not declare", () => {
    expect(seedSectorFromFilters("Cement", pathway())).toBeNull();
  });

  it("declines a multi-sector selection", () => {
    expect(seedSectorFromFilters(["Power", "Steel"], pathway())).toBeNull();
  });
});

describe("seedGeographyFromFilters", () => {
  it("maps a filter region onto the publication's own spelling", () => {
    // The case the whole mapping exists for: the filter vocabulary carries 11
    // codes including TL, ACE publishes 10 without it. Containment would reject
    // the region; Jaccard scores it 10/11 and picks it.
    expect(seedGeographyFromFilters("Southeast Asia", ace)).toBe(
      "South East Asia",
    );
  });

  it("prefers a containing region over Global for a country request", () => {
    const p = pathway({
      geography: {
        global: true,
        regions: { "South East Asia": ["ID", "TH", "VN"] },
        country: {},
      },
    } as unknown as Partial<PathwayMetadataType>);

    expect(seedGeographyFromFilters("TH", p)).toBe("South East Asia");
  });

  it("prefers the exact country when the pathway declares it", () => {
    const p = pathway({
      geography: {
        global: true,
        regions: { "South East Asia": ["ID", "TH", "VN"] },
        country: { TH: ["TH"] },
      },
    } as unknown as Partial<PathwayMetadataType>);

    // TH covers the request completely and drags nothing extra in.
    expect(seedGeographyFromFilters("TH", p)).toBe("TH");
  });

  it("pre-selects Global only when the pathway is global", () => {
    expect(seedGeographyFromFilters("Global", pathway())).toBe("Global");
    expect(seedGeographyFromFilters("Global", ace)).toBeNull();
  });

  it("declines when nothing the pathway covers overlaps the request", () => {
    // Brazil against a South East Asia pathway.
    expect(seedGeographyFromFilters("BR", ace)).toBeNull();
  });

  it("never pre-selects Global as a consolation prize", () => {
    // A global pathway asked for an unrelated country: null, not "Global", so
    // the ribbon does not claim to have narrowed to the reader's selection.
    expect(seedGeographyFromFilters("BR", pathway())).toBeNull();
  });

  it("treats the None bucket as no preference", () => {
    expect(seedGeographyFromFilters(ABSENT_FILTER_TOKEN, pathway())).toBeNull();
  });

  it("declines a multi-geography selection", () => {
    expect(seedGeographyFromFilters(["TH", "VN"], pathway())).toBeNull();
  });
});

/** The filter vocabulary's Southeast Asia, minus Timor-Leste: ACE's ten. */
const ASEAN = ["BN", "ID", "KH", "LA", "MM", "MY", "PH", "SG", "TH", "VN"];

/** A global pathway declaring exactly these regions and countries. */
const withGeography = (
  regions: Record<string, string[]>,
  countries: string[] = [],
) =>
  pathway({
    geography: {
      global: true,
      regions,
      country: Object.fromEntries(countries.map((c) => [c, [c]])),
    },
  } as unknown as Partial<PathwayMetadataType>);

describe("seedGeographyFromFilters ranks by Jaccard and needs a real match (#1116)", () => {
  it("prefers the closely matching region over a bigger one containing it all", () => {
    // IEA 2024's shape: Asia Pacific holds all 11 codes, TL included, but drags
    // in 29 more (Jaccard 11/40); the ten-country region scores 10/11. Named
    // ASEAN here so the name match plays no part.
    const p = withGeography({
      "Asia Pacific": [
        ...ASEAN,
        "TL",
        ...["AU", "NZ", "CN", "JP", "KR", "IN", "BD", "PK", "LK", "NP"],
        ...["MN", "KP", "TW", "BT", "MV", "FJ", "PG", "WS", "TO", "VU"],
        ...["SB", "KI", "NR", "TV", "PW", "FM", "MH", "AF", "IR"],
      ],
      ASEAN,
    });
    expect(seedGeographyFromFilters("Southeast Asia", p)).toBe("ASEAN");
  });

  it("still lands a country search on a region containing it", () => {
    // Thailand against a ten-country region is Jaccard 1/10, far below the
    // cutoff; containing the whole request is enough on its own.
    const p = withGeography({ ASEAN });
    expect(seedGeographyFromFilters("TH", p)).toBe("ASEAN");
  });

  it("does not open a region search on a bigger region containing it", () => {
    // IEA 2024 for South Asia: Asia Pacific holds all eight codes but is 40
    // countries wide (8 / 40 = 0.2). Containment only exempts a single country.
    const p = withGeography({
      "Asia Pacific": [
        ...["AF", "BD", "BT", "IN", "MV", "NP", "PK", "LK"],
        ...ASEAN,
        ...["TL", "AU", "NZ", "CN", "JP", "KR", "MN", "KP", "TW", "FJ"],
        ...["PG", "WS", "TO", "VU", "SB", "KI", "NR", "TV", "PW", "FM"],
        ...["MH", "IR"],
      ],
    });
    expect(seedGeographyFromFilters("South Asia", p)).toBeNull();
  });

  it("accepts a partial region at exactly the cutoff, and not just below it", () => {
    // Six of the eleven plus one extra: 6 / 12 = 0.5.
    const atCutoff = withGeography({
      Mekong: ["BN", "KH", "LA", "MM", "PH", "SG", "MN"],
    });
    expect(seedGeographyFromFilters("Southeast Asia", atCutoff)).toBe("Mekong");

    // One more extra: 6 / 13 ≈ 0.46.
    const belowCutoff = withGeography({
      Mekong: ["BN", "KH", "LA", "MM", "PH", "SG", "MN", "KP"],
    });
    expect(seedGeographyFromFilters("Southeast Asia", belowCutoff)).toBeNull();
  });

  it("does not open on a residual region (JRC)", () => {
    // JRC's Rest South East Asia adds MN, KP and TW and leaves out the four
    // countries it models separately: 6 / 14 ≈ 0.43. Nor does any single
    // country qualify, so the page opens on its default.
    const p = withGeography(
      {
        "Rest South East Asia": [
          ...["BN", "KH", "LA", "MM", "PH", "SG"],
          ...["MN", "KP", "TW"],
        ],
      },
      ["ID", "MY", "TH", "VN"],
    );
    expect(seedGeographyFromFilters("Southeast Asia", p)).toBeNull();
  });

  it("does not open on one member country of a searched region (UTS)", () => {
    const p = withGeography({}, ["ID", "US"]);
    expect(seedGeographyFromFilters("Southeast Asia", p)).toBeNull();
  });

  it("accepts the publisher's own same-named region below the cutoff (NGFS)", () => {
    // Spelled differently and much looser than the filter's region
    // (4 / 17 ≈ 0.24), but it is what the publisher calls Southeast Asia.
    const p = withGeography(
      {
        "South East Asia": [
          ...["BN", "KH", "LA", "MM"],
          ...["FJ", "PG", "WS", "TO", "VU", "SB"],
        ],
      },
      ["ID"],
    );
    expect(seedGeographyFromFilters("Southeast Asia", p)).toBe(
      "South East Asia",
    );
  });

  it("still prefers a closer region over a looser same-named one", () => {
    // The name only gets a candidate past the cutoff; ranking stays Jaccard.
    const p = withGeography({
      "South East Asia": [
        ...["BN", "KH", "LA", "MM"],
        ...["FJ", "PG", "WS", "TO", "VU", "SB"],
      ],
      ASEAN,
    });
    expect(seedGeographyFromFilters("Southeast Asia", p)).toBe("ASEAN");
  });
});

describe("seedScopeFromFilters invariants", () => {
  const cases: {
    sector: string | string[] | null;
    geography: string | string[] | null;
  }[] = [
    { sector: null, geography: null },
    { sector: "Power", geography: "Southeast Asia" },
    { sector: "Cement", geography: "BR" },
    { sector: ["Power", "Steel"], geography: "Global" },
    { sector: "Steel", geography: ABSENT_FILTER_TOKEN },
    { sector: null, geography: "TH" },
  ];

  it("only ever seeds a token the pathway itself declares", () => {
    for (const p of [pathway(), ace]) {
      const tokens = flattenGeography(p.geography);
      const sectors = (p.sectors ?? []).map((s) => s.name as string);

      for (const filters of cases) {
        const seed = seedScopeFromFilters(filters, p);
        if (seed.geography !== null) {
          expect(tokens).toContain(seed.geography);
        }
        if (seed.sector !== null) {
          expect(sectors).toContain(seed.sector);
        }
      }
    }
  });

  it("agrees with the search matcher on every non-null geography seed", () => {
    // The seed can never disagree with what search itself considers a match.
    for (const p of [pathway(), ace]) {
      for (const filters of cases) {
        const seed = seedScopeFromFilters(filters, p);
        const token = collapseSelection(filters.geography);
        if (seed.geography !== null && token !== null) {
          expect(geographyScopeOverlaps(seed.geography, token, p)).toBe(true);
        }
      }
    }
  });

  it("seeds nothing when the reader arrived with no selection", () => {
    expect(
      seedScopeFromFilters({ sector: null, geography: null }, pathway()),
    ).toEqual({ sector: null, geography: null });
  });
});

describe("defaultScopeFor", () => {
  it("opens on the widest declared geography", () => {
    // sortGeographiesForDetails ranks global > region > country.
    expect(defaultScopeFor(pathway()).geography).toBe("Global");
    expect(defaultScopeFor(ace).geography).toBe("South East Asia");
  });

  it("opens on Power where the pathway declares it", () => {
    expect(defaultScopeFor(pathway()).sector).toBe("Power");
  });

  it("falls back to the first declared sector when Power is absent", () => {
    const p = pathway({
      sectors: [
        { name: "Cement", technologies: [] },
        { name: "Steel", technologies: [] },
      ],
    } as unknown as Partial<PathwayMetadataType>);

    expect(defaultScopeFor(p).sector).toBe("Cement");
  });

  it("leaves an axis null when the pathway declares nothing for it", () => {
    const p = pathway({
      sectors: [],
      geography: { global: false, regions: {}, country: {} },
    });

    expect(defaultScopeFor(p)).toEqual({ sector: null, geography: null });
  });
});

describe("resolveInitialScope", () => {
  it("uses the defaults when the search selected nothing", () => {
    expect(
      resolveInitialScope({ sector: null, geography: null }, pathway()),
    ).toEqual({ sector: "Power", geography: "Global" });
  });

  it("prefers the search selection on both axes", () => {
    expect(
      resolveInitialScope(
        { sector: "Steel", geography: "TH" },
        pathway({
          geography: {
            global: true,
            regions: { "South East Asia": ["ID", "TH", "VN"] },
            country: {},
          },
        } as unknown as Partial<PathwayMetadataType>),
      ),
    ).toEqual({ sector: "Steel", geography: "South East Asia" });
  });

  it("fills in only the axis the search left unset", () => {
    // Per-axis, not all-or-nothing: a geography-only search still gets the
    // sector default.
    expect(
      resolveInitialScope({ sector: null, geography: "Global" }, pathway()),
    ).toEqual({ sector: "Power", geography: "Global" });

    expect(
      resolveInitialScope({ sector: "Steel", geography: null }, pathway()),
    ).toEqual({ sector: "Steel", geography: "Global" });
  });

  it("falls back to the default when the search names something the pathway lacks", () => {
    expect(
      resolveInitialScope({ sector: "Cement", geography: "BR" }, ace),
    ).toEqual({ sector: "Power", geography: "South East Asia" });
  });
});

describe("seeding only what can be selected (#1017)", () => {
  /** Only these tokens have something to show. */
  const only = (sectors: string[], geographies: string[]) => ({
    hasSector: (s: string) => sectors.includes(s),
    hasGeography: (g: string) => geographies.includes(g),
  });

  it("defaults to the widest geography with data, not the widest declared", () => {
    expect(
      defaultScopeFor(pathway(), only(["Power"], ["South East Asia"])),
    ).toEqual({ sector: "Power", geography: "South East Asia" });
  });

  it("skips Power when it has nothing to show", () => {
    expect(defaultScopeFor(pathway(), only(["Steel"], [])).sector).toBe(
      "Steel",
    );
  });

  it("leaves both axes null when nothing has anything to show", () => {
    expect(defaultScopeFor(pathway(), only([], []))).toEqual({
      sector: null,
      geography: null,
    });
  });

  it("does not seed a searched-for token that has nothing to show", () => {
    expect(
      resolveInitialScope(
        { sector: "Steel", geography: "US" },
        pathway(),
        only(["Power"], ["Global"]),
      ),
    ).toEqual({ sector: "Power", geography: "Global" });
  });

  it("answers a country search with the best region that has data", () => {
    // TH itself is not declared; of the regions containing it, only one has
    // data, so that is the one seeded.
    expect(
      seedGeographyFromFilters("TH", pathway(), only([], ["South East Asia"])),
    ).toBe("South East Asia");
    expect(
      seedGeographyFromFilters("TH", pathway(), only([], ["Global"])),
    ).toBeNull();
  });
});
