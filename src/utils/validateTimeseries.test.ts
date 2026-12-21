import { describe, it, expect } from "vitest";
import {
  validateTimeseries,
  type MetadataScopeById,
} from "./validateTimeseries";
import type { PathwayMetadataV2 } from "../types/pathwayMetadata.v2";
import type { PathwayTimeseriesV2 } from "../types/pathwayTimeseries.v2";

type Row = PathwayTimeseriesV2["data"][number];

const row = (over: Partial<Row> = {}): Row => ({
  year: 2030,
  geography: "Global",
  sector: "power",
  sectorSegment: ["Power generation"],
  technology: null,
  metric: "capacity",
  value: 1,
  unit: "GW",
  ...over,
});

/**
 * AJV already guarantees the file's shape, so the document carries only what
 * the cross-file check reads — hence the cast.
 */

const timeseries = (rows: Row[], pathwayId = ["P1"]): PathwayTimeseriesV2 =>
  ({ pathwayId, data: rows }) as unknown as PathwayTimeseriesV2;

const sectors = (...names: string[]): PathwayMetadataV2["sectors"] =>
  names.map((name) => ({ name })) as PathwayMetadataV2["sectors"];

/** Metadata for the pathways a test file serves; every one covers Power. */
const scopes = (
  geographyById: Record<string, PathwayMetadataV2["geography"]>,
): MetadataScopeById =>
  new Map(
    Object.entries(geographyById).map(([id, geography]) => [
      id,
      { geography, sectors: sectors("Power") },
    ]),
  );

const metadata = scopes({
  P1: {
    global: true,
    regions: { "Southeast Asia": ["TH", "VN"] },
    country: { SG: ["SG"] },
  },
  P2: { regions: { ASEAN: ["TH", "VN"] } },
});

describe("validateTimeseries — geography", () => {
  it("accepts every geography the pathway declares", () => {
    const rows = ["Global", "Southeast Asia", "TH", "SG"].map((geography) =>
      row({ geography }),
    );
    expect(validateTimeseries(timeseries(rows), metadata)).toEqual([]);
  });

  it("rejects a region spelled differently from the metadata", () => {
    // The #945 case this schema exists to end: the label has to be the
    // publication's own, exactly as the metadata declares it.
    expect(
      validateTimeseries(
        timeseries([row({ geography: "South East Asia" })]),
        metadata,
      ),
    ).toEqual([
      '/data/0/geography "South East Asia" is not a geography pathway P1 declares',
    ]);
  });

  it("rejects Global when the pathway is not global", () => {
    expect(
      validateTimeseries(timeseries([row()], ["P2"]), metadata),
    ).toHaveLength(1);
  });

  it("requires every pathway the file serves to declare the geography", () => {
    // P1 declares Southeast Asia, P2 calls the same countries ASEAN.
    const errors = validateTimeseries(
      timeseries([row({ geography: "Southeast Asia" })], ["P1", "P2"]),
      metadata,
    );
    expect(errors).toEqual([
      '/data/0/geography "Southeast Asia" is not a geography pathway P2 declares',
    ]);
  });

  it("reports a pathway id with no metadata", () => {
    expect(
      validateTimeseries(timeseries([row()], ["P1", "GONE"]), metadata),
    ).toEqual(['/pathwayId/1 "GONE" is not the id of any pathway']);
  });

  describe("a country written by name (#998, #1071)", () => {
    it("says which code to use for a declared country", () => {
      expect(
        validateTimeseries(
          timeseries([row({ geography: "Singapore" })]),
          metadata,
        ),
      ).toEqual([
        '/data/0/geography "Singapore" is not a geography pathway P1 declares -- use "SG"',
      ]);
    });

    it("matches a region's member, ignoring case and spacing", () => {
      expect(
        validateTimeseries(
          timeseries([row({ geography: " thailand " })], ["P1", "P2"]),
          metadata,
        ),
      ).toEqual([
        '/data/0/geography " thailand " is not a geography pathway P1 declares -- use "TH"',
        '/data/0/geography " thailand " is not a geography pathway P2 declares -- use "TH"',
      ]);
    });

    it("says which code to use for a country that includes territories (#1071)", () => {
      const china = scopes({ P4: { country: { CN: ["CN", "HK", "MO"] } } });
      expect(
        validateTimeseries(
          timeseries([row({ geography: "China" })], ["P4"]),
          china,
        ),
      ).toEqual([
        '/data/0/geography "China" is not a geography pathway P4 declares -- use "CN"',
      ]);
      // A code inside the country is declared, like a region's member.
      expect(
        validateTimeseries(
          timeseries([row({ geography: "HK" })], ["P4"]),
          china,
        ),
      ).toEqual([]);
    });

    it("gives no hint for a country the pathway does not declare", () => {
      expect(
        validateTimeseries(timeseries([row({ geography: "Japan" })]), metadata),
      ).toEqual([
        '/data/0/geography "Japan" is not a geography pathway P1 declares',
      ]);
    });

    it("gives no hint for a name Intl spells differently", () => {
      // Intl's English name is "United States"; the hint is an exact match.
      const usa = scopes({ P3: { country: { US: ["US"] } } });
      expect(
        validateTimeseries(
          timeseries([row({ geography: "United States of America" })], ["P3"]),
          usa,
        ),
      ).toEqual([
        '/data/0/geography "United States of America" is not a geography pathway P3 declares',
      ]);
    });
  });

  it("reports a repeated mistake once, with a row count", () => {
    const rows = [1, 2, 3].map(() => row({ geography: "Atlantis" }));
    expect(validateTimeseries(timeseries(rows), metadata)).toEqual([
      '/data/0/geography "Atlantis" is not a geography pathway P1 declares (and 2 more rows)',
    ]);
  });
});

