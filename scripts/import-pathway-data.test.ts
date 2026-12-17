import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  Report,
  matchEnum,
  normalizeSector,
  splitList,
  ensurePeriod,
  isAbsent,
  resolveGeography,
  buildGeography,
  parseSegments,
  parseCoverage,
  parseGranularity,
  buildDataAvailability,
  buildKeyFeatures,
  charCount,
  withinLimit,
  buildCoreDrivers,
  buildDependencies,
  buildDoc,
  parseSectorGroups,
  readSheet,
  allowedGeographies,
  pickCoreDriversRow,
  validateBuiltDocs,
  reportLosses,
  summaryLine,
  parseImportStatus,
  parsePathwayName,
  buildPublication,
  planPathways,
  readSite,
  parseOptions,
  folderFor,
  slugify,
  type Sheets,
  type SitePathway,
} from "./import-pathway-data.ts";

type Row = Record<string, string>;
type Json = Record<string, unknown>;

/** A publication block, as buildPublication builds it. */
const PUBLICATION = {
  title: { full: "World Energy Outlook 2025" },
  publisher: { full: "International Energy Agency", short: "IEA" },
  year: 2025,
  links: [
    {
      description: "Report",
      url: "https://www.iea.org/reports/world-energy-outlook-2025",
    },
  ],
};

/** A pathway with no sub-sheet rows. */
const EMPTY_SUB = {
  keyFeatures: [],
  coreDrivers: undefined,
  dependencies: [],
  dataAvailability: [],
};

describe("readSheet: cells with no text to import (#1112)", () => {
  /** A one-header-row sheet: a Name column and a Policy column, one data row. */
  const sheetWith = (policy: ExcelJS.CellValue) => {
    const ws = new ExcelJS.Workbook().addWorksheet("pathway_core_drivers");
    ws.addRow(["Name", "Policy"]);
    ws.addRow(["Scenario (S)", null]);
    ws.getCell("B2").value = policy;
    return ws;
  };
  const read = (policy: ExcelJS.CellValue) => {
    const report = new Report();
    const rows = readSheet(sheetWith(policy), 1, report);
    return { rows, errors: report.errors };
  };

  it.each([
    ["directly", { error: "#N/A" }, "#N/A"],
    [
      "as a formula's cached result",
      { formula: "VLOOKUP(A2,X!A:B,2,0)", result: { error: "#REF!" } },
      "#REF!",
    ],
  ])(
    "makes an Excel error held %s an authoring error naming the cell",
    (_how, value, code) => {
      const { rows, errors } = read(value as ExcelJS.CellValue);
      expect(errors).toEqual([
        `pathway_core_drivers!B2 (column "Policy"): Excel error ${code} -- fix the cell in the workbook`,
      ]);
      // Read as blank, never as "[object Object]".
      expect(rows).toEqual([{ Name: "Scenario (S)", Policy: "" }]);
    },
  );

  it("makes an unknown value shape an authoring error too", () => {
    const { rows, errors } = read({
      mystery: 1,
    } as unknown as ExcelJS.CellValue);
    expect(errors).toEqual([
      'pathway_core_drivers!B2 (column "Policy"): unreadable cell value {"mystery":1} -- fix the cell in the workbook',
    ]);
    expect(rows[0].Policy).toBe("");
  });

  it("reads the cell shapes it knows, with no error", () => {
    for (const [value, text] of [
      ["  Carbon price  ", "Carbon price"],
      [2050, "2050"],
      [{ richText: [{ text: "Carbon " }, { text: "price" }] }, "Carbon price"],
      [{ text: "IEA", hyperlink: "https://iea.org" }, "IEA"],
      [
        {
          text: { richText: [{ text: "styled " }, { text: "link" }] },
          hyperlink: "https://iea.org",
        },
        "styled link",
      ],
      [{ formula: "A1", result: "Computed" }, "Computed"],
      [{ formula: "A1" }, ""],
    ] as const) {
      const { rows, errors } = read(value as unknown as ExcelJS.CellValue);
      expect(errors, JSON.stringify(value)).toEqual([]);
      expect(rows[0].Policy, JSON.stringify(value)).toBe(text);
    }
  });

  it("names a header cell that holds an error", () => {
    const ws = new ExcelJS.Workbook().addWorksheet("pathway_metadata");
    ws.addRow(["Name", null]);
    ws.getCell("B1").value = { error: "#NAME?" };
    ws.addRow(["Scenario (S)", "x"]);
    const report = new Report();
    readSheet(ws, 1, report);
    expect(report.errors).toEqual([
      "pathway_metadata!B1 (header): Excel error #NAME? -- fix the cell in the workbook",
    ]);
  });
});

describe("value normalization", () => {
  it("matches enums case-insensitively and fixes the 'Signifcant' typo", () => {
    const demand = ["Significant decrease", "Low or no change"];
    expect(matchEnum("Signifcant Decrease", demand)).toBe(
      "Significant decrease",
    );
    expect(matchEnum("carbon price", ["Carbon price"])).toBe("Carbon price");
    expect(matchEnum("nonsense", demand)).toBeNull();
  });
  it("treats only NULL / n/a / blank as absent", () => {
    expect(isAbsent("NULL")).toBe(true);
    expect(isAbsent("n/a")).toBe(true);
    expect(isAbsent("")).toBe(true);
    expect(isAbsent("   ")).toBe(true);
    expect(isAbsent("No information")).toBe(false);
  });

  it("does not treat the scope sentinel as absent", () => {
    // Cookbook decision 0023 made it an authored value, and #858 added it to
    // the schema. It used to be swallowed here, which discarded the very
    // distinction it exists to draw: an explicit value terminates #869's
    // fallback chain where an absent entry keeps broadening.
    expect(isAbsent("Not applicable at this scope level")).toBe(false);
  });

  it("does not treat 0023's measure-level Not Applicable as absent either", () => {
    // It means something only at a forbidden pair, where buildKeyFeatures
    // drops it; anywhere else it must reach the off-enum report.
    expect(isAbsent("Not Applicable")).toBe(false);
  });

  it("reports a pre-0023 spelling rather than hiding it", () => {
    // Not absent, and not an enum member either, so it lands in the importer's
    // badValues report -- which is what names the cells still to correct in the
    // workbook. Previously it disappeared silently.
    for (const retired of [
      "Not available at this scope",
      "Not applicable at that scope level",
    ]) {
      expect(isAbsent(retired)).toBe(false);
      expect(matchEnum(retired, ["Not applicable at this scope level"])).toBe(
        null,
      );
    }
  });
  it("ensures a trailing period and splits mixed-delimiter lists", () => {
    expect(ensurePeriod("foo")).toBe("foo.");
    expect(ensurePeriod("foo.")).toBe("foo.");
    expect(splitList("Carbon price; Subsidies, performance standards")).toEqual(
      ["Carbon price", "Subsidies", "performance standards"],
    );
    expect(normalizeSector("power")).toBe("Power");
    expect(normalizeSector("nope")).toBeNull();
  });
});

describe("buildGeography", () => {
  it("parses the Regions cell, dropping non-ISO codes", () => {
    const report = new Report();
    const geo = buildGeography(
      "Global; Africa: [DZ, EG, XK]; PH",
      report,
      "TEST",
    );
    expect(geo?.global).toBe(true);
    expect(geo?.regions?.Africa).toEqual(["DZ", "EG"]); // XK dropped
    expect(geo?.country).toEqual({ PH: ["PH"] });
    expect(report.lines.some((l) => l.includes("XK"))).toBe(true);
  });
  it("reports a malformed member token instead of dropping it silently", () => {
    const report = new Report();
    const geo = buildGeography("Africa: [KE, ZA, XYZ, ]", report, "T");
    expect(geo?.regions?.Africa).toEqual(["KE", "ZA"]);
    expect(report.losses).toEqual([
      'T: geography region "Africa" dropped non-ISO code(s) {XYZ}',
    ]);
  });
  it("resolves geography tokens against declared coverage, ignoring punctuation", () => {
    const allowed = new Set(["Rest Sub-Saharan Africa", "TH", "Global"]);
    expect(resolveGeography("Rest Sub Saharan Africa", allowed)).toBe(
      "Rest Sub-Saharan Africa",
    );
    expect(resolveGeography("th", allowed)).toBe("TH");
    expect(resolveGeography("EFTA", allowed)).toBeNull();
  });
  it("resolves a declared country written by name or alpha-3 to its ISO2 key (#1128 I13)", () => {
    const allowed = new Set(["Asia", "CN", "VN", "US", "across regions"]);
    expect(resolveGeography("China", allowed)).toBe("CN");
    expect(resolveGeography(" vietnam ", allowed)).toBe("VN");
    expect(resolveGeography("USA", allowed)).toBe("US");
    // Only countries the pathway declares: India is a country, but not here.
    expect(resolveGeography("India", allowed)).toBeNull();
    // A declared key still wins over a name lookup.
    expect(resolveGeography("Asia", allowed)).toBe("Asia");
  });
  it("keeps a key-feature row whose scope names a declared country (#1128 I13)", () => {
    const report = new Report();
    const kf = buildKeyFeatures(
      [
        {
          "Key features sector scope": "Power",
          "Key features regional scope": "China",
          "Emissions trajectory": "Moderate decrease",
        },
      ],
      new Set(["Power"]),
      allowedGeographies({ country: { CN: ["CN"] } }),
      report,
      "T",
    );
    expect(kf.emissionsTrajectory).toEqual([
      { sector: "Power", geography: "CN", value: "Moderate decrease" },
    ]);
    expect(report.lines.join("\n")).not.toContain("unresolved geographies");
  });
  it("reads `LA: [LA]` as the country it is, not a region named after it", () => {
    // The cookbook's mandated notation for an individually projected country.
    const geo = buildGeography("LA: [LA]", new Report(), "TEST");
    expect(geo?.country).toEqual({ LA: ["LA"] });
    expect(geo?.regions).toBeUndefined();
    // A real region stays a region, and so does one labelled with a
    // two-letter string that is not an assigned code (JRC's EU).
    const multi = buildGeography(
      "ASEAN: [TH, VN]; EU: [FR, DE]",
      new Report(),
      "T",
    );
    expect(Object.keys(multi?.regions ?? {})).toEqual(["ASEAN", "EU"]);
    expect(multi?.country).toBeUndefined();
  });
});

