import { describe, it, expect } from "vitest";
import { validateScopedEntries } from "./validateScopes";
import type { PathwayMetadataV2 } from "../types";
import sectorSchema from "../schema/common/sector.v1.json" with { type: "json" };

const SECTOR_NAMES: string[] = sectorSchema.$defs.displayName.enum;

/**
 * These cover the cross-field constraint that JSON Schema draft-07 cannot express
 * (see validateScopes.ts). AJV already guarantees the shape, so the fixtures here
 * only need the fields the check actually reads — hence the casts.
 */
function pathway(over: Partial<PathwayMetadataV2>): PathwayMetadataV2 {
  return {
    sectors: [
      { name: "Power", technologies: [] },
      { name: "Steel", technologies: [] },
    ],
    geography: {
      regions: { "South East Asia": ["TH", "VN"] },
      country: { SG: ["SG"] },
    },
    keyFeatures: {},
    dependencies: [],
    ...over,
  } as unknown as PathwayMetadataV2;
}

function entry(sector: string, geography: string) {
  return { sector, geography, value: "No information" };
}

describe("validateScopedEntries — sector axis", () => {
  it("accepts a sector the pathway declares", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "South East Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("accepts the across sectors sentinel", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("across sectors", "South East Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("rejects a sector the pathway does not declare", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Cement", "South East Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/keyFeatures/emissionsTrajectory/0/sector");
    expect(errors[0]).toContain('"Cement"');
  });

  it("accepts across sectors on a single-sector pathway (documented non-check)", () => {
    const errors = validateScopedEntries(
      pathway({
        sectors: [{ name: "Power", technologies: [] }],
        keyFeatures: {
          emissionsTrajectory: [entry("across sectors", "South East Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — geography axis", () => {
  it.each(["across regions", "South East Asia", "SG", "TH"])(
    "accepts %s",
    (geography) => {
      const errors = validateScopedEntries(
        pathway({
          keyFeatures: {
            emissionsTrajectory: [entry("Power", geography)],
          } as unknown as PathwayMetadataV2["keyFeatures"],
        }),
      );
      expect(errors).toEqual([]);
    },
  );

  it("accepts Global only when the pathway actually is global", () => {
    const globalPathway = pathway({
      geography: { global: true, regions: { "South East Asia": ["TH", "VN"] } },
    });
    expect(
      validateScopedEntries({
        ...globalPathway,
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "Global")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    ).toEqual([]);
  });

  it("rejects Global on a pathway that does not set geography.global", () => {
    // A South-East-Asia-only pathway carrying a global-scoped value would be
    // describing coverage it never claims. #858's "or the widest sentinel"
    // wording allows it read literally; that defeats the point of the check.
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "Global")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"Global"');
  });

  it("accepts a country reached only through a declared region", () => {
    // The pathway declares "South East Asia": ["TH","VN"] but no standalone VN,
    // so scoping to VN is *narrower* than the declaration, not outside it.
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "VN")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("rejects a mistyped region label", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "Souteast Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/keyFeatures/emissionsTrajectory/0/geography");
    expect(errors[0]).toContain('"Souteast Asia"');
  });

  it("rejects a country the pathway does not cover", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "DE")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"DE"');
  });

  it("accepts a declared three-letter region label", () => {
    // Model regions are often three letters (REMIND's SSA, LAM, EUR), and the
    // cookbook keeps a publication's label as written.
    const errors = validateScopedEntries(
      pathway({
        geography: {
          regions: { SSA: ["NG", "KE", "ZA"] },
        } as unknown as PathwayMetadataV2["geography"],
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "SSA")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("still rejects an ISO alpha-3 code the pathway does not declare", () => {
    // This check, not a schema-level ban on three-letter tokens, is what stops
    // `THA` being written for `TH`: only declared labels, their alpha-2
    // members, declared countries and the sentinels are allowed.
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "THA")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"THA"');
    expect(errors[0]).toContain("is not a geography this pathway declares");
  });
});

describe("validateScopedEntries — countries with several codes (#1071)", () => {
  const china = (country: Record<string, string[]>) =>
    pathway({
      geography: { country } as unknown as PathwayMetadataV2["geography"],
    });

  it("accepts a country that includes territories", () => {
    expect(validateScopedEntries(china({ CN: ["CN", "HK", "MO"] }))).toEqual(
      [],
    );
  });

  it.each(["CN", "HK"])(
    "accepts %s, the key or a code inside it, as a scope",
    (geography) => {
      const errors = validateScopedEntries({
        ...china({ CN: ["CN", "HK"] }),
        keyFeatures: {
          emissionsTrajectory: [entry("Power", geography)],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      });
      expect(errors).toEqual([]);
    },
  );

  it("rejects a country that does not list its own code", () => {
    const errors = validateScopedEntries(china({ CN: ["HK", "MO"] }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/geography/country/CN does not list CN");
  });

  it("rejects a code that two countries list", () => {
    const errors = validateScopedEntries(
      china({ CN: ["CN", "HK"], HK: ["HK"] }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "/geography/country/HK lists HK, which country CN already lists",
    );
  });

  it("allows a code in a country and in a region", () => {
    const errors = validateScopedEntries(
      pathway({
        geography: {
          regions: { "Asia Pacific": ["CN", "HK", "JP"] },
          country: { CN: ["CN", "HK"] },
        } as unknown as PathwayMetadataV2["geography"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — reporting", () => {
  it("reports both axes of a single bad entry, and indexes each entry", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [
            entry("Power", "South East Asia"),
            entry("Cement", "Narnia"),
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(2);
    expect(errors.every((e) => e.includes("/emissionsTrajectory/1/"))).toBe(
      true,
    );
  });

  it("checks every keyFeatures field, not just the first", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "South East Asia")],
          policyAmbition: [entry("Cement", "South East Asia")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/keyFeatures/policyAmbition/0/sector");
  });

  it("passes an empty entries array — absent at every scope is legal", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — forbidden field × sector", () => {
  const electrification = (sector: string, value: string) =>
    validateScopedEntries(
      pathway({
        keyFeatures: {
          electrification: [{ sector, geography: "SG", value }],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );

  it.each(["Not Applicable", "No information", "Moderate increase"])(
    "rejects Electrification of Power holding %s",
    (value) => {
      const errors = electrification("Power", value);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("/keyFeatures/electrification/0 ");
      expect(errors[0]).toContain("Leave the entry out");
    },
  );

  it("accepts Electrification of another sector, and across sectors", () => {
    expect(electrification("Steel", "Moderate increase")).toEqual([]);
    expect(electrification("across sectors", "Moderate increase")).toEqual([]);
  });

  it.each([
    ["Power", "Not applicable at this scope level"],
    ["Power", "No information"],
    ["Steel", "Moderate improvement"],
    ["Aviation", "Not applicable at this scope level"],
  ])("rejects Energy efficiency of %s holding %s (#1108)", (sector, value) => {
    const errors = validateScopedEntries(
      pathway({
        sectors: [
          { name: "Power", technologies: [] },
          { name: "Steel", technologies: [] },
          { name: "Aviation", technologies: [] },
        ],
        keyFeatures: {
          energyEfficiency: [{ sector, geography: "SG", value }],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/keyFeatures/energyEfficiency/0 ");
    expect(errors[0]).toContain("Leave the entry out");
  });

  it("accepts Energy efficiency across sectors", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          energyEfficiency: [
            {
              sector: "across sectors",
              geography: "SG",
              value: "Minor improvement",
            },
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("accepts other fields for Power", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [entry("Power", "SG")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — the scope-level sentinel stands alone", () => {
  const SENTINEL = "Not applicable at this scope level";
  const policyTypes = (value: unknown) =>
    validateScopedEntries(
      pathway({
        keyFeatures: {
          policyTypes: [{ sector: "Power", geography: "SG", value }],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );

  it("rejects it beside a real value, which would never be shown", () => {
    const errors = policyTypes([SENTINEL, "Carbon pricing"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^\/keyFeatures\/policyTypes\/0\/value "Not applicable at this scope level" must stand alone/,
    );
  });

  it("accepts it alone, and real values without it", () => {
    expect(policyTypes([SENTINEL])).toEqual([]);
    expect(policyTypes(["Carbon pricing"])).toEqual([]);
  });

  it("accepts it as a scalar value", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          policyAmbition: [
            { sector: "Power", geography: "SG", value: SENTINEL },
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — one value per scope", () => {
  const dup = (geography: string, value: string) => ({
    sector: "Power",
    geography,
    value,
  });

  it("rejects two entries at the same scope with different values", () => {
    // uniqueItems compares whole entries, so these are "unique" to the schema.
    // Left unchecked, the resolver displays one while search matches both.
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [
            dup("South East Asia", "Significant decrease"),
            dup("South East Asia", "Minor increase"),
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/keyFeatures/emissionsTrajectory/1");
    expect(errors[0]).toContain("duplicates the scope of");
    // Names the entry it collides with, so the fix is obvious in a long list.
    expect(errors[0]).toContain("/keyFeatures/emissionsTrajectory/0");
  });

  it("accepts the same value at genuinely different scopes", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [
            dup("South East Asia", "Significant decrease"),
            dup("SG", "Significant decrease"),
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("distinguishes scopes that differ only by sector", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [
            { sector: "Power", geography: "SG", value: "Minor increase" },
            { sector: "Steel", geography: "SG", value: "Minor decrease" },
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("reports every repeat, not just the second", () => {
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [
            dup("SG", "Significant decrease"),
            dup("SG", "Minor increase"),
            dup("SG", "Low or no change"),
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toHaveLength(2);
    // Both point back at index 0 rather than chaining 1->2.
    expect(errors.every((e) => e.includes("emissionsTrajectory/0"))).toBe(true);
  });

  it("scopes the check per field, not across the whole object", () => {
    // The same (sector, geography) in two different fields is normal.
    const errors = validateScopedEntries(
      pathway({
        keyFeatures: {
          emissionsTrajectory: [dup("SG", "Significant decrease")],
          policyAmbition: [dup("SG", "High ambition policies")],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("does not confuse scopes whose parts concatenate alike", () => {
    // Guards the composite key: "A" + "BC" must not collide with "AB" + "C".
    const errors = validateScopedEntries(
      pathway({
        sectors: [{ name: "Power", technologies: [] }],
        geography: {
          regions: { "Power SG": ["SG", "MY"] },
          country: { SG: ["SG"] },
        },
        keyFeatures: {
          emissionsTrajectory: [
            { sector: "Power", geography: "SG", value: "Minor increase" },
            { sector: "Power", geography: "Power SG", value: "Minor decrease" },
          ],
        } as unknown as PathwayMetadataV2["keyFeatures"],
      }),
    );
    expect(errors).toEqual([]);
  });
});

describe("validateScopedEntries — dependencies", () => {
  it("accepts a declared sector", () => {
    const errors = validateScopedEntries(
      pathway({
        dependencies: [
          {
            dependency_name: "Technology",
            dependency_description: "Needs grid upgrades.",
            sector: "Power",
            evidence_type: "Qualitative",
          },
        ] as unknown as PathwayMetadataV2["dependencies"],
      }),
    );
    expect(errors).toEqual([]);
  });

  it("rejects an undeclared sector", () => {
    const errors = validateScopedEntries(
      pathway({
        dependencies: [
          {
            dependency_name: "Technology",
            dependency_description: "Needs grid upgrades.",
            sector: "Aviation",
            evidence_type: "Qualitative",
          },
        ] as unknown as PathwayMetadataV2["dependencies"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/dependencies/0/sector");
  });

  it("rejects the across sectors sentinel, which is not legal here", () => {
    const errors = validateScopedEntries(
      pathway({
        dependencies: [
          {
            dependency_name: "Technology",
            dependency_description: "Needs grid upgrades.",
            sector: "across sectors",
            evidence_type: "Qualitative",
          },
        ] as unknown as PathwayMetadataV2["dependencies"],
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"across sectors"');
  });
});

describe("validateScopedEntries — technologies belong to their sector (#461)", () => {
  const withSectors = (sectors: unknown) =>
    validateScopedEntries(
      pathway({ sectors: sectors as PathwayMetadataV2["sectors"] }),
    );

  it("accepts technologies the sector lists", () => {
    expect(
      withSectors([{ name: "Power", technologies: ["Solar", "Wind", "Coal"] }]),
    ).toEqual([]);
  });

  it("accepts every technology Power defines", () => {
    expect(
      withSectors([
        {
          name: "Power",
          technologies: [
            "Biomass",
            "Coal",
            "Energy storage",
            "Gas",
            "Geothermal",
            "Hydro",
            "Nuclear",
            "Oil",
            "Other",
            "Solar",
            "Wind",
          ],
        },
      ]),
    ).toEqual([]);
  });

  it("rejects Renewables for Power, an aggregate the cookbook removed", () => {
    const errors = withSectors([
      { name: "Power", technologies: ["Solar", "Renewables"] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"Renewables"');
  });

  it("rejects a technology outside its sector's list, naming the value", () => {
    const errors = withSectors([
      { name: "Power", technologies: ["Solar", "Hydrogen Use"] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/sectors/0/technologies/1");
    expect(errors[0]).toContain('"Hydrogen Use"');
    expect(errors[0]).toContain('"Power"');
  });

  it("accepts an empty list for every sector the schema allows", () => {
    // The legal state for the 14 sectors whose technologies are not defined yet,
    // and what all four TransitionZero pathways carry today.
    for (const name of SECTOR_NAMES) {
      expect(withSectors([{ name, technologies: [] }])).toEqual([]);
    }
  });

  it("rejects a non-empty list on a sector with no definition", () => {
    // Closed by default. Passing this through would mean the next data round
    // populates a sector's technologies and nothing checks them.
    const errors = withSectors([
      { name: "Steel", technologies: ["Hydrogen Use"] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/sectors/0/technologies");
    expect(errors[0]).toContain('"Steel"');
  });

  it("names the fix, since the offending data may well be correct", () => {
    // The likeliest cause is a sector whose taxonomy nobody has written down
    // yet, so the message has to say where to write it.
    const errors = withSectors([
      { name: "Cement", technologies: ["Carbon Capture and Storage"] },
    ]);
    expect(errors[0]).toContain("SECTORS_BY_KEY");
    expect(errors[0]).toContain("timeseriesTaxonomy.ts");
    expect(errors[0]).toContain('"Carbon Capture and Storage"');
  });

  it("reports one error per undefined sector, not one per technology", () => {
    // The fix is a single edit -- define the sector -- so listing its
    // technologies individually would be noise.
    const errors = withSectors([
      { name: "Steel", technologies: ["Hydrogen Use", "Electrification"] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"Electrification"');
    expect(errors[0]).toContain('"Hydrogen Use"');
  });

  it("indexes each sector, and checks them all", () => {
    const errors = withSectors([
      { name: "Power", technologies: ["Solar"] },
      { name: "Steel", technologies: ["Hydrogen Use"] },
      { name: "Cement", technologies: [] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/sectors/1/technologies");
  });

  it("passes a pathway with no sectors at all", () => {
    // AJV does not require `sectors`, so the check must not assume it is there.
    expect(withSectors(undefined)).toEqual([]);
  });

  it("accepts pathway-level segments the sector lists", () => {
    expect(
      withSectors([
        {
          name: "Power",
          technologies: [],
          segments: ["Power generation", "Transmission and distribution"],
        },
      ]),
    ).toEqual([]);
  });

  it("rejects a pathway-level segment belonging to another sector", () => {
    const errors = withSectors([
      { name: "Power", technologies: [], segments: ["Ironmaking"] },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/sectors/0/segments/0");
    expect(errors[0]).toContain('"Ironmaking"');
    expect(errors[0]).toContain("is not a segment of sector");
  });

  it.each(["Steel", "Aviation"])(
    "checks segments under %s, which has segments but no technology list",
    (name) => {
      // The case the Power test above cannot reach: the technology check used
      // to `return` for a sector without a technology vocabulary, and that
      // skipped the segment check entirely -- for exactly these two sectors.
      const errors = withSectors([
        { name, technologies: [], segments: ["Power generation"] },
      ]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("/sectors/0/segments/0");
      expect(errors[0]).toContain('"Power generation"');
    },
  );

  it("accepts an absent segments list — the field is optional", () => {
    expect(withSectors([{ name: "Power", technologies: [] }])).toEqual([]);
  });

  it("passes segments under a sector whose segments are undefined", () => {
    // Unlike `technologies`, which rejects this: `segments` is optional, so
    // there is no authored `[]` to fall back to, and rejecting would make the
    // field unusable for the twelve sectors the cookbook has not reached.
    expect(
      withSectors([
        { name: "Cement", technologies: [], segments: ["Power generation"] },
      ]),
    ).toEqual([]);
  });
});

describe("validateScopedEntries — dataAvailability rows (#870)", () => {
  /** A row that passes every check, for tests to vary one field of. */
  const ROW = {
    metricName: "Capacity",
    sector: "Power",
    sectorSegment: ["Power generation"],
    geography: ["South East Asia"],
    timeResolution: "1-year steps",
    dataFormat: "Tabular",
    granularity: ["Solar"],
    scopeLimitations: "Excludes off-grid generation.",
  };

  const withRows = (rows: unknown[], over: Record<string, unknown> = {}) =>
    validateScopedEntries(
      pathway({
        metric: ["Capacity", "Generation"],
        dataAvailability: { overall: null, byMetric: rows },
        ...over,
      } as unknown as Partial<PathwayMetadataV2>),
    );

  const row = (over: Record<string, unknown> = {}) => ({ ...ROW, ...over });

  it("accepts a row that satisfies every check", () => {
    expect(withRows([row()])).toEqual([]);
  });

  it("passes a pathway with no dataAvailability at all", () => {
    // Optional field: authoring is incremental, so absence is not a defect.
    expect(validateScopedEntries(pathway({}))).toEqual([]);
  });

  it("passes an empty byMetric array", () => {
    expect(withRows([])).toEqual([]);
  });

  it("rejects a sector the pathway does not declare", () => {
    const errors = withRows([row({ sector: "Cement" })]);
    expect(
      errors.some((e) => e.includes("/sector") && e.includes('"Cement"')),
    ).toBe(true);
  });

  it("rejects a geography the pathway does not cover", () => {
    const errors = withRows([row({ geography: ["Narnia"] })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/dataAvailability/byMetric/0/geography/0");
    expect(errors[0]).toContain('"Narnia"');
  });

  it("checks every member of the geography list, and indexes them", () => {
    // The cookbook types Geography coverage as Multiple, so one bad token among
    // good ones must still be caught — and named by position.
    const errors = withRows([
      row({ geography: ["South East Asia", "Narnia", "SG"] }),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/geography/1");
    expect(errors[0]).toContain('"Narnia"');
  });

  it("accepts a geography list mixing global, region and country scope", () => {
    // 'Global; Western Europe: [...]; JP: [JP]' in the cookbook's notation: one
    // metric can be projected at several levels at once. Global is legal only
    // because this pathway declares it — allowedGeographies gates it on
    // geography.global, exactly as it does for a keyFeatures entry.
    expect(
      withRows([row({ geography: ["Global", "South East Asia", "SG"] })], {
        geography: {
          global: true,
          regions: { "South East Asia": ["ID", "TH", "VN"] },
          country: { SG: ["SG"] },
        },
      }),
    ).toEqual([]);
  });

  it("accepts a metric the pathway's own `metric` list does not name", () => {
    // Deliberate: `metric` and the availability row key are two different
    // cookbook variables (register item D16), and a covered sector earns a row
    // for every metric in the extended list -- the unreported ones marked
    // `Not covered`. The old rule required the row's metric to appear in
    // `metric`, which made exactly those rows unauthorable.
    expect(
      withRows([row({ metricName: "Transmission lines" })], {
        metric: ["Capacity"],
      }),
    ).toEqual([]);
  });

  it("rejects a metric that is not the sector's, naming the value", () => {
    // Reached directly here: in production AJV rejects a non-enum metricName
    // first, and Power currently defines all five members of that enum, so this
    // path only becomes live for real data once a second sector defines metrics.
    const errors = withRows([row({ metricName: "Water Use" })], {
      metric: ["Water Use"],
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("is not a metric of sector");
    expect(errors[0]).toContain('"Water Use"');
  });

  it("accepts a metric under a sector whose metrics are undefined", () => {
    // Cement has no availability-metric list. Rejecting here would make
    // dataAvailability unauthorable for the twelve sectors the cookbook has not
    // reached, which is the blockage `UNSEGMENTED` exists to avoid.
    expect(
      withRows(
        [
          row({
            sector: "Cement",
            sectorSegment: ["No information"],
            granularity: ["Unspecified"],
          }),
        ],
        {
          sectors: [
            { name: "Power", technologies: [] },
            { name: "Cement", technologies: [] },
          ],
        },
      ),
    ).toEqual([]);
  });

  it("rejects a named segment under a sector with no segments defined", () => {
    const errors = withRows(
      [
        row({
          sector: "Cement",
          sectorSegment: ["Energy storage"],
          granularity: ["Unspecified"],
        }),
      ],
      {
        sectors: [
          { name: "Power", technologies: [] },
          { name: "Cement", technologies: [] },
        ],
      },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/sectorSegment");
    expect(errors[0]).toContain('"Energy storage"');
    // Names the one segment that is legal, and how to define the rest.
    expect(errors[0]).toContain('"No information"');
    expect(errors[0]).toContain("SECTORS_BY_KEY");
  });

  it("accepts the No information segment under any sector", () => {
    expect(withRows([row({ sectorSegment: ["No information"] })])).toEqual([]);
  });

  it("rejects granularity that is not a technology of the sector", () => {
    const errors = withRows([row({ granularity: ["Solar", "Hydrogen Use"] })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/granularity/1");
    expect(errors[0]).toContain('"Hydrogen Use"');
  });

  it("rejects granularity on a sector with no technologies defined", () => {
    const errors = withRows(
      [
        row({
          sector: "Cement",
          sectorSegment: ["No information"],
          granularity: ["Solar"],
        }),
      ],
      {
        sectors: [
          { name: "Power", technologies: [] },
          { name: "Cement", technologies: [] },
        ],
      },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("no technologies are defined");
  });

  it("accepts an emissions scope as granularity", () => {
    // Not a technology: emissions metrics break down by scope, so the
    // granularityBreakdown vocabulary is exempt from the technology check.
    expect(withRows([row({ granularity: ["Scope 1 & 2"] })])).toEqual([]);
  });

  it("accepts Unspecified granularity — the pathway need not say", () => {
    expect(withRows([row({ granularity: ["Unspecified"] })])).toEqual([]);
  });

  it.each(["geography", "granularity"])(
    "rejects a sentinel sharing the %s list with a real value",
    (field) => {
      // A sentinel stands in for the whole list. "Not covered" beside a real
      // breakdown would claim the pair is both uncovered and broken down.
      const over =
        field === "geography"
          ? { geography: ["South East Asia", "Unspecified"] }
          : { granularity: ["Solar", "Unspecified"] };
      const errors = withRows([row(over)]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`/${field}`);
      expect(errors[0]).toContain("must be its only member");
    },
  );

  it.each([
    [
      "sectorSegment",
      { sectorSegment: ["No information", "Power generation"] },
    ],
    ["granularity", { granularity: ["No information", "Solar"] }],
  ])(
    'rejects "No information" sharing the %s list with a real value',
    (field, over) => {
      // The third absence value. It is legal on these two fields, so it was
      // checked for membership -- but it is not in SENTINELS, so the
      // must-stand-alone rule never saw it.
      const errors = withRows([row(over)]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`/${field}`);
      expect(errors[0]).toContain('"No information"');
      expect(errors[0]).toContain("must be its only member");
    },
  );

  it('still rejects "No information" as a geography token', () => {
    // Why it is not simply added to SENTINELS: that list also exempts a token
    // from the geography membership check.
    const errors = withRows([row({ geography: ["No information"] })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("is not a geography this pathway declares");
  });

  it("accepts a row that is Not covered across every variable", () => {
    // The cookbook requires a row for each allowable (sector, metric) pair even
    // when the pair is uncovered, so this is a normal authored row.
    expect(
      withRows([
        row({
          sectorSegment: ["Not covered"],
          geography: ["Not covered"],
          timeResolution: "Not covered",
          dataFormat: "Not covered",
          granularity: ["Not covered"],
          scopeLimitations: "Not covered",
        }),
      ]),
    ).toEqual([]);
  });

  it("rejects Not covered mixed with authored values on one row", () => {
    // "Not covered" is a property of the (sector, metric) pair, so it cannot
    // apply to one variable and not another.
    const errors = withRows([row({ dataFormat: "Not covered" })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('mixes "Not covered"');
    expect(errors[0]).toContain('"Unspecified"');
  });

  it("accepts Unspecified across several variables at once", () => {
    // Unlike "Not covered", Unspecified is per-variable: a covered pair may be
    // documented for some variables and silent on others.
    expect(
      withRows([
        row({
          timeResolution: "Unspecified",
          granularity: ["Unspecified"],
          scopeLimitations: "Unspecified",
        }),
      ]),
    ).toEqual([]);
  });

  it("rejects two rows at the same scope", () => {
    // uniqueItems permits these: they agree on the scope and differ elsewhere,
    // so the schema sees two distinct entries. The table has one cell to render
    // them in.
    const errors = withRows([
      row(),
      row({ timeResolution: "5-year steps", granularity: ["Unspecified"] }),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/dataAvailability/byMetric/1");
    expect(errors[0]).toContain("duplicates the scope of");
    expect(errors[0]).toContain("/dataAvailability/byMetric/0");
  });

  it("treats two rows covering the same places as one scope, in any order", () => {
    // The key is the geography set, not the list: order is an authoring
    // accident, so reordering must not smuggle a duplicate row past the check.
    const errors = withRows([
      row({ geography: ["South East Asia", "SG"] }),
      row({ geography: ["SG", "South East Asia"], dataFormat: "Text" }),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("duplicates the scope of");
  });

  it.each([
    ["metric", { metricName: "Generation" }],
    ["segment", { sectorSegment: ["Energy storage"] }],
    ["geography", { geography: ["SG"] }],
    [
      "sector",
      {
        sector: "Steel",
        // Steel's own availability-metric list, not Power's -- the two sectors
        // legitimately name different metrics.
        metricName: "Scrap share",
        sectorSegment: ["No information"],
        granularity: ["Unspecified"],
      },
    ],
  ])("treats rows differing only by %s as distinct scopes", (_axis, over) => {
    expect(withRows([row(), row(over)])).toEqual([]);
  });

  it("does not confuse scopes whose parts concatenate alike", () => {
    // Guards the NUL-joined key the same way the keyFeatures test does.
    expect(
      withRows([
        row({ sectorSegment: ["Power generation"], geography: ["SG"] }),
        row({ sectorSegment: ["No information"], geography: ["SG"] }),
      ]),
    ).toEqual([]);
  });

  it("indexes each row, and checks them all", () => {
    const errors = withRows([row(), row({ geography: ["Narnia"] })]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/byMetric/1/geography");
  });

  it("reports every failing check on one row", () => {
    const errors = withRows([
      row({
        sector: "Cement",
        geography: ["Narnia"],
        dataFormat: "Not covered",
      }),
    ]);
    // undeclared sector, unresolvable geography, granularity under an undefined
    // sector, and "Not covered" mixed with authored values.
    expect(errors.length).toBeGreaterThanOrEqual(4);
    expect(errors.every((e) => e.includes("/byMetric/0"))).toBe(true);
  });
});