describe("validateTimeseries — sectorSegment", () => {
  it("accepts segments of the row's sector", () => {
    expect(
      validateTimeseries(
        timeseries([
          row({ sectorSegment: ["Power generation", "Energy storage"] }),
        ]),
        metadata,
      ),
    ).toEqual([]);
  });

  it("rejects a segment of another sector", () => {
    expect(
      validateTimeseries(
        timeseries([row({ sectorSegment: ["Ironmaking"] })]),
        metadata,
      ),
    ).toEqual([
      '/data/0/sectorSegment/0 "Ironmaking" is not a segment of Power',
    ]);
  });

  it.each(["Unspecified", "Not covered", "No information"])(
    "rejects the sentinel %s: a data row covers a known segment",
    (sentinel) => {
      expect(
        validateTimeseries(
          timeseries([
            row({ sectorSegment: [sentinel] as Row["sectorSegment"] }),
          ]),
          metadata,
        ),
      ).toHaveLength(1);
    },
  );

  it("rejects any segment on a sector with none defined", () => {
    expect(
      validateTimeseries(
        timeseries([
          row({ sector: "buildings", sectorSegment: ["Power generation"] }),
        ]),
        metadata,
      ),
    ).toContain(
      '/data/0/sectorSegment/0 sector "buildings" has no segments defined, so it cannot carry "Power generation"',
    );
  });
});

describe("validateTimeseries — sector, metric and technology (#1118)", () => {
  // ACE-ATS-2024's shape: Buildings, Power and Other, but not Steel.
  const ace = new Map([
    [
      "ACE",
      {
        geography: { global: true },
        sectors: sectors("Buildings", "Power", "Other"),
      },
    ],
    ["STEEL", { geography: { global: true }, sectors: sectors("Steel") }],
  ]) as MetadataScopeById;

  it("accepts a Power row with a Power metric and technology", () => {
    expect(
      validateTimeseries(
        timeseries([row({ technology: "solar" })], ["ACE"]),
        ace,
      ),
    ).toEqual([]);
  });

  it("rejects the issue's Steel row: undeclared sector, and no Steel metrics", () => {
    const steel = row({
      sector: "steel",
      metric: "capacity",
      sectorSegment: ["Steelmaking"] as Row["sectorSegment"],
    });
    expect(validateTimeseries(timeseries([steel], ["ACE"]), ace)).toEqual([
      '/data/0/sector sector "steel" (Steel) is not a sector pathway ACE declares',
      '/data/0/metric "capacity" is not a metric the taxonomy defines for Steel',
    ]);
  });

  it("rejects a Steel row even when the pathway declares Steel: the build cannot publish it", () => {
    const steel = row({
      sector: "steel",
      sectorSegment: ["Steelmaking"] as Row["sectorSegment"],
    });
    expect(validateTimeseries(timeseries([steel], ["STEEL"]), ace)).toEqual([
      '/data/0/metric "capacity" is not a metric the taxonomy defines for Steel',
    ]);
  });

  it("requires every pathway the file serves to declare the sector", () => {
    expect(
      validateTimeseries(timeseries([row()], ["ACE", "STEEL"]), ace),
    ).toEqual([
      '/data/0/sector sector "power" (Power) is not a sector pathway STEEL declares',
    ]);
  });

  it("rejects a sector with no timeseries taxonomy at all", () => {
    expect(
      validateTimeseries(
        timeseries([row({ sector: "buildings", sectorSegment: [] })], ["ACE"]),
        ace,
      ),
    ).toEqual([
      '/data/0/sector sector "buildings" has no timeseries taxonomy, so its rows cannot be published',
    ]);
  });

  it("rejects a technology the sector does not define", () => {
    expect(
      validateTimeseries(
        timeseries(
          [row({ technology: "electricVehicles" as Row["technology"] })],
          ["ACE"],
        ),
        ace,
      ),
    ).toEqual([
      '/data/0/technology "electricVehicles" is not a technology the taxonomy defines for Power',
    ]);
  });

  it("accepts a null technology, as emissions rows carry", () => {
    expect(
      validateTimeseries(
        timeseries(
          [row({ metric: "absoluteEmissions", unit: "MtCO2e" })],
          ["ACE"],
        ),
        ace,
      ),
    ).toEqual([]);
  });

  it("tolerates a malformed geography in schema-invalid metadata", () => {
    const broken = new Map([
      [
        "BAD",
        {
          geography: { regions: { Somewhere: ["not-a-code", 7] } },
          sectors: sectors("Power"),
        },
      ],
    ]) as unknown as MetadataScopeById;
    expect(
      validateTimeseries(
        timeseries([row({ geography: "Somewhere" })], ["BAD"]),
        broken,
      ),
    ).toEqual([]);
  });

  it("tolerates metadata whose sectors are malformed, treating it as declaring none", () => {
    const broken = new Map([
      ["BAD", { geography: { global: true }, sectors: "Power" }],
    ]) as unknown as MetadataScopeById;
    expect(validateTimeseries(timeseries([row()], ["BAD"]), broken)).toEqual([
      '/data/0/sector sector "power" (Power) is not a sector pathway BAD declares',
    ]);
  });

  it("reports a repeated mistake once, with a row count", () => {
    const rows = [1, 2, 3].map((n) =>
      row({
        year: 2030 + n,
        sector: "steel",
        sectorSegment: ["Steelmaking"] as Row["sectorSegment"],
      }),
    );
    expect(validateTimeseries(timeseries(rows, ["STEEL"]), ace)).toEqual([
      '/data/0/metric "capacity" is not a metric the taxonomy defines for Steel (and 2 more rows)',
    ]);
  });
});