describe("a country is keyed by its code (#998, #1071)", () => {
  const parse = (cell: string) => {
    const report = new Report();
    const geo = buildGeography(cell, report, "T");
    return { geo, errors: report.errors, report };
  };

  it("reads a code with several members as a country that includes them", () => {
    const { geo, errors } = parse("Global; CN: [CN, HK, MO]; US: [PR, US, VI]");
    expect(errors).toEqual([]);
    expect(geo).toEqual({
      global: true,
      country: { CN: ["CN", "HK", "MO"], US: ["PR", "US", "VI"] },
    });
  });

  it("refuses a one-member region named for its country, telling the sheet to write the code", () => {
    const { geo, errors } = parse(
      "Global; Japan: [JP]; TH: [TH]; Asia: [CN, JP]",
    );
    expect(errors).toEqual([
      'T: "Japan" is the country JP -- a country is keyed by its code, so write ' +
        'JP: [JP] in the Regions cell and JP in every scope that says "Japan"',
    ]);
    // The rest of the cell still parses, so every other problem is reported
    // in the same run; the error alone keeps anything from being written.
    expect(geo?.country).toEqual({ TH: ["TH"] });
    expect(Object.keys(geo?.regions ?? {})).toEqual(["Asia"]);
  });

  it("refuses a country with territories written under its name", () => {
    expect(parse("China: [CN, HK]").errors).toEqual([
      'T: "China" is the country CN -- a country is keyed by its code, so write ' +
        'CN: [CN, HK] in the Regions cell and CN in every scope that says "China"',
    ]);
  });

  it("refuses a country written as its alpha-3 code", () => {
    expect(parse("USA: [PR, US, VI]").errors).toEqual([
      'T: "USA" is the country US -- a country is keyed by its code, so write ' +
        'US: [PR, US, VI] in the Regions cell and US in every scope that says "USA"',
    ]);
  });

  it("counts members after non-ISO codes are dropped", () => {
    expect(parse("Japan: [JP, XK]").errors).toEqual([
      'T: "Japan" is the country JP -- a country is keyed by its code, so write ' +
        'JP: [JP] in the Regions cell and JP in every scope that says "Japan"',
    ]);
  });

  it("refuses a country that does not list its own code", () => {
    expect(parse("CN: [HK, MO]").errors).toEqual([
      "T: country CN lists [HK, MO] but not CN itself -- a country is keyed by " +
        "its own code, so add CN, or key it by the country it is",
    ]);
  });

  it("refuses one country listed twice with different codes", () => {
    expect(parse("CN; CN: [CN, HK]").errors).toEqual([
      "T: country CN is listed twice, as [CN] and [CN, HK] -- list it once, " +
        "with every code it includes",
    ]);
  });

  it("refuses a code that two countries include", () => {
    expect(parse("CN: [CN, HK]; HK").errors).toEqual([
      "T: HK is in both country CN and country HK -- a code belongs to at most one country",
    ]);
  });

  it("allows a code in a country and in a region", () => {
    const { geo, errors } = parse("CN: [CN, HK]; Asia: [CN, HK, JP]");
    expect(errors).toEqual([]);
    expect(geo?.regions).toEqual({ Asia: ["CN", "HK", "JP"] });
  });

  it("lists a country once when it is written bare and as `JP: [JP]`", () => {
    const { geo, errors, report } = parse("JP; JP: [JP]; jp: [JP]");
    expect(errors).toEqual([]);
    expect(geo?.country).toEqual({ JP: ["JP"] });
    expect(report.lines).toContain(
      "  - T: geography lists {JP} more than once; kept once",
    );
  });

  describe("a region with no member countries", () => {
    const errorsFor = (cell: string) => {
      const report = new Report();
      const geo = buildGeography(cell, report, "T");
      return { errors: report.errors, geo };
    };

    it("is an import error, written bare or with an empty list", () => {
      for (const cell of [
        "Global; Atlantic Basin",
        "Global; Atlantic Basin: []",
      ])
        expect(errorsFor(cell).errors).toEqual([
          'T: region "Atlantic Basin" has no member countries -- list its ISO codes in the Regions cell, or remove it',
        ]);
    });

    it("is an import error when every listed code is dropped, naming them", () => {
      expect(errorsFor("Kosovo: [XK]").errors).toEqual([
        'T: region "Kosovo" has no member countries (its only code(s) {XK} are not ISO-3166) -- list its ISO codes in the Regions cell, or remove it',
      ]);
    });

    it("leaves regions with members, countries and the global flag alone", () => {
      const { errors, geo } = errorsFor(
        "Global; ASEAN: [TH, VN]; JP: [JP]; PH",
      );
      expect(errors).toEqual([]);
      expect(geo).toEqual({
        global: true,
        regions: { ASEAN: ["TH", "VN"] },
        country: { JP: ["JP"], PH: ["PH"] },
      });
    });
  });
});

describe("buildKeyFeatures", () => {
  const SECTORS = new Set(["Power", "Buildings"]);
  const GEOS = new Set(["across regions", "TH", "VN"]);
  const row = (sector: string, geography: string, electrification: string) => ({
    "Key features sector scope": sector,
    "Key features regional scope": geography,
    "Emissions trajectory": "Moderate decrease",
    "Electrification": electrification,
  });

  it.each(["No information", "Moderate increase"])(
    "refuses an Electrification cell on a Power row holding %s",
    (value) => {
      const report = new Report();
      const kf = buildKeyFeatures(
        [row("Power", "TH", value), row("Power", "VN", value)],
        SECTORS,
        GEOS,
        report,
        "T",
      );
      // One error naming both rows, not one per cell.
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0]).toContain(
        "T: Electrification cannot apply to the Power sector",
      );
      expect(report.errors[0]).toContain("{TH, VN}");
      expect(kf.electrification).toEqual([]);
      // The rest of the row still imports.
      expect(kf.emissionsTrajectory).toHaveLength(2);
    },
  );

  it.each(["", "Not Applicable", " not applicable "])(
    "accepts and drops an Electrification cell on a Power row holding %j",
    (value) => {
      const report = new Report();
      const kf = buildKeyFeatures(
        [row("Power", "TH", value)],
        SECTORS,
        GEOS,
        report,
        "T",
      );
      expect(report.errors).toEqual([]);
      expect(report.lines).toEqual([]);
      expect(kf.electrification).toEqual([]);
    },
  );

  it("still reports Not Applicable off-enum away from a forbidden pair", () => {
    const report = new Report();
    const kf = buildKeyFeatures(
      [row("Buildings", "TH", "Not Applicable")],
      SECTORS,
      GEOS,
      report,
      "T",
    );
    expect(report.errors).toEqual([]);
    expect(report.lines.join("\n")).toContain("off-enum value(s) dropped");
    expect(kf.electrification).toEqual([]);
  });

  it("imports Electrification for other sectors and across sectors", () => {
    const report = new Report();
    const kf = buildKeyFeatures(
      [
        row("Buildings", "TH", "Minor increase"),
        row("across sectors", "across regions", "Moderate increase"),
      ],
      SECTORS,
      GEOS,
      report,
      "T",
    );
    expect(report.errors).toEqual([]);
    expect(kf.electrification).toHaveLength(2);
  });

  describe("two rows at one scope (#1114)", () => {
    const at = (geography: string, cells: Record<string, string>) => ({
      "Key features sector scope": "Power",
      "Key features regional scope": geography,
      ...cells,
    });
    const build = (rows: Record<string, string>[]) => {
      const report = new Report();
      const kf = buildKeyFeatures(rows, SECTORS, GEOS, report, "T");
      return { kf, report };
    };

    it("refuses different values, naming field, scope and both values", () => {
      const { report } = build([
        at("TH", { "Emissions trajectory": "Moderate decrease" }),
        at("TH", { "Emissions trajectory": "Significant decrease" }),
      ]);
      expect(report.errors).toEqual([
        'T/keyFeatures.emissionsTrajectory: rows at sector "Power", geography' +
          ' "TH" give different values {"Moderate decrease" vs "Significant decrease"}' +
          " -- one scope takes one value; fix or remove the extra row(s)",
      ]);
    });

    it("names every distinct value once, in one error per field and scope", () => {
      const { report } = build([
        at("TH", { "Emissions trajectory": "Moderate decrease" }),
        at("TH", { "Emissions trajectory": "Minor decrease" }),
        at("TH", { "Emissions trajectory": "Moderate decrease" }),
        at("TH", { "Emissions trajectory": "Significant decrease" }),
      ]);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0]).toContain(
        '{"Moderate decrease" vs "Minor decrease" vs "Significant decrease"}',
      );
    });

    it("refuses list values that differ, but not the same list reordered", () => {
      const differ = build([
        at("TH", { "Policy types": "Carbon price; Subsidies" }),
        at("TH", { "Policy types": "Carbon price" }),
      ]);
      expect(differ.report.errors[0]).toContain(
        "{[Carbon price, Subsidies] vs [Carbon price]}",
      );

      const reordered = build([
        at("TH", { "Policy types": "Carbon price; Subsidies" }),
        at("TH", { "Policy types": "Subsidies, Carbon price" }),
      ]);
      expect(reordered.report.errors).toEqual([]);
      expect(reordered.kf.policyTypes).toHaveLength(1);
    });

    it("collapses the same value twice, and says so", () => {
      const { kf, report } = build([
        at("TH", { "Emissions trajectory": "Moderate decrease" }),
        at("TH", { "Emissions trajectory": "moderate decrease" }),
      ]);
      expect(report.errors).toEqual([]);
      expect(kf.emissionsTrajectory).toHaveLength(1);
      expect(report.lines.join("\n")).toContain(
        "1 identical duplicate-scope value(s) collapsed",
      );
    });

    it("leaves other scopes and fields of the same rows alone", () => {
      const { kf, report } = build([
        at("TH", {
          "Emissions trajectory": "Moderate decrease",
          "Policy types": "Carbon price",
        }),
        at("TH", { "Emissions trajectory": "Minor decrease" }),
        at("VN", { "Emissions trajectory": "Minor decrease" }),
      ]);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0]).toContain('geography "TH"');
      expect(kf.policyTypes).toHaveLength(1);
      expect(kf.emissionsTrajectory.map((e) => e.geography)).toContain("VN");
    });
  });
});

describe("not applicable in core drivers and dependencies (#1105)", () => {
  const SPELLINGS = [
    "not applicable",
    "Not applicable.",
    " NOT APPLICABLE ",
    "Not Applicable",
    "Not applicable at this scope level",
    "not applicable at this scope level.",
  ];

  it.each(SPELLINGS)("reads core driver %j as null, silently", (value) => {
    const report = new Report();
    const drivers = buildCoreDrivers(
      { "Policy": value, "Technology costs": "Falling solar costs" },
      report,
      "T",
    );
    expect(drivers.policies).toBeNull();
    expect(drivers.technologyCosts).toBe("Falling solar costs.");
    expect(report.lines).toEqual([]);
    expect(report.errors).toEqual([]);
  });

  it.each(SPELLINGS)("writes no dependency row for %j, silently", (value) => {
    const report = new Report();
    const deps = buildDependencies(
      [
        {
          "Sector": "Power",
          "Technology": value,
          "Technology_Evidence type": "Anecdotal",
          "Policy Strategy": "Feed-in tariffs",
          "Policy Strategy_Evidence type": "Qualitative",
        },
      ],
      new Set(["Power"]),
      report,
      "T",
    );
    expect(deps.map((d) => d.dependency_name)).toEqual(["Policy strategy"]);
    expect(report.lines).toEqual([]);
    expect(report.errors).toEqual([]);
  });

  it("drops longer not-applicable prose too, but names the text in a note", () => {
    const report = new Report();
    const drivers = buildCoreDrivers(
      { Policy: "Not applicable: no policy modelled" },
      report,
      "T",
    );
    const deps = buildDependencies(
      [{ Sector: "Power", Technology: "Not applicable, see notes" }],
      new Set(["Power"]),
      report,
      "T",
    );
    expect(drivers.policies).toBeNull();
    expect(deps).toEqual([]);
    expect(report.lines.join("\n")).toContain(
      'T/coreDrivers.policies: "Not applicable: no policy modelled" read as not applicable',
    );
    expect(report.lines.join("\n")).toContain(
      'T/dependencies "Technology" (Power): "Not applicable, see notes" read as not applicable',
    );
  });

  it("keeps prose that merely mentions not applicable later on", () => {
    const report = new Report();
    const drivers = buildCoreDrivers(
      { Policy: "Carbon pricing; subsidies are not applicable" },
      report,
      "T",
    );
    expect(drivers.policies).toBe(
      "Carbon pricing; subsidies are not applicable.",
    );
  });

  it("leaves key features' scope sentinel alone", () => {
    // Key features still use the narrow isAbsent: 0023's sentinel is an
    // authored value there.
    expect(isAbsent("Not applicable at this scope level")).toBe(false);
    const report = new Report();
    const kf = buildKeyFeatures(
      [
        {
          "Key features sector scope": "Power",
          "Key features regional scope": "TH",
          "Policy types": "Not applicable at this scope level",
        },
      ],
      new Set(["Power"]),
      new Set(["TH"]),
      report,
      "T",
    );
    expect(kf.policyTypes).toEqual([
      expect.objectContaining({
        value: ["Not applicable at this scope level"],
      }),
    ]);
  });
});

describe("more than one core_drivers row (#1128 I10)", () => {
  const row = (cells: Record<string, string>) => ({
    "Name of Pathway": "Scenario (S)",
    "Policy": "Carbon pricing",
    "Technology costs": "Falling solar costs",
    ...cells,
  });

  it("takes a single row, or none, without a word", () => {
    const report = new Report();
    expect(pickCoreDriversRow([row({})], report, "K")).toEqual(row({}));
    expect(pickCoreDriversRow([], report, "K")).toBeUndefined();
    expect(report.lines).toEqual([]);
    expect(report.errors).toEqual([]);
  });

  it("reads identical repeats once, and says so", () => {
    const report = new Report();
    const picked = pickCoreDriversRow(
      [row({}), row({ Policy: " Carbon pricing " }), row({})],
      report,
      "K",
    );
    expect(picked).toEqual(row({}));
    expect(report.lines).toEqual([
      "  - K: 3 identical core_drivers rows -- read once",
    ]);
    expect(report.errors).toEqual([]);
  });

  it("refuses rows that disagree, naming the columns", () => {
    const report = new Report();
    pickCoreDriversRow(
      [
        row({}),
        row({ Policy: "Subsidies" }),
        row({ "Technology costs": "", "Behavioral shifts": "Less driving" }),
      ],
      report,
      "K",
    );
    expect(report.errors).toEqual([
      "K: 3 core_drivers rows disagree on Policy, Technology costs, Behavioral shifts -- " +
        "a pathway takes one core_drivers row; merge them in the workbook",
    ]);
  });

  it("ignores columns that are not drivers", () => {
    const report = new Report();
    pickCoreDriversRow(
      [row({}), row({ "Name of Pathway": "Scenario (S) " })],
      report,
      "K",
    );
    expect(report.errors).toEqual([]);
  });
});

describe("dependency evidence type (#1128 I8)", () => {
  const build = (evidence: Record<string, string>) => {
    const report = new Report();
    const deps = buildDependencies(
      [
        {
          "Sector": "Power",
          "Technology": "Cheap batteries",
          "Policy Strategy": "Feed-in tariffs",
          ...evidence,
        },
      ],
      new Set(["Power"]),
      report,
      "T",
    );
    return { deps, report };
  };

  it("takes a valid evidence type, ignoring case, with no note", () => {
    const { deps, report } = build({
      "Technology_Evidence type": "anecdotal",
      "Policy Strategy_Evidence type": "Quantitative",
    });
    expect(deps.map((d) => d.evidence_type)).toEqual([
      "Quantitative",
      "Anecdotal",
    ]);
    expect(report.lines).toEqual([]);
    expect(report.errors).toEqual([]);
  });

  it("reads a blank evidence type as No evidence, and lists the rows", () => {
    const { deps, report } = build({
      "Policy Strategy_Evidence type": "Qualitative",
    });
    expect(deps.find((d) => d.dependency_name === "Technology")).toMatchObject({
      evidence_type: "No evidence",
    });
    expect(report.lines).toEqual([
      '  - T/dependencies: blank evidence type read as "No evidence" for Technology (Power)',
    ]);
    expect(report.errors).toEqual([]);
  });

  it("refuses a mistyped evidence type instead of recording No evidence", () => {
    const { deps, report } = build({
      "Technology_Evidence type": "Anecdotl",
      "Policy Strategy_Evidence type": "Qualitative",
    });
    expect(report.errors).toEqual([
      'T/dependencies "Technology" (Power): evidence type "Anecdotl" is not one of ' +
        "Quantitative, Qualitative, Anecdotal, No evidence -- fix the cell in the workbook",
    ]);
    expect(deps.map((d) => d.dependency_name)).toEqual(["Policy strategy"]);
  });
});

describe("data-availability cell parsing", () => {
  it("unwraps `Sector: [..]` and splits segments on ; or ,", () => {
    const bad = new Set<string>();
    expect(
      parseSegments("Power: [Power generation, Energy storage]", "Power", bad),
    ).toEqual(["Power generation", "Energy storage"]);
    expect(
      parseSegments("power generation; Energy Storage", "Power", bad),
    ).toEqual(["Power generation", "Energy storage"]);
    expect(
      parseSegments("Power generation / Energy storage", "Power", bad),
    ).toEqual(["Power generation", "Energy storage"]);
    expect(bad.size).toBe(0);
  });
  it("takes the label of `Label: [members]` coverage and normalises sentinel case", () => {
    const allowed = new Set(["SG", "ASEAN"]);
    const bad = new Set<string>();
    expect(parseCoverage("SG: [SG]", allowed, bad)).toEqual(["SG"]);
    expect(parseCoverage("Not Covered", allowed, bad)).toEqual(["Not covered"]);
    expect(parseCoverage("ASEAN; Atlantis", allowed, bad)).toEqual(["ASEAN"]);
    expect([...bad]).toEqual(['geography:"Atlantis"']);
  });
  it("does not split granularity values that contain commas", () => {
    const bad = new Set<string>();
    expect(parseGranularity("Capital costs, O&M, etc.", bad)).toEqual([
      "Capital costs, O&M, etc.",
    ]);
    expect(parseGranularity("Coal / Oil / Gas", bad)).toEqual([
      "Coal",
      "Oil",
      "Gas",
    ]);
    // A comma list is split only when every part is a known value.
    expect(parseGranularity("Coal, Solar", bad)).toEqual(["Coal", "Solar"]);
    expect(bad.size).toBe(0);
    parseGranularity("Coal, Moonbeams", bad);
    expect([...bad]).toEqual(['granularity:"Coal, Moonbeams"']);
  });
});

describe("buildDataAvailability", () => {
  const row = (over: Record<string, string> = {}) => ({
    "Sector": "Power",
    "Metric": "Capacity",
    "Sector segment": "Power generation",
    "Granularity": "Coal; Solar",
    "Scope limitations": "Grid-connected only.",
    "Geography coverage": "TH",
    "Time resolution": "5-year steps",
    "Data Format": "Tabular",
    ...over,
  });
  const build = (rows: Record<string, string>[], sectors = ["Power"]) => {
    const report = new Report();
    const out = buildDataAvailability(
      rows,
      new Set(sectors),
      new Set(["TH"]),
      report,
      "T",
    );
    return {
      out,
      notes: report.lines.join("\n"),
      errors: report.errors.join("\n"),
    };
  };

  it("emits a complete row with schema-cased values", () => {
    const { out } = build([row({ Metric: "absolute emissions" })]);
    expect(out?.overall).toBeNull();
    expect(out?.byMetric).toEqual([
      {
        metricName: "Absolute Emissions",
        sector: "Power",
        sectorSegment: ["Power generation"],
        geography: ["TH"],
        timeResolution: "5-year steps",
        dataFormat: "Tabular",
        granularity: ["Coal", "Solar"],
        scopeLimitations: "Grid-connected only.",
      },
    ]);
  });
  it("matches the metric against the row's own sector first", () => {
    // Power spells it "Absolute Emissions", Steel "Absolute emissions"; a flat
    // case-insensitive match would hand Steel the Power spelling.
    const { out } = build(
      [
        row({
          Sector: "Steel",
          Metric: "Absolute Emissions",
          Granularity: "Scope 1",
        }),
      ],
      ["Steel"],
    );
    expect(out?.byMetric[0].metricName).toBe("Absolute emissions");
  });
  it("reports a row with no Data Format as an error rather than inventing one", () => {
    const { out, errors } = build([
      row(),
      row({ "Metric": "Generation", "Data Format": "" }),
    ]);
    expect(out?.byMetric.map((r) => r.metricName)).toEqual(["Capacity"]);
    expect(errors).toContain(
      "T/dataAvailability Power Generation: blank or unrecognised data format",
    );
  });
  it("reports a row that is Not covered on some variables only as an error", () => {
    const { out, errors } = build([row({ "Data Format": "Not covered" })]);
    expect(out).toBeNull();
    expect(errors).toContain('"Not covered" on data format only');
  });
  it("keeps a row that is Not covered on every variable", () => {
    const nc = "Not covered";
    const { out, errors } = build([
      row({
        "Sector segment": nc,
        "Granularity": nc,
        "Scope limitations": nc,
        "Geography coverage": "Not Covered",
        "Time resolution": nc,
        "Data Format": nc,
      }),
    ]);
    expect(out?.byMetric).toHaveLength(1);
    expect(errors).toBe("");
  });
  it("accepts the workbook's lowercase Data format header", () => {
    const lowerCaseHeaderRow = row();
    delete lowerCaseHeaderRow["Data Format"];
    lowerCaseHeaderRow["Data format"] = "Tabular";
    const { out, errors } = build([lowerCaseHeaderRow]);
    expect(out?.byMetric).toHaveLength(1);
    expect(errors).toBe("");
  });
  it("returns null when the sheet has no rows for the pathway", () => {
    expect(build([]).out).toBeNull();
  });
  it("emits rows in the cookbook's metric order, not the sheet's", () => {
    // An alphabetised sheet (as CER's arrived) must not alphabetise the table.
    const { out } = build(
      [
        "Absolute Emissions",
        "Capacity",
        "Emissions intensity",
        "Generation",
      ].map((Metric) => row({ Metric })),
    );
    expect(out?.byMetric.map((r) => r.metricName)).toEqual([
      "Emissions intensity",
      "Absolute Emissions",
      "Capacity",
      "Generation",
    ]);
  });
  it("groups rows by sector in taxonomy order", () => {
    const steel = (Metric: string) =>
      row({ "Sector": "Steel", Metric, "Sector segment": "Steelmaking" });
    const { out } = build(
      [
        steel("Asset lifetime"),
        row({ Metric: "Capacity" }),
        steel("Emissions intensity (total)"),
        row({ Metric: "Emissions intensity" }),
      ],
      ["Power", "Steel"],
    );
    expect(out?.byMetric.map((r) => `${r.sector} ${r.metricName}`)).toEqual([
      "Power Emissions intensity",
      "Power Capacity",
      "Steel Emissions intensity (total)",
      "Steel Asset lifetime",
    ]);
  });
  it("keeps the sheet order of rows for the same metric", () => {
    const { out } = build([
      row({
        "Metric": "Capacity",
        "Sector segment": "Transmission and distribution",
      }),
      row({ Metric: "Emissions intensity" }),
      row({ "Metric": "Capacity", "Sector segment": "Power generation" }),
    ]);
    expect(
      out?.byMetric.map((r) => `${r.metricName} ${r.sectorSegment.join()}`),
    ).toEqual([
      "Emissions intensity Power generation",
      "Capacity Transmission and distribution",
      "Capacity Power generation",
    ]);
  });
});

describe("character limits (tpr-tpc decision 0028)", () => {
  /** A string of exactly `n` characters, ending in a period. */
  const text = (n: number) => `${"a".repeat(n - 1)}.`;
  const errorsOf = (fn: (report: Report) => unknown) => {
    const report = new Report();
    fn(report);
    return report.errors.join("\n");
  };

  it("counts code points, as the cookbook and JSON-schema maxLength do", () => {
    expect(charCount("CO₂")).toBe(3);
    expect(charCount("🌍")).toBe(1);
  });

  it("reports text over the limit as an error, and none at the limit", () => {
    expect(errorsOf((r) => withinLimit(text(500), 500, "T/x", r))).toBe("");
    expect(errorsOf((r) => withinLimit(text(501), 500, "T/x", r))).toBe(
      "T/x: 501 chars > 500 -- shorten it in the workbook",
    );
  });

  it("errors on a core driver over 500, rather than leaving it null", () => {
    expect(
      errorsOf((r) => buildCoreDrivers({ Policy: text(500) }, r, "T")),
    ).toBe("");
    expect(
      errorsOf((r) => buildCoreDrivers({ Policy: text(501) }, r, "T")),
    ).toContain("T/coreDrivers.policies: 501 chars > 500");
  });

  it("counts the period the importer adds", () => {
    expect(
      errorsOf((r) => buildCoreDrivers({ Policy: "a".repeat(500) }, r, "T")),
    ).toContain("T/coreDrivers.policies: 501 chars > 500");
  });

  it("errors on a dependency over 500, rather than skipping it", () => {
    const deps = (prose: string) =>
      errorsOf((r) =>
        buildDependencies(
          [{ Sector: "Power", Technology: prose }],
          new Set(["Power"]),
          r,
          "T",
        ),
      );
    expect(deps(text(500))).toBe("");
    expect(deps(text(501))).toContain(
      'T/dependencies "Technology" (Power): 501 chars > 500',
    );
  });

  it("errors on scope limitations over 500", () => {
    const da = (scope: string) =>
      errorsOf((r) =>
        buildDataAvailability(
          [
            {
              "Sector": "Power",
              "Metric": "Capacity",
              "Sector segment": "Power generation",
              "Granularity": "Coal",
              "Scope limitations": scope,
              "Geography coverage": "TH",
              "Time resolution": "5-year steps",
              "Data Format": "Tabular",
            },
          ],
          new Set(["Power"]),
          new Set(["TH"]),
          r,
          "T",
        ),
      );
    expect(da(text(500))).toBe("");
    expect(da(text(501))).toContain(
      "T/dataAvailability Power Capacity: scope limitations: 501 chars > 500",
    );
  });

  describe("buildDoc", () => {
    const sub = EMPTY_SUB;
    const meta = (over: Record<string, string> = {}) => ({
      "Name of Pathway": "Current Policies Scenario (CPS)",
      "Name of publication": "World Energy Outlook 2025",
      "Description": "A short description.",
      "Pathway Overview": "An overview.",
      // Required of a new pathway since #1115; not under test here.
      "Regions": "TH",
      "Pathway Type": "Exploratory",
      ...over,
    });
    const newDoc = (over: Record<string, string> = {}) =>
      errorsOf((r) =>
        buildDoc(
          { mode: "new", id: "T" },
          meta(over),
          sub,
          null,
          PUBLICATION,
          r,
        ),
      );

    it("accepts every field at its limit", () => {
      expect(
        newDoc({
          // Cookbook format: geography suffix inside the brackets, counted in the 20.
          "Name of Pathway": `${"a".repeat(200)} (${"B".repeat(17)} ID)`,
          "Description": text(100),
          "Pathway Overview": text(2500),
        }),
      ).toBe("");
    });

    it("errors on each field one over its limit", () => {
      expect(newDoc({ "Name of Pathway": `${"a".repeat(201)} (CODE)` })).toBe(
        "T/name: 201 chars > 200 -- shorten it in the workbook",
      );
      expect(
        newDoc({ "Name of Pathway": "Plan (Indonesia on-grid power)" }),
      ).toContain(
        'T/name: short name "(Indonesia on-grid power)": 23 chars > 20',
      );
      expect(newDoc({ Description: text(101) })).toContain(
        "T/description: 101 chars > 100",
      );
      expect(newDoc({ "Pathway Overview": text(2501) })).toContain(
        "T/pathwayDescription: 2501 chars > 2500",
      );
    });

    it("checks an update's name and description too, as they come from the workbook", () => {
      const errors = errorsOf((r) =>
        buildDoc(
          { mode: "update", id: "T" },
          meta({
            "Name of Pathway": `${"a".repeat(201)} (${"B".repeat(21)})`,
            "Description": text(101),
          }),
          sub,
          { id: "T", name: { full: "Kept" }, description: "Kept." },
          PUBLICATION,
          r,
        ),
      );
      expect(errors).toContain("T/name: 201 chars > 200");
      expect(errors).toContain(
        `T/name: short name "(${"B".repeat(21)})": 21 chars > 20`,
      );
      expect(errors).toContain("T/description: 101 chars > 100");
    });
  });
});

describe("per-sector list cells (Technology coverage, Metric)", () => {
  it("keeps every item, however the cell is spelled", () => {
    const all = { Power: ["Coal", "Oil", "Gas"] };
    expect(parseSectorGroups("Power: [Coal, Oil, Gas]")).toEqual(all);
    expect(parseSectorGroups("Power: [Coal; Oil; Gas]")).toEqual(all);
    expect(parseSectorGroups("Power: Coal; Oil; Gas")).toEqual(all);
    expect(parseSectorGroups("Coal; Oil; Gas")).toEqual({
      "": ["Coal", "Oil", "Gas"],
    });
    expect(
      parseSectorGroups("Power: [Coal; Gas]; Steel: [EAF, Other]"),
    ).toEqual({ Power: ["Coal", "Gas"], Steel: ["EAF", "Other"] });
    expect(parseSectorGroups("")).toEqual({});
  });

  it("builds a pathway's technologies and metrics from each spelling", () => {
    const sub = EMPTY_SUB;
    const build = (tech: string, metric: string) => {
      const report = new Report();
      const doc = buildDoc(
        { mode: "new", id: "T" },
        {
          "Name of Pathway": "Scenario (S)",
          "Description": "A short description.",
          "Sectors": "Power",
          "Technology coverage": tech,
          "Metric": metric,
        },
        sub,
        null,
        PUBLICATION,
        report,
      );
      return {
        technologies: (doc.sectors as { technologies: string[] }[])[0]
          .technologies,
        metric: doc.metric,
        notes: report.lines.join("\n"),
      };
    };
    const want = ["Coal", "Gas", "Solar"];
    const metrics = ["Absolute Emissions", "Capacity", "Generation"];
    for (const [tech, metric] of [
      [
        "Power: [Coal; Gas; Solar]",
        "Power: [Absolute emissions; Capacity; Generation]",
      ],
      [
        "Power: Coal; Gas; Solar",
        "Power: Absolute emissions; Capacity; Generation",
      ],
      ["Coal; Gas; Solar", "Absolute emissions; Capacity; Generation"],
    ]) {
      const got = build(tech, metric);
      expect(got.technologies, tech).toEqual(want);
      expect(got.metric, metric).toEqual(metrics);
    }
  });

  it("reports a cell from which no technologies could be read", () => {
    const report = new Report();
    buildDoc(
      { mode: "new", id: "T" },
      {
        "Name of Pathway": "Scenario (S)",
        "Description": "A short description.",
        "Sectors": "Power; Steel",
        "Technology coverage": "Coal; Gas",
      },
      EMPTY_SUB,
      null,
      PUBLICATION,
      report,
    );
    const notes = report.lines.join("\n");
    expect(notes).toContain(
      "Technology coverage has item(s) with no sector label {Coal, Gas} but the pathway has 2 sectors",
    );
    expect(notes).toContain(
      "T/sectors: no technologies could be read from Technology coverage",
    );
  });

  describe("mixed and colon-containing cells (#1004)", () => {
    const sectorsOf = (sectors: string, tech: string) => {
      const report = new Report();
      const doc = buildDoc(
        { mode: "update", id: "T" },
        { "Sectors": sectors, "Technology coverage": tech },
        EMPTY_SUB,
        { id: "T" },
        PUBLICATION,
        report,
      );
      return {
        sectors: doc.sectors as { name: string; technologies: string[] }[],
        notes: report.lines.join("\n"),
      };
    };

    it("treats Label: as a sector only when it is one", () => {
      expect(parseSectorGroups("Gas: CCGT; Solar")).toEqual({
        "": ["Gas: CCGT", "Solar"],
      });
      expect(parseSectorGroups("Power: [Gas: CCGT, Solar]")).toEqual({
        Power: ["Gas: CCGT", "Solar"],
      });
    });

    it("reports a colon-containing item rather than losing it silently", () => {
      const { sectors, notes } = sectorsOf("Power", "Gas: CCGT; Solar");
      expect(sectors[0].technologies).toEqual(["Solar"]);
      expect(notes).toContain(
        'T/sectors.Power: technology "Gas: CCGT" not valid for sector -- dropped',
      );
    });

    it("gives unlabelled items to a single-sector pathway alongside labelled ones", () => {
      const { sectors, notes } = sectorsOf(
        "Power",
        "Coal; Power: [Gas, Solar]",
      );
      expect(sectors[0].technologies).toEqual(["Gas", "Solar", "Coal"]);
      expect(notes).not.toContain("dropped");
    });

    it("notes unlabelled items it cannot place in a multi-sector pathway", () => {
      const { sectors, notes } = sectorsOf(
        "Power; Steel",
        "Coal; Power: [Gas]",
      );
      expect(sectors.map((s) => s.name)).toEqual(["Power", "Steel"]);
      expect(sectors[0].technologies).toEqual(["Gas"]);
      expect(notes).toContain(
        "T/sectors: Technology coverage has item(s) with no sector label {Coal} but the pathway has 2 sectors",
      );
    });

    it("notes a labelled group for a sector the pathway does not declare", () => {
      const { notes } = sectorsOf("Power", "Power: [Gas]; Steel: [EAF]");
      expect(notes).toContain(
        "T/sectors: Technology coverage lists Steel {EAF}, a sector the pathway does not declare -- dropped",
      );
    });

    it("keeps a list under a non-sector label apart from the previous sector", () => {
      expect(
        parseSectorGroups("Power: [Coal]; Electricity: [Solar PV, Wind]"),
      ).toEqual({ Power: ["Coal"], Electricity: ["Solar PV", "Wind"] });
      // Unbracketed, but still a list.
      expect(
        parseSectorGroups("Power: Coal; Electricity: Solar, Wind"),
      ).toEqual({ Power: ["Coal"], Electricity: ["Solar", "Wind"] });
    });

    it("reports and drops such a group instead of filing it under a sector", () => {
      const { sectors, notes } = sectorsOf(
        "Power",
        "Power: [Coal]; Electricity: [Solar, Wind]",
      );
      // Wind is a Power technology, but the author put it elsewhere.
      expect(sectors[0].technologies).toEqual(["Coal"]);
      expect(notes).toContain(
        'T/sectors: Technology coverage groups {Solar, Wind} under "Electricity", ' +
          "which is not a sector -- dropped; label them with the sector they belong to",
      );
    });

    it("still reads a lone colon-containing item as one item", () => {
      expect(parseSectorGroups("Power: [Coal]; Gas: CCGT")).toEqual({
        Power: ["Coal", "Gas: CCGT"],
      });
    });
  });
});

describe("scalar cells that are blank or invalid (#1115)", () => {
  const EXISTING = {
    id: "T",
    pathwayType: "Normative",
    geography: { country: { TH: ["TH"] } },
    modelYearStart: 2020,
    modelYearEnd: 2050,
    modelYearNetzero: 2050,
    modelTempIncrease: 1.5,
  };
  // Another scenario's values: a new pathway must not inherit any of them.
  const TEMPLATE = { ...EXISTING, id: "SIBLING" };
  const VALID = {
    "Sectors": "Power",
    "Regions": "VN",
    "Pathway Type": "Exploratory",
    "Start Year of Model": "2021",
    "End Year of Model": "2060",
    "Net Zero Reached": "2055",
    "Modeled Temperature Increase": "1.8",
    "Name of Pathway": "Scenario (S)",
    "Description": "A short description.",
  };
  const update = (cells: Record<string, string>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "update", id: "T" },
      { ...VALID, ...cells },
      EMPTY_SUB,
      EXISTING,
      PUBLICATION,
      report,
    );
    return { doc, notes: report.lines.join("\n"), errors: report.errors };
  };
  const create = (cells: Record<string, string>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "new", id: "T" },
      { ...VALID, ...cells },
      EMPTY_SUB,
      null,
      TEMPLATE,
      report,
    );
    return { doc, notes: report.lines.join("\n"), errors: report.errors };
  };

  it("takes valid cells as they are, with no fallback note", () => {
    const { doc, notes, errors } = update({});
    expect(doc).toMatchObject({
      pathwayType: "Exploratory",
      modelYearStart: 2021,
      modelYearEnd: 2060,
      modelYearNetzero: 2055,
      modelTempIncrease: 1.8,
    });
    expect(notes).not.toMatch(/kept existing|left out|is not a valid/);
    expect(errors).toEqual([]);
  });

  it("matches the pathway type case-insensitively", () => {
    expect(update({ "Pathway Type": "normative" }).doc.pathwayType).toBe(
      "Normative",
    );
    expect(create({ "Pathway Type": " PREDICTIVE " }).doc.pathwayType).toBe(
      "Predictive",
    );
  });

  it.each([
    ["Pathway Type", "Visionary", "pathwayType", "Normative"],
    ["Modeled Temperature Increase", "4.5", "modelTempIncrease", 1.5],
    ["Net Zero Reached", "2025", "modelYearNetzero", 2050],
    ["Start Year of Model", "soon", "modelYearStart", 2020],
  ] as const)(
    "an update keeps its own value for an invalid %s cell, and says so",
    (column, cell, field, kept) => {
      const { doc, notes, errors } = update({ [column]: cell });
      expect(doc[field]).toEqual(kept);
      expect(notes).toContain(
        `T: "${cell}" is not a valid ${column} -- kept existing ${field} ${JSON.stringify(kept)}`,
      );
      expect(errors).toEqual([]);
    },
  );

  it("an update keeps its own value for a blank cell, and says so", () => {
    const { doc, notes } = update({ "Modeled Temperature Increase": "" });
    expect(doc.modelTempIncrease).toBe(1.5);
    expect(notes).toContain(
      "T: Modeled Temperature Increase is blank -- kept existing modelTempIncrease 1.5",
    );
  });

  it.each(["N/A", "n/a", "NULL"])(
    "reads %j as a blank cell, not an invalid one",
    (cell) => {
      // Update: kept, and said to be blank rather than invalid.
      const upd = update({ "Modeled Temperature Increase": cell });
      expect(upd.doc.modelTempIncrease).toBe(1.5);
      expect(upd.notes).toContain(
        `T: Modeled Temperature Increase is blank ("${cell}") -- kept existing modelTempIncrease 1.5`,
      );
      // New pathway: an optional field is left out, with no error.
      const created = create({
        "Modeled Temperature Increase": cell,
        "Start Year of Model": cell,
        "Net Zero Reached": cell,
      });
      expect(created.errors).toEqual([]);
      expect(created.doc).not.toHaveProperty("modelTempIncrease");
      expect(created.doc).not.toHaveProperty("modelYearStart");
      expect(created.doc).not.toHaveProperty("modelYearNetzero");
      // A required one is still an error.
      expect(create({ "Pathway Type": cell }).errors).toEqual([
        `T: Pathway Type is blank ("${cell}") -- a new pathway takes pathwayType from the workbook only`,
      ]);
    },
  );

  it.each([
    "Not reached by 2100",
    "Not reached within the model horizon",
    "NOT REACHED.",
  ])("removes the net-zero year for %j too", (cell) => {
    const { doc, notes, errors } = update({ "Net Zero Reached": cell });
    expect(doc).not.toHaveProperty("modelYearNetzero");
    expect(notes).toContain(
      `T: Net Zero Reached says "${cell}" -- removed modelYearNetzero 2050`,
    );
    expect(errors).toEqual([]);
  });

  it("does not read a word merely starting with 'not reached' as one", () => {
    // \b: "Not reachedX" is a typo to report, not a statement.
    const { doc, notes } = update({ "Net Zero Reached": "Not reachedX" });
    expect(doc.modelYearNetzero).toBe(2050);
    expect(notes).toContain('"Not reachedX" is not a valid Net Zero Reached');
  });

  it("removes the net-zero year when the workbook says Not reached", () => {
    const { doc, notes, errors } = update({
      "Net Zero Reached": "Not reached",
    });
    expect(doc).not.toHaveProperty("modelYearNetzero");
    expect(notes).toContain(
      'T: Net Zero Reached says "Not reached" -- removed modelYearNetzero 2050',
    );
    expect(errors).toEqual([]);
    expect(
      create({ "Net Zero Reached": "not reached" }).doc,
    ).not.toHaveProperty("modelYearNetzero");
  });

  it("an update keeps its geography for a blank Regions cell, and says so", () => {
    const { doc, notes } = update({ Regions: "" });
    expect(doc.geography).toEqual(EXISTING.geography);
    expect(notes).toContain("T: Regions is blank -- kept existing geography");
  });

  it("a new pathway inherits nothing from its template", () => {
    const { doc, errors } = create({
      "Modeled Temperature Increase": "",
      "Net Zero Reached": "",
      "Start Year of Model": "",
      "End Year of Model": "",
    });
    expect(errors).toEqual([]);
    for (const field of [
      "modelTempIncrease",
      "modelYearNetzero",
      "modelYearStart",
      "modelYearEnd",
    ])
      expect(doc, field).not.toHaveProperty(field);
  });

  it.each([
    ["Modeled Temperature Increase", "4.5"],
    ["Net Zero Reached", "2025"],
    ["Pathway Type", "Visionary"],
  ])("a new pathway with an invalid %s cell is an error", (column, cell) => {
    expect(create({ [column]: cell }).errors).toEqual([
      expect.stringContaining(`T: "${cell}" is not a valid ${column}`),
    ]);
  });

  it("a new pathway needs a Pathway Type and Regions", () => {
    expect(create({ "Pathway Type": "" }).errors).toEqual([
      "T: Pathway Type is blank -- a new pathway takes pathwayType from the workbook only",
    ]);
    const blankRegions = create({ Regions: "" });
    expect(blankRegions.errors).toEqual([
      "T: Regions is blank -- a new pathway takes geography from the workbook only",
    ]);
    expect(blankRegions.doc.geography).toBeNull();
  });
});

describe("a pathway's name and description (#1128 I9, #1162)", () => {
  const create = (cells: Record<string, string>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "new", id: "T" },
      {
        "Name of Pathway": "Current Policies Scenario (CPS)",
        "Description": "A short description.",
        "Sectors": "Power",
        "Regions": "TH",
        "Pathway Type": "Exploratory",
        ...cells,
      },
      EMPTY_SUB,
      null,
      PUBLICATION,
      report,
    );
    return { doc, errors: report.errors };
  };

  it("takes both from the workbook", () => {
    const { doc, errors } = create({});
    expect(errors).toEqual([]);
    expect(doc.name).toEqual({
      full: "Current Policies Scenario",
      short: "CPS",
    });
    expect(doc.description).toBe("A short description.");
  });

  it("refuses a blank name", () => {
    expect(create({ "Name of Pathway": "" }).errors).toEqual([
      "T: Name of Pathway is blank",
    ]);
  });

  it("refuses a name that is only a code", () => {
    expect(create({ "Name of Pathway": "(CPS)" }).errors).toEqual([
      'T: Name of Pathway "(CPS)" is only a code -- it needs a full name',
    ]);
  });

  it.each(["", "  ", "NULL"])("refuses a blank description %j", (cell) => {
    expect(create({ Description: cell }).errors).toEqual([
      "T: Description is blank",
    ]);
  });

  const update = (cells: Record<string, string>, existing: Json) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "update", id: "T" },
      { Sectors: "Power", ...cells },
      EMPTY_SUB,
      existing,
      PUBLICATION,
      report,
    );
    return { doc, errors: report.errors };
  };

  it("takes an update's name, description and publication from the workbook too", () => {
    const { doc, errors } = update(
      { "Name of Pathway": "New name (NN)", "Description": "New text" },
      {
        id: "T",
        name: { full: "Old", short: "O" },
        description: "Old.",
        publication: { ...PUBLICATION, year: 2024 },
      },
    );
    expect(errors).toEqual([]);
    expect(doc.name).toEqual({ full: "New name", short: "NN" });
    expect(doc.description).toBe("New text.");
    expect(doc.publication).toEqual(PUBLICATION);
  });

  it("refuses an update's blank name or description rather than keeping the file's", () => {
    expect(
      update(
        { "Name of Pathway": "", "Description": "" },
        { id: "T", name: { full: "Kept", short: "K" }, description: "Kept." },
      ).errors,
    ).toEqual(["T: Name of Pathway is blank", "T: Description is blank"]);
  });

  it("keeps the file's own objects when they hold the same values", () => {
    // Same values, other key order: the file is left exactly as it is.
    const name = { short: "NN", full: "New name" };
    const publication = Object.fromEntries(
      Object.entries(PUBLICATION).reverse(),
    );
    const { doc } = update(
      { "Name of Pathway": "New name (NN)", "Description": "New text." },
      { id: "T", name, publication },
    );
    expect(doc.name).toBe(name);
    expect(doc.publication).toBe(publication);
  });
});

describe("a sub-sheet with no rows for a pathway (#1106)", () => {
  const EXISTING = {
    id: "T",
    keyFeatures: {
      policyTypes: [
        { sector: "Power", geography: "TH", value: ["Carbon price"] },
      ],
    },
    coreDrivers: { policies: "Carbon pricing.", technologyCosts: null },
    dependencies: [
      {
        dependency_name: "Technology",
        dependency_description: "Cheap batteries.",
        sector: "Power",
        evidence_type: "Anecdotal",
      },
    ],
    dataAvailability: { overall: null, byMetric: [] },
  };
  const META = {
    "Sectors": "Power",
    "Name of Pathway": "Scenario (S)",
    "Description": "A short description.",
  };
  const UPDATE = { mode: "update", id: "T" } as const;
  const NEW = { mode: "new", id: "T" } as const;

  it("keeps an update's existing values for every empty sheet, and says so", () => {
    const report = new Report();
    const doc = buildDoc(
      UPDATE,
      META,
      EMPTY_SUB,
      EXISTING,
      PUBLICATION,
      report,
    );
    expect(doc.keyFeatures).toEqual(EXISTING.keyFeatures);
    expect(doc.coreDrivers).toEqual(EXISTING.coreDrivers);
    expect(doc.dependencies).toEqual(EXISTING.dependencies);
    expect(doc.dataAvailability).toEqual(EXISTING.dataAvailability);
    const notes = report.lines.join("\n");
    for (const [sheet, field] of [
      ["key_features", "keyFeatures"],
      ["core_drivers", "coreDrivers"],
      ["dependencies", "dependencies"],
      ["data_availability", "dataAvailability"],
    ])
      expect(notes).toContain(`T: no ${sheet} rows -- kept existing ${field}`);
    expect(report.errors).toEqual([]);
  });

  it("rebuilds only the sheets that do have rows", () => {
    const report = new Report();
    const doc = buildDoc(
      UPDATE,
      META,
      {
        ...EMPTY_SUB,
        coreDrivers: { "Policy": "", "Technology costs": "Falling costs" },
      },
      EXISTING,
      PUBLICATION,
      report,
    );
    expect(doc.coreDrivers).toMatchObject({
      policies: null,
      technologyCosts: "Falling costs.",
    });
    expect(doc.keyFeatures).toEqual(EXISTING.keyFeatures);
    expect(doc.dependencies).toEqual(EXISTING.dependencies);
    expect(report.lines.join("\n")).not.toContain("no core_drivers rows");
  });

  it("leaves a new pathway empty, and says so per sheet", () => {
    const report = new Report();
    const doc = buildDoc(NEW, META, EMPTY_SUB, null, PUBLICATION, report);
    expect(
      Object.values(doc.keyFeatures as Record<string, unknown[]>).every(
        (entries) => entries.length === 0,
      ),
    ).toBe(true);
    expect(
      Object.values(doc.coreDrivers as Record<string, unknown>).every(
        (v) => v === null,
      ),
    ).toBe(true);
    expect(doc.dependencies).toEqual([]);
    expect(doc.dataAvailability).toBeUndefined();
    const notes = report.lines.join("\n");
    expect(notes).toContain(
      "T: no key_features rows -- keyFeatures left empty",
    );
    expect(notes).toContain(
      "T: no core_drivers rows -- coreDrivers left empty",
    );
    expect(notes).toContain(
      "T: no dependencies rows -- dependencies left empty",
    );
  });

  it("leaves an update empty when its file has nothing to keep", () => {
    const report = new Report();
    const doc = buildDoc(
      UPDATE,
      META,
      EMPTY_SUB,
      { id: "T" },
      PUBLICATION,
      report,
    );
    expect(doc.dependencies).toEqual([]);
    expect(report.lines.join("\n")).toContain(
      "T: no dependencies rows -- dependencies left empty",
    );
  });

  describe("data_availability rows, none usable", () => {
    // Every row is for Steel, which the pathway (Sectors: Power) does not
    // declare, so buildDataAvailability skips them all and returns null.
    const STEEL_ONLY = {
      ...EMPTY_SUB,
      dataAvailability: [
        {
          "Sector": "Steel",
          "Metric": "Capacity",
          "Sector segment": "",
          "Granularity": "",
        },
      ],
    };

    it("keeps an update's existing dataAvailability, and says so", () => {
      const report = new Report();
      const doc = buildDoc(
        UPDATE,
        META,
        STEEL_ONLY,
        EXISTING,
        PUBLICATION,
        report,
      );
      expect(doc.dataAvailability).toEqual(EXISTING.dataAvailability);
      expect(report.lines.join("\n")).toContain(
        "T: no usable data_availability rows -- kept existing dataAvailability",
      );
    });

    it("leaves a new pathway without one", () => {
      const report = new Report();
      const doc = buildDoc(NEW, META, STEEL_ONLY, null, PUBLICATION, report);
      expect(doc).not.toHaveProperty("dataAvailability");
    });
  });
});

describe("metric list", () => {
  const sub = EMPTY_SUB;
  const update = (metricCell: string, existing: Record<string, unknown>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "update", id: "T" },
      { Sectors: "Power", Metric: metricCell },
      sub,
      { id: "T", ...existing },
      PUBLICATION,
      report,
    );
    return {
      metric: doc.metric,
      notes: report.lines.join("\n"),
      losses: report.losses,
    };
  };

  it("takes an update's metrics from the workbook, not the old file", () => {
    expect(
      update("Power: [Absolute emissions, Capacity]", {
        metric: ["Absolute Emissions"],
      }).metric,
    ).toEqual(["Absolute Emissions", "Capacity"]);
  });

  it("keeps an update's own order when the workbook lists the same metrics", () => {
    expect(
      update("Power: [Capacity, Absolute emissions]", {
        metric: ["Absolute Emissions", "Capacity"],
      }).metric,
    ).toEqual(["Absolute Emissions", "Capacity"]);
  });

  it("keeps an update's own metrics when the workbook cell is empty", () => {
    expect(update("", { metric: ["Capacity"] }).metric).toEqual(["Capacity"]);
  });

  it("notes a metric data availability covers but the Metric column omits", () => {
    const { notes, losses } = update("Power: [Absolute emissions]", {
      dataAvailability: {
        overall: null,
        byMetric: [
          { metricName: "Absolute Emissions", dataFormat: "Tabular" },
          { metricName: "Emissions intensity", dataFormat: "Tabular" },
          { metricName: "Capacity", dataFormat: "Not covered" },
          { metricName: "Technology cost", dataFormat: "Tabular" },
        ],
      },
    });
    expect(notes).toContain(
      'T/metric: data availability covers "Emissions Intensity" but the Metric column doesn\'t list it',
    );
    // Not covered, and availability-only metrics, are not search metrics.
    expect(notes).not.toContain('"Capacity"');
    expect(notes).not.toContain("Technology cost");
    // The pathway would be missing from that metric's search: a loss (#1232).
    expect(losses).toContain(
      'T/metric: data availability covers "Emissions Intensity" but the Metric column doesn\'t list it',
    );
  });
});

describe("validateBuiltDocs: what schema:check would reject (#1128 I6)", () => {
  // Read with fs: importing src/data/pathwayMetadata.ts can OOM a worker.
  const FILE =
    "src/data/philippines-department-of-energy/PHDOE-REFERENCE-2023.json";
  const load = () =>
    JSON.parse(readFileSync(FILE, "utf8")) as Record<string, unknown>;
  const check = (doc: Record<string, unknown>) => {
    const report = new Report();
    validateBuiltDocs([{ file: FILE, doc }], report);
    return report.errors;
  };

  it("passes a committed file as it is", () => {
    expect(check(load())).toEqual([]);
  });

  it("passes an update rebuilt from a committed file with no sub-sheet rows", () => {
    const existing = load();
    const name = existing.name as { full: string; short: string };
    const doc = buildDoc(
      { mode: "update", id: String(existing.id) },
      {
        "Sectors": (existing.sectors as { name: string }[])
          .map((s) => s.name)
          .join("; "),
        "Regions": "PH",
        "Name of Pathway": `${name.full} (${name.short})`,
        "Description": String(existing.description),
      },
      EMPTY_SUB,
      existing,
      existing.publication as Json,
      new Report(),
    );
    expect(check(doc)).toEqual([]);
  });

  it("reports a schema violation as an error naming the file", () => {
    const errors = check({ ...load(), pathwayType: "Visionary" });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(new RegExp(`^${FILE}: schema: `));
  });

  it("reports a scope violation as an error naming the file", () => {
    // A kept key feature for a sector the rebuilt pathway no longer declares:
    // schema-valid, but validateScopedEntries rejects it.
    const doc = load();
    const keyFeatures = doc.keyFeatures as Record<string, unknown[]>;
    doc.keyFeatures = {
      ...keyFeatures,
      emissionsTrajectory: [
        ...keyFeatures.emissionsTrajectory,
        { sector: "Steel", geography: "PH", value: "Minor decrease" },
      ],
    };
    const errors = check(doc);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`${FILE}: scope: `);
    expect(errors[0]).toContain(
      'sector "Steel" is not a sector this pathway declares',
    );
  });
});

describe("an update's metrics", () => {
  it("never lets a partly unreadable Metric cell remove an update's metrics", () => {
    const update = (cell: string, metric: string[]) => {
      const report = new Report();
      const doc = buildDoc(
        { mode: "update", id: "T" },
        { Sectors: "Power", Metric: cell },
        EMPTY_SUB,
        { id: "T", metric },
        PUBLICATION,
        report,
      );
      return { metric: doc.metric, notes: report.lines.join("\n") };
    };
    // Unknown item: Emissions Intensity stays although the cell omits it.
    const removed = update(
      "Power: [Absolute emissions, Emissions intensity (total)]",
      ["Absolute Emissions", "Emissions Intensity"],
    );
    expect(removed.metric).toEqual([
      "Absolute Emissions",
      "Emissions Intensity",
    ]);
    expect(removed.notes).toContain('T/metric: kept "Emissions Intensity"');
    // ...but the recognised items can still add a metric.
    expect(
      update("Power: [Absolute emissions, Capacity, Storage capacity]", [
        "Absolute Emissions",
      ]).metric,
    ).toEqual(["Absolute Emissions", "Capacity"]);
  });
});

describe("matching rows by Pathway ID (#1162)", () => {
  const V2 = "http://pathways.rmi.org/schema/pathwayMetadata.v2.json";
  const PUB_ROW = {
    "Publication": "World Energy Outlook 2025",
    "Short title": "WEO",
    "Publisher": "International Energy Agency",
    "Year": "2025",
    "Link 1 label": "Report",
    "Link 1 URL": "https://www.iea.org/reports/world-energy-outlook-2025",
  };
  const metaRow = (
    id: string,
    status: string,
    over: Record<string, string> = {},
  ): Row => ({
    "Pathway ID": id,
    "Import": status,
    "Name of Publisher": "International Energy Agency (IEA)",
    "Name of publication": "World Energy Outlook 2025",
    "Name of Pathway": "Stated Policies Scenario (STEPS)",
    "Description": "A short description.",
    "Regions": "TH",
    "Pathway Type": "Exploratory",
    "Sectors": "Power",
    ...over,
  });
  const sheets = (metadata: Row[], over: Partial<Sheets> = {}): Sheets => ({
    metadata,
    keyFeatures: [],
    coreDrivers: [],
    dependencies: [],
    dataAvailability: [],
    publications: [PUB_ROW],
    ...over,
  });
  const live = (id: string, file: string): SitePathway => ({
    file,
    doc: {
      $schema: V2,
      id,
      publication: {
        publisher: { full: "International Energy Agency", short: "IEA" },
      },
    },
  });
  const site = (...pathways: SitePathway[]) => ({
    byId: new Map(pathways.map((p) => [String(p.doc.id), p])),
    paths: new Set(pathways.map((p) => p.file)),
  });
  const LIVE = live("IEA-STEPS-2024", "src/data/iea/IEA-STEPS-2024.json");
  const run = (s: Sheets, st = site(LIVE), only?: string[]) => {
    const report = new Report();
    const plan = planPathways(s, st, report, only && new Set(only));
    return {
      ...plan,
      errors: report.errors.join("\n"),
      notes: report.lines.join("\n"),
    };
  };

  it("leaves No change and Not yet rows alone, with their sub-sheet rows", () => {
    const got = run(
      sheets(
        [
          metaRow("IEA-STEPS-2024", "No change"),
          metaRow("ESC-HD-2026", "not yet"),
        ],
        {
          coreDrivers: [
            { "Pathway ID": "IEA-STEPS-2024", "Policy": "Carbon pricing" },
            { "Pathway ID": "ESC-HD-2026", "Policy": "Carbon pricing" },
          ],
        },
      ),
    );
    expect(got.errors).toBe("");
    expect(got.pending).toEqual([]);
    expect([got.unchanged, got.notYet]).toEqual([1, 1]);
  });

  it("creates a New pathway in its publisher's folder, from the workbook alone", () => {
    const got = run(sheets([metaRow("IEA-STEPS-2025", "New")]));
    expect(got.errors).toBe("");
    expect(got.created).toBe(1);
    const [{ file, doc }] = got.pending;
    expect(file).toBe("src/data/iea/IEA-STEPS-2025.json");
    expect(doc.id).toBe("IEA-STEPS-2025");
    expect(doc.name).toEqual({
      full: "Stated Policies Scenario",
      short: "STEPS",
    });
    expect(doc.publication).toEqual({
      title: { full: "World Energy Outlook 2025", short: "WEO" },
      publisher: { full: "International Energy Agency", short: "IEA" },
      year: 2025,
      links: [
        {
          description: "Report",
          url: "https://www.iea.org/reports/world-energy-outlook-2025",
        },
      ],
    });
  });

  it("updates the file that has the ID, whatever its file name", () => {
    const renamed = live("IEA-STEPS-2024", "src/data/iea/steps-old-name.json");
    const got = run(
      sheets([metaRow("IEA-STEPS-2024", "Update")]),
      site(renamed),
    );
    expect(got.errors).toBe("");
    expect(got.updated).toBe(1);
    expect(got.pending.map((p) => p.file)).toEqual([
      "src/data/iea/steps-old-name.json",
    ]);
  });

  it("takes sub-sheet rows by Pathway ID only, whatever their names say", () => {
    const got = run(
      sheets([metaRow("IEA-STEPS-2024", "Update")], {
        coreDrivers: [
          {
            "Pathway ID": "IEA-STEPS-2024",
            "Name of Publisher": "Someone else",
            "Name of Pathway": "Another scenario (X)",
            "Policy": "Carbon pricing",
          },
        ],
      }),
    );
    expect(got.errors).toBe("");
    expect(got.pending[0].doc.coreDrivers).toMatchObject({
      policies: "Carbon pricing.",
    });
  });

  it("stops on New for an ID the site has, and on Update for one it lacks", () => {
    const got = run(
      sheets([
        metaRow("IEA-STEPS-2024", "New"),
        metaRow("IEA-STEPS-2026", "Update"),
      ]),
    );
    expect(got.pending).toEqual([]);
    expect(got.errors).toContain(
      "IEA-STEPS-2024: Import is New, but src/data/iea/IEA-STEPS-2024.json already has this ID",
    );
    expect(got.errors).toContain(
      "IEA-STEPS-2026: Import is Update, but no pathway on the site has this ID",
    );
  });

  it("refuses a new ID that is not capital letters, numbers and hyphens", () => {
    for (const id of ["iea-steps-2025", "IEA STEPS 2025", "IEA--STEPS", "-IEA"])
      expect(run(sheets([metaRow(id, "New")])).errors, id).toContain(
        `${id}: a new Pathway ID may use only capital letters, numbers and single hyphens`,
      );
  });

  it("refuses a row with no ID, a blank or unknown Import, and a repeated ID", () => {
    const errors = run(
      sheets([
        metaRow("", "New"),
        metaRow("IEA-STEPS-2024", ""),
        metaRow("IEA-NZE-2024", "Maybe"),
        metaRow("IEA-APS-2024", "Not yet"),
        metaRow("IEA-APS-2024", "Not yet"),
      ]),
    ).errors;
    expect(errors).toContain(
      'metadata: the row for "International Energy Agency (IEA) | Stated Policies Scenario (STEPS)" has no Pathway ID',
    );
    expect(errors).toContain(
      "IEA-STEPS-2024: Import is blank, and must be one of New, Update, No change, Not yet",
    );
    expect(errors).toContain(
      'IEA-NZE-2024: Import "Maybe" must be one of New, Update, No change, Not yet',
    );
    expect(errors).toContain("metadata: Pathway ID IEA-APS-2024 is on 2 rows");
  });

  it("stops on sub-sheet rows with no ID or an ID no metadata row has", () => {
    const errors = run(
      sheets([metaRow("IEA-STEPS-2024", "No change")], {
        keyFeatures: [
          { "Pathway ID": "IEA-STEPS-2024" },
          { "Pathway ID": "IEA-STEPS-2099" },
          { "Pathway ID": "IEA-STEPS-2099" },
        ],
        dependencies: [
          {
            "Pathway ID": "",
            "Name of Publisher": "IEA",
            "Name of Pathway": "STEPS",
          },
        ],
      }),
    ).errors.split("\n");
    expect(errors).toEqual([
      "key_features: Pathway ID IEA-STEPS-2099 is on no metadata row -- fix the ID, or add the pathway's metadata row",
      'dependencies: a row for "IEA | STEPS" has no Pathway ID -- pick it from the dropdown',
    ]);
  });

  it("stops on a publication that is not on the Publications sheet, or is there twice", () => {
    expect(
      run(
        sheets([
          metaRow("IEA-STEPS-2025", "New", {
            "Name of publication": "WEO 2025",
          }),
        ]),
      ).errors,
    ).toContain(
      'IEA-STEPS-2025: publication "WEO 2025" is not on the Publications sheet',
    );
    expect(
      run(
        sheets([metaRow("IEA-STEPS-2025", "New")], {
          publications: [PUB_ROW, PUB_ROW],
        }),
      ).errors,
    ).toContain('Publications: "World Energy Outlook 2025" is on 2 rows');
    // Also when no pathway uses it now.
    expect(
      run(
        sheets([metaRow("IEA-STEPS-2024", "No change")], {
          publications: [PUB_ROW, PUB_ROW],
        }),
      ).errors,
    ).toBe(
      'Publications: "World Energy Outlook 2025" is on 2 rows -- each publication has one row',
    );
  });

  describe("--only: one pull request per publication (#1165)", () => {
    const four = sheets([
      metaRow("IEA-STEPS-2025", "New"),
      metaRow("IEA-APS-2025", "New", {
        "Name of Pathway": "Announced Pledges Scenario (APS)",
      }),
      metaRow("IEA-STEPS-2024", "Update"),
      metaRow("ESC-HD-2026", "Not yet"),
    ]);

    it("imports only the listed pathways and names the New and Update rows it skips", () => {
      const got = run(four, site(LIVE), ["IEA-STEPS-2025"]);
      expect(got.errors).toBe("");
      expect(got.pending.map((p) => p.file)).toEqual([
        "src/data/iea/IEA-STEPS-2025.json",
      ]);
      expect([got.created, got.updated, got.notSelected]).toEqual([1, 0, 3]);
      expect(got.notes).toContain(
        'NEW  src/data/iea/IEA-STEPS-2025.json  (publication: "World Energy Outlook 2025")',
      );
      expect(got.notes).toContain(
        "SKIP IEA-APS-2025: Import is New, but --only leaves it out",
      );
      expect(got.notes).toContain(
        "SKIP IEA-STEPS-2024: Import is Update, but --only leaves it out",
      );
      expect(got.notes).not.toContain("SKIP ESC-HD-2026");
    });

    it("lets a row it leaves out have problems of its own", () => {
      const got = run(
        sheets([
          metaRow("IEA-STEPS-2025", "New"),
          metaRow("IEA-APS-2025", "", { "Name of publication": "Unlisted" }),
        ]),
        site(LIVE),
        ["IEA-STEPS-2025"],
      );
      expect(got.errors).toBe("");
      expect(got.created).toBe(1);
    });

    it("stops on a listed ID that is not on a New or Update row, or not in the workbook", () => {
      const errors = run(four, site(LIVE), [
        "ESC-HD-2026",
        "IEA-NZE-2025",
      ]).errors.split("\n");
      expect(errors).toEqual([
        "--only: no metadata row has Pathway ID IEA-NZE-2025 -- check the ID in the workbook",
        'ESC-HD-2026: --only lists it, but its Import is "Not yet" -- set it to New or Update in the workbook',
      ]);
    });

    it("still checks the whole workbook for repeated IDs and unmatched rows", () => {
      const errors = run(
        sheets(
          [
            metaRow("IEA-STEPS-2025", "New"),
            metaRow("IEA-APS-2025", "Not yet"),
            metaRow("IEA-APS-2025", "Not yet"),
          ],
          { dependencies: [{ "Pathway ID": "IEA-NZE-2025" }] },
        ),
        site(LIVE),
        ["IEA-STEPS-2025"],
      ).errors;
      expect(errors).toContain("Pathway ID IEA-APS-2025 is on 2 rows");
      expect(errors).toContain(
        "dependencies: Pathway ID IEA-NZE-2025 is on no metadata row",
      );
    });
  });

  it("puts a new publisher's first pathway in a folder named after it", () => {
    const empty = new Map<string, SitePathway>();
    expect(
      folderFor({ full: "Energy Systems Catapult", short: "ESC" }, empty),
    ).toBe("src/data/esc");
    expect(folderFor({ full: "TransitionZero" }, empty)).toBe(
      "src/data/transitionzero",
    );
    expect(
      folderFor(
        { full: "International Energy Agency", short: "IEA" },
        site(LIVE).byId,
      ),
    ).toBe("src/data/iea");
    expect(
      slugify("Institut de l'énergie Trottier, Polytechnique Montréal"),
    ).toBe("institut-de-l-energie-trottier-polytechnique-montreal");
    expect(slugify("UN SDSN, CW")).toBe("un-sdsn-cw");
  });
});

describe("the Import column and pathway names (#1162)", () => {
  it("reads each Import value, ignoring case and spaces", () => {
    expect(parseImportStatus(" no change ")).toBe("No change");
    expect(parseImportStatus("NEW")).toBe("New");
    expect(parseImportStatus("Updated")).toBeNull();
    expect(parseImportStatus("")).toBeNull();
  });

  it("splits a name into its full and short parts, dropping the country tag", () => {
    expect(parsePathwayName("Existing Policy (EP MY) [MY]")).toEqual({
      full: "Existing Policy",
      short: "EP MY",
    });
    expect(
      parsePathwayName("Net Zero 2050, GCAM 6.0 NGFS (NZ2050 GCAM)"),
    ).toEqual({ full: "Net Zero 2050, GCAM 6.0 NGFS", short: "NZ2050 GCAM" });
    expect(parsePathwayName("Reference scenario")).toEqual({
      full: "Reference scenario",
    });
  });
});

describe("buildPublication (#1162)", () => {
  const ROW = {
    "Publication": "NGFS Climate Scenarios",
    "Short title": "",
    "Subtitle": "Technical documentation",
    "Publisher":
      "Network of Central Banks and Supervisors for Greening the Financial System",
    "Year": "2024",
    "Month": "11",
    "Day": "5",
    "City": "Paris",
    "Authors": "Richters, Oliver; Kriegler, Elmar ;",
    "DOI": "10.5281/zenodo.13989530",
    "ISSN": "",
    "Licence": "CC BY 4.0",
    "Link 1 label": "Report",
    "Link 1 URL": "https://www.ngfs.net/report",
    "Link 2 label": "",
    "Link 2 URL": "https://data.ece.iiasa.ac.at/ngfs",
  };
  const build = (over: Record<string, string> = {}) => {
    const report = new Report();
    const pub = buildPublication({ ...ROW, ...over }, report);
    return { pub, errors: report.errors.join("\n") };
  };

  it("builds the block from the row, the publisher from the site's list", () => {
    const { pub, errors } = build();
    expect(errors).toBe("");
    expect(pub).toEqual({
      title: { full: "NGFS Climate Scenarios" },
      subtitle: "Technical documentation",
      author: ["Richters, Oliver", "Kriegler, Elmar"],
      publisher: {
        full: "Network of Central Banks and Supervisors for Greening the Financial System",
        short: "NGFS",
      },
      year: 2024,
      month: 11,
      day: 5,
      city: "Paris",
      doi: "10.5281/zenodo.13989530",
      license: "CC BY 4.0",
      links: [
        { description: "Report", url: "https://www.ngfs.net/report" },
        { url: "https://data.ece.iiasa.ac.at/ngfs" },
      ],
    });
  });

  it("stops on a publisher that is not on the site's list", () => {
    expect(build({ Publisher: "NGFS" }).errors).toContain(
      'Publications "NGFS Climate Scenarios": Publisher "NGFS" is not on the site\'s list',
    );
    expect(build({ Publisher: "" }).errors).toContain("Publisher is blank");
  });

  it("stops on a missing year or link, a bad month, and a label with no URL", () => {
    const { errors } = build({
      "Year": "",
      "Month": "13",
      "Link 1 URL": "",
      "Link 2 URL": "",
    });
    expect(errors).toContain("Year is blank");
    expect(errors).toContain('Month "13" is not a whole number from 1 to 12');
    expect(errors).toContain('Link 1 label "Report" has no URL');
    expect(errors).toContain(
      "Link 1 URL is blank -- every publication needs one",
    );
  });

  it("stops on text over the schema's limits", () => {
    const { errors } = build({
      "Publication": "p".repeat(201),
      "Short title": "s".repeat(21),
      "Licence": "l".repeat(101),
    });
    expect(errors).toContain(": Publication: 201 chars > 200");
    expect(errors).toContain(": Short title: 21 chars > 20");
    expect(errors).toContain(": Licence: 101 chars > 100");
  });
});

describe("readSite (#1162)", () => {
  const V2 = "http://pathways.rmi.org/schema/pathwayMetadata.v2.json";
  const withSite = async (
    files: Record<string, string>,
    check: (dir: string) => Promise<void>,
  ) => {
    const dir = await mkdtemp(join(tmpdir(), "import-pathway-"));
    try {
      await mkdir(join(dir, "iea"));
      for (const [name, text] of Object.entries(files))
        await writeFile(join(dir, name), text);
      await check(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it("finds pathways by their id, not their file name, and keeps every path", async () => {
    await withSite(
      {
        "iea/old-name.json": JSON.stringify({
          $schema: V2,
          id: "IEA-STEPS-2024",
        }),
        // Not valid JSON: proves timeseries files are never read.
        "iea/IEA-STEPS-2024_timeseries.json": "{",
        "broken.json": "{",
      },
      async (dir) => {
        const report = new Report();
        const site = await readSite(dir, report);
        expect(report.errors).toEqual([]);
        expect([...site.byId.keys()]).toEqual(["IEA-STEPS-2024"]);
        expect(site.byId.get("IEA-STEPS-2024")?.file).toBe(
          join(dir, "iea", "old-name.json"),
        );
        expect(site.paths.size).toBe(3);
      },
    );
  });

  it("stops on two files with the same id", async () => {
    const doc = JSON.stringify({ $schema: V2, id: "IEA-STEPS-2024" });
    await withSite({ "iea/a.json": doc, "iea/b.json": doc }, async (dir) => {
      const report = new Report();
      await readSite(dir, report);
      expect(report.errors.join("\n")).toContain(
        "IEA-STEPS-2024 is the id of both",
      );
    });
  });
});

describe("parseOptions (#1162)", () => {
  it("reads the workbook path and --dry-run", () => {
    expect(parseOptions(["--xlsx", "a.xlsx", "--dry-run"])).toEqual({
      xlsx: "a.xlsx",
      dryRun: true,
      only: null,
    });
    expect(parseOptions([])).toEqual({
      xlsx: "pathway_data_prepared.xlsx",
      dryRun: false,
      only: null,
    });
  });

  it("reads --only as Pathway IDs separated by commas (#1165)", () => {
    expect(
      parseOptions(["--only", " ESC-HD-2026, ESC-HR-2026,,", "--dry-run"]),
    ).toEqual({
      xlsx: "pathway_data_prepared.xlsx",
      dryRun: true,
      only: new Set(["ESC-HD-2026", "ESC-HR-2026"]),
    });
  });

  it.each([
    [["--xlsx"]],
    [["--xlsx", "--dry-run"]],
    [["--xlsx", "a.xlsx", "--xlsx", "b.xlsx"]],
    [["--only"]],
    [["--only", "--dry-run"]],
    [["--only", " , "]],
    [["--only", "A-1", "--only", "B-2"]],
    [["--allow-unmatched"]],
    [["a.xlsx"]],
  ])("refuses %j", (args) => {
    expect(parseOptions(args)).toHaveProperty("problem");
  });
});

describe("values not taken from the workbook (#1165)", () => {
  const META = {
    "Name of Pathway": "Scenario (S)",
    "Description": "A short description.",
    "Regions": "TH",
    "Pathway Type": "Exploratory",
    "Sectors": "Power",
    "Technology coverage": "Power: [Solar, Gas]",
    "Metric": "Capacity",
  };
  const EXISTING = {
    id: "T",
    pathwayType: "Normative",
    geography: { country: { TH: ["TH"] } },
    sectors: [{ name: "Power", technologies: ["Solar"] }],
    metric: ["Capacity"],
    keyFeatures: { emissionsPathway: [] },
    pathwayDescription: "The old overview.",
  };
  const build = (
    cells: Record<string, string>,
    mode: "new" | "update" = "new",
  ) => {
    const report = new Report();
    buildDoc(
      { mode, id: "T" },
      { ...META, ...cells },
      EMPTY_SUB,
      mode === "update" ? EXISTING : null,
      PUBLICATION,
      report,
    );
    return report;
  };

  it("names each value the import drops, skips or keeps from the site", () => {
    const losses = (cells: Record<string, string>, mode?: "update") =>
      build(cells, mode).losses.join("\n");
    expect(
      losses({ "Technology coverage": "Power: [Solar, Unobtanium]" }),
    ).toContain(
      'T/sectors.Power: technology "Unobtanium" not valid for sector',
    );
    expect(losses({ Sectors: "Power; Moonbase" })).toContain(
      'T/sectors: "Moonbase" not a valid sector -- skipped',
    );
    expect(losses({ Metric: "Capacity; Vibes" })).toContain(
      'T/metric: "Vibes" not in metric vocabulary -- dropped',
    );
    expect(losses({ Regions: "" }, "update")).toContain(
      "T: Regions is blank -- kept existing geography",
    );
    expect(losses({ "Pathway Type": "Sideways" }, "update")).toContain(
      '"Sideways" is not a valid Pathway Type -- kept existing pathwayType',
    );
    // EMPTY_SUB has no sub-sheet rows: an update keeps the file's own.
    expect(losses({}, "update")).toContain(
      "T: no key_features rows -- kept existing keyFeatures",
    );
    expect(losses({ Metric: "" }, "update")).toContain(
      "T: Metric is blank -- kept existing metric",
    );
    expect(losses({ "Pathway Overview": "n/a" }, "update")).toContain(
      "T: Pathway Overview is blank -- kept existing pathwayDescription",
    );

    const geo = new Report();
    buildGeography("TH; ZZ", geo, "T");
    expect(geo.losses).toEqual(['T: geography dropped non-ISO country "ZZ"']);
  });

  it("keeps notes that lose nothing out of the list", () => {
    // A new pathway has nothing to lose: no sub-sheet rows leave its lists
    // empty, and blank Metric and Pathway Overview cells keep nothing.
    const fresh = build({ "Metric": "", "Pathway Overview": "" });
    expect(fresh.lines).toContain(
      "  - T: no key_features rows -- keyFeatures left empty",
    );
    expect(fresh.losses.join("\n")).not.toMatch(
      /left empty|Metric is blank|Pathway Overview/,
    );
    // An update with the cells filled in keeps nothing either.
    expect(
      build({ "Pathway Overview": "A new overview." }, "update").losses.join(
        "\n",
      ),
    ).not.toMatch(/Metric is blank|Pathway Overview/);

    const geo = new Report();
    buildGeography("JP; JP: [JP]", geo, "T");
    expect(geo.lines.join("\n")).toContain("kept once");
    expect(geo.losses).toEqual([]);

    const drivers = new Report();
    pickCoreDriversRow(
      [{ "Pathway ID": "T" }, { "Pathway ID": "T" }],
      drivers,
      "T",
    );
    expect(drivers.lines.join("\n")).toContain("read once");
    expect(drivers.losses).toEqual([]);
  });

  it("lists every note that says a value was dropped, skipped or kept", () => {
    const report = build(
      {
        "Regions": "",
        "Sectors": "Power; Moonbase",
        "Technology coverage": "Power: [Solar, Unobtanium]; Steel: [EAF]",
        "Metric": "Capacity; Vibes",
        "Pathway Type": "Sideways",
      },
      "update",
    );
    const lossy = report.lines
      .filter((l) => /dropped|skipped|kept existing|left out/.test(l))
      .map((l) => l.replace(/^ {2}- /, ""));
    expect(lossy.length).toBeGreaterThan(4);
    expect(report.losses).toEqual(expect.arrayContaining(lossy));
  });

  it("lists them again at the end of the report, or adds nothing", () => {
    const clean = new Report();
    clean.note("NEW  src/data/t/T.json");
    reportLosses(clean);
    expect(clean.lines).toEqual(["  - NEW  src/data/t/T.json"]);

    const report = new Report();
    report.loss("T: a");
    report.note("T: b");
    report.loss("T: c");
    reportLosses(report);
    expect(report.lines).toEqual([
      "  - T: a",
      "  - T: b",
      "  - T: c",
      "\n## Not taken from the workbook: 2",
      "  Each value below was dropped or skipped, or the site's old value was kept, " +
        "or a covered metric is missing from the Metric column. " +
        "Fix it in the workbook, ask a developer to add it to the site, or accept the loss. " +
        "The same item in several pathways is listed once, with their IDs.",
      "  - T: a",
      "  - T: c",
    ]);
  });

  it("lists a loss repeated across pathways once, with their IDs", () => {
    const report = new Report();
    const an =
      'geography region "Central America" dropped non-ISO code(s) {AN}';
    report.loss(`NGFS-A: ${an}`);
    report.loss('NGFS-A/metric: "Vibes" not in metric vocabulary -- dropped');
    report.loss(`NGFS-B: ${an}`);
    report.loss(`NGFS-C-2: ${an}`);
    report.loss('NGFS-C-2/metric: "Vibes" not in metric vocabulary -- dropped');
    report.loss("NGFS-B: Regions is blank -- kept existing geography");
    report.loss(`NGFS-B: ${an}`); // the same pathway twice counts once
    reportLosses(report);
    const section = report.lines.slice(
      report.lines.indexOf("\n## Not taken from the workbook: 3") + 2,
    );
    expect(section).toEqual([
      `  - ${an} -- in 3 pathways: NGFS-A, NGFS-B, NGFS-C-2`,
      '  - metric: "Vibes" not in metric vocabulary -- dropped -- in 2 pathways: NGFS-A, NGFS-C-2',
      "  - NGFS-B: Regions is blank -- kept existing geography",
    ]);
  });
});

describe("summaryLine (#1165)", () => {
  const plan = {
    created: 1,
    updated: 2,
    unchanged: 3,
    notYet: 4,
    notSelected: 5,
  };

  it("counts No change and Not yet rows without --only", () => {
    expect(summaryLine(plan, true, false)).toBe(
      'Would update 2 file(s), would create 1 new file(s). Left alone: 3 "No change", 4 "Not yet".',
    );
    expect(summaryLine(plan, false, false)).toBe(
      'Updated 2 file(s), created 1 new file(s). Left alone: 3 "No change", 4 "Not yet".',
    );
  });

  it("counts only the rows --only leaves out, with --only", () => {
    expect(summaryLine(plan, true, true)).toBe(
      "Would update 2 file(s), would create 1 new file(s). Left alone: 5 not in --only.",
    );
  });
});
