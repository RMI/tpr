import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  Report,
  publisherGroup,
  scenarioParts,
  canonicalKey,
  matchEnum,
  normalizeSector,
  splitList,
  ensurePeriod,
  isAbsent,
  resolveGeography,
  buildGeography,
  TARGETS,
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
  orphanSubRows,
  loadTargetFiles,
  readSheet,
  duplicateTargets,
  allowedGeographies,
  pickCoreDriversRow,
  validateBuiltDocs,
  reportUnrecognizedRows,
} from "./import-pathway-data.ts";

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

describe("publisherGroup", () => {
  it("maps each sheet's spelling to one group", () => {
    expect(publisherGroup("International Energy Agency (IEA)")).toBe("IEA");
    expect(publisherGroup("ASEAN Centre for Energy (ACE)")).toBe("ACE");
    expect(publisherGroup("ACE")).toBe("ACE");
    expect(publisherGroup("Canada Energy Regulator (CER)")).toBe("CER");
    expect(publisherGroup("CER")).toBe("CER");
    expect(
      publisherGroup("Quantified Carbon (QC), Clean Air Task Force (CATF)"),
    ).toBe("QC");
    expect(publisherGroup("QC, CATF")).toBe("QC");
    expect(publisherGroup("Quantified Carbon and Clean Air Task Force")).toBe(
      "QC",
    );
    expect(
      canonicalKey(
        "Quantified Carbon (QC), Clean Air Task Force (CATF)",
        "All Technologies (All Tech.)",
      ),
    ).toBe("QC:All Tech.:");
    expect(TARGETS["QC:All Tech.:"]).toMatchObject({
      file: "src/data/quantified-carbon-catf/QC-CATF-ALLTECH-2025.json",
    });
    expect(
      canonicalKey(
        "Quantified Carbon (QC), Clean Air Task Force (CATF)",
        "No CCS (No CCS)",
      ),
    ).toBe("QC:No CCS:");
    expect(TARGETS["QC:No CCS:"]).toMatchObject({
      file: "src/data/quantified-carbon-catf/QC-CATF-NOCCS-2025.json",
    });
    expect(
      canonicalKey(
        "Quantified Carbon (QC), Clean Air Task Force (CATF)",
        "No Nuclear (No Nucl.)",
      ),
    ).toBe("QC:No Nucl.:");
    expect(TARGETS["QC:No Nucl.:"]).toMatchObject({
      file: "src/data/quantified-carbon-catf/QC-CATF-NONUCL-2025.json",
    });
    expect(
      canonicalKey(
        "Quantified Carbon (QC), Clean Air Task Force (CATF)",
        "No Nuclear No CCS (No Nucl. No CCS)",
      ),
    ).toBe("QC:No Nucl. No CCS:");
    expect(TARGETS["QC:No Nucl. No CCS:"]).toMatchObject({
      file: "src/data/quantified-carbon-catf/QC-CATF-NONUCL-NOCCS-2025.json",
    });
    expect(
      publisherGroup(
        "Institut de l'énergie Trottier (IET), Polytechnique Montréal",
      ),
    ).toBe("IET");
    expect(publisherGroup("IET")).toBe("IET");
    expect(publisherGroup("Climate Change Committee (CCC)")).toBe("CCC");
    expect(publisherGroup("CCC")).toBe("CCC");
    expect(publisherGroup("National Energy System Operator (NESO)")).toBe(
      "NESO",
    );
    expect(publisherGroup("NESO")).toBe("NESO");
    // AGF must win over the SDSN check even though both live under un-sdsn-cw.
    expect(publisherGroup("ASEAN Green Future (AGF)")).toBe("AGF");
    expect(publisherGroup("UN SDSN, CW")).toBe("SDSN");
    expect(
      publisherGroup(
        "Center for Global Sustainability, University of Maryland (CGS), Institute for Essential Services Reform (IESR)",
      ),
    ).toBe("CGS");
    expect(publisherGroup("CGS, IESR")).toBe("CGS");
    expect(publisherGroup("CGS-IESR")).toBe("CGS");
    expect(
      publisherGroup("Network for Greening the Financial System (NGFS)"),
    ).toBe("NGFS");
    expect(
      publisherGroup(
        "University of Technology Sydney – Institute for Sustainable Futures (UTS ISF)",
      ),
    ).toBe("UTS");
    expect(publisherGroup("TransitionZero (TZ)")).toBe("TZ");
    expect(
      publisherGroup(
        "Electricity and Renewable Energy Authority of Viet Nam (EREA), Danish Energy Agency (DEA)",
      ),
    ).toBe("EREA");
    expect(publisherGroup("Some Unknown Org")).toBeNull();
  });

  it("maps the publisher names the data files carry", () => {
    for (const [label, group] of [
      ["European Commission, Joint Research Centre", "JRC"],
      ["Philippines Department of Energy", "PHDOE"],
      ["Department of Energy (DOE), Philippines", "PHDOE"],
      [
        "Sustainable Development Solutions Network and ClimateWorks Centre",
        "SDSN",
      ],
      [
        "Center for Global Sustainability and Institute for Essential Services Reform",
        "CGS",
      ],
      [
        "Network of Central Banks and Supervisors for Greening the Financial System",
        "NGFS",
      ],
      [
        "Institute for Sustainable Futures, University of Technology Sydney",
        "UTS",
      ],
      [
        "Electricity and Renewable Energy Authority in Viet Nam, Danish Energy Agency",
        "EREA",
      ],
      ["  International   Energy Agency ", "IEA"],
    ])
      expect(publisherGroup(label), label).toBe(group);
  });

  it("does not match another publisher by a loose substring (#1113)", () => {
    for (const label of [
      // Any country's energy department used to key as the Philippines'.
      "U.S. Department of Energy (DOE)",
      "Department of Energy",
      // Acronyms used to match inside other words.
      "Hieatt Institute",
      "JRCC Consulting",
      "Grace Energy",
      "CERN",
    ])
      expect(publisherGroup(label), label).toBeNull();
  });

  it("no longer sends the US DOE's REF row to the Philippines pathway", () => {
    expect(
      canonicalKey("U.S. Department of Energy (DOE)", "Reference case (REF)"),
    ).toBeNull();
    expect(
      canonicalKey("Philippines Department of Energy", "Reference case (REF)"),
    ).toBe("PHDOE:REF:");
  });
});

describe("duplicateTargets (#1113)", () => {
  const meta = (publisher: string, pathway: string) => ({
    "Name of Publisher": publisher,
    "Name of Pathway": pathway,
  });

  it("is quiet when every row has its own file", () => {
    expect(
      duplicateTargets([
        meta("Philippines Department of Energy", "Reference (REF)"),
        meta("Philippines Department of Energy", "Clean Energy (CES1)"),
        meta("Unknown Org", "Reference (REF)"),
      ]),
    ).toEqual([]);
  });

  it("names every row that resolves to the same file", () => {
    const errors = duplicateTargets([
      meta("Philippines Department of Energy", "Reference (REF)"),
      meta("DOE Philippines", "Reference case (REF)"),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("2 rows resolve to");
    expect(errors[0]).toContain("(key PHDOE:REF:)");
    expect(errors[0]).toContain(
      '"Philippines Department of Energy | Reference (REF)", "DOE Philippines | Reference case (REF)"',
    );
  });

  it("catches two keys mapped onto one file", () => {
    const errors = duplicateTargets(
      [meta("CCC", "Balanced Pathway (BP)"), meta("NESO", "Holistic (HT)")],
      {
        "CCC:BP:": { mode: "update", file: "same.json" },
        "NESO:HT:": { mode: "update", file: "same.json" },
      },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("2 rows resolve to same.json");
  });
});

describe("scenarioParts", () => {
  it("reads the trailing (CODE) and [CC]", () => {
    expect(scenarioParts("Current Policies Scenario (CPS)")).toEqual({
      code: "CPS",
      country: "",
    });
    expect(
      scenarioParts("Optimised More Ambitious Pathway (OMAP) [MM]"),
    ).toEqual({ code: "OMAP", country: "MM" });
  });
  it("derives JRC codes from names with no parenthetical", () => {
    expect(scenarioParts("Reference scenario").code).toBe("Reference");
    expect(scenarioParts("NDC-LTS scenario").code).toBe("NDC-LTS");
    expect(scenarioParts("1.5°C scenario").code).toBe("1.5°C");
    // ...which are the TARGETS keys, so such a row still finds its pathway.
    for (const name of [
      "Reference scenario",
      "NDC-LTS scenario",
      "1.5°C scenario",
    ]) {
      const key = canonicalKey("JRC", name);
      expect(key && TARGETS[key], `${name} -> ${key}`).toBeTruthy();
    }
  });
});

describe("canonicalKey", () => {
  it("joins the sheets across their name/publisher variations", () => {
    // "State" vs "States" typo in the sub-sheets must not break the join.
    expect(
      canonicalKey("ACE", "ASEAN Member State Targets Scenario (ATS)"),
    ).toBe("ACE:ATS:");
    expect(
      canonicalKey(
        "ASEAN Centre for Energy (ACE)",
        "ASEAN Member States Targets Scenario (ATS)",
      ),
    ).toBe("ACE:ATS:");
    expect(
      canonicalKey("Canada Energy Regulator (CER)", "Current Measures (CM)"),
    ).toBe("CER:CM:");
    expect(TARGETS["CER:CM:"]).toMatchObject({
      file: "src/data/canada-energy-regulator/CER-CM-2026.json",
    });
    // Every IET workbook row reaches its own file.
    for (const [name, code] of [
      ["Reference scenario (REF)", "REF"],
      ["Net-zero by 2050 scenario (NZ50)", "NZ50"],
      ["Net-zero by 2050, pessimistic SMR costs (NZ50PS)", "NZ50PS"],
    ]) {
      const key = canonicalKey(
        "Institut de l'énergie Trottier (IET), Polytechnique Montréal",
        name,
      );
      expect(key, name).toBe(`IET:${code}:`);
      expect(TARGETS[`IET:${code}:`], name).toMatchObject({
        file: `src/data/institut-energie-trottier/IET-${code}-2024.json`,
      });
    }
    expect(
      canonicalKey("Climate Change Committee (CCC)", "Balanced Pathway (BP)"),
    ).toBe("CCC:BP:");
    expect(TARGETS["CCC:BP:"]).toMatchObject({
      file: "src/data/climate-change-committee/CCC-BP-2025.json",
    });
    for (const [name, code] of [
      ["Holistic Transition (HT)", "HT"],
      ["Electric Engagement (EE)", "EE"],
      ["Hydrogen Evolution (HE)", "HE"],
      ["Falling Behind (FB)", "FB"],
      ["Ten Year Forecast (10YF)", "10YF"],
    ]) {
      const key = canonicalKey("National Energy System Operator (NESO)", name);
      expect(key, name).toBe(`NESO:${code}:`);
      expect(TARGETS[`NESO:${code}:`], name).toMatchObject({
        file: `src/data/national-energy-system-operator/NESO-${code}-2025.json`,
      });
    }
    // Myanmar and Laos OMAP resolve to distinct keys.
    expect(
      canonicalKey(
        "ASEAN Green Future (AGF)",
        "Optimised More Ambitious Pathway (OMAP) [MM]",
      ),
    ).toBe("AGF:OMAP:MM");
    expect(
      canonicalKey(
        "ASEAN Green Future (AGF)",
        "Optimized More Ambitious Policy (OMAP)",
      ),
    ).toBe("AGF:OMAP:");
  });

  it("keeps the WEO editions apart by the publication year", () => {
    const iea = "International Energy Agency (IEA)";
    const steps = "Stated Policies Scenario (STEPS)";
    expect(canonicalKey(iea, steps, "World Energy Outlook 2024")).toBe(
      "IEA:STEPS 2024:",
    );
    // Sub-sheets spell the same publication differently.
    expect(
      canonicalKey(iea, steps, "World Energy Outlook 2025 (WEO-2025)"),
    ).toBe("IEA:STEPS 2025:");
    // The edition year, not another year the title mentions first.
    expect(
      canonicalKey(iea, steps, "2025 update: World Energy Outlook 2024"),
    ).toBe("IEA:STEPS 2024:");
    // No year: matches no IEA target, so it is reported as unmatched.
    const noYear = canonicalKey(iea, steps, "World Energy Outlook");
    expect(noYear).toBe("IEA:STEPS:");
    expect(TARGETS[noYear!]).toBeUndefined();
    // Other publishers ignore the publication.
    expect(
      canonicalKey("UN SDSN, CW", "Existing Policy (EP MY)", "Report 2024"),
    ).toBe("SDSN:EP MY:");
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

describe("TARGETS", () => {
  it("matches every row of the current workbook's renamed SDSN spellings", () => {
    // The workbook now writes the Myanmar/Laos pathways as "UN SDSN, CW" with
    // the country inside the code. Under the old "AGF:...:MM" keys all seven
    // silently stopped matching, and the six Singapore files were never listed.
    for (const name of [
      "Existing Policies Pathway (EPP MM)",
      "Optimised More Ambitious Pathway (OMAP MM)",
      "Optimized More Ambitious Policy Scenario (OMAP LA)",
      "Existing Policy Scenario (EP LA)",
      "Baseline Scenario (BAS SG)",
      "Highly Ambitious Scenario 2 Simulated (HA2S SG)",
    ]) {
      const key = canonicalKey("UN SDSN, CW", name);
      expect(key && TARGETS[key], `${name} -> ${key}`).toBeTruthy();
    }
  });

  it("matches the Malaysia, Philippines and CGS/IESR rows", () => {
    const rows: [string, string][] = [
      ["UN SDSN, CW", "Existing Policy (EP MY)"],
      ["UN SDSN, CW", "Optimised More Ambitious Policy (OMAP MY)"],
      ["UN SDSN, CW", "Simulated Existing Policy Pathway (SEP PH)"],
      ["UN SDSN, CW", "Most Ambitious Policy Scenario 4 (MAP4 PH)"],
      [
        "Center for Global Sustainability, University of Maryland (CGS), Institute for Essential Services Reform (IESR)",
        "Business as Usual Scenario (BaU)",
      ],
      [
        "Center for Global Sustainability, University of Maryland (CGS), Institute for Essential Services Reform (IESR)",
        "1.5°C-Aligned Scenario (1.5°C)",
      ],
    ];
    for (const [publisher, name] of rows) {
      const key = canonicalKey(publisher, name);
      expect(key && TARGETS[key], `${name} -> ${key}`).toBeTruthy();
    }
  });

  it("matches the WEO 2024, JRC, UTS-ISF, TransitionZero and Viet Nam rows", () => {
    const rows: [string, string, string, string][] = [
      [
        "International Energy Agency (IEA)",
        "Announced Pledges Scenario (APS)",
        "World Energy Outlook 2024",
        "src/data/iea/IEA-APS-2024.json",
      ],
      [
        "International Energy Agency (IEA)",
        "Stated Policies Scenario (STEPS)",
        "World Energy Outlook 2025",
        "src/data/iea/IEA-STEPS-2025.json",
      ],
      [
        "JRC",
        "Reference Scenario (Reference)",
        "",
        "src/data/jrc/JRC-GECO-REFERENCE-2025.json",
      ],
      [
        "JRC",
        "1.5°C Scenario (1.5°C)",
        "",
        "src/data/jrc/JRC-GECO-1-5-2025.json",
      ],
      [
        "University of Technology Sydney – Institute for Sustainable Futures (UTS ISF)",
        "One Earth Climate Model (OECM) 1.5 °C pathway",
        "",
        "src/data/uts-isf/UTS-ISF-OECM-2024.json",
      ],
      [
        "TransitionZero (TZ)",
        "Indonesia Supergrid (ISG)",
        "",
        "src/data/transitionzero/TZ-ISG-2024.json",
      ],
      [
        "Electricity and Renewable Energy Authority of Viet Nam (EREA), Danish Energy Agency (DEA)",
        "Baseline scenario (BSL)",
        "",
        "src/data/vn-erea-dea/EREA-DEA-VN-BASELINE-2024.json",
      ],
      [
        "Electricity and Renewable Energy Authority of Viet Nam (EREA), Danish Energy Agency (DEA)",
        "Net-Zero+ variation (NZ+)",
        "",
        "src/data/vn-erea-dea/EREA-DEA-NZPLUS-2024.json",
      ],
    ];
    for (const [publisher, name, publication, file] of rows) {
      const key = canonicalKey(publisher, name, publication);
      expect(key && TARGETS[key]?.file, `${name} -> ${key}`).toBe(file);
    }
  });

  it("gives each NGFS scenario and model its own pathway", () => {
    const ngfs = "Network for Greening the Financial System (NGFS)";
    const ids = new Set<string>();
    for (const name of [
      "Below 2°C, GCAM 6.0 NGFS (B2C GCAM)",
      "Below 2°C, MESSAGEix-GLOBIOM 2.0-M-R12-NGFS (B2C MESSAGE)",
      "Net Zero 2050, REMIND-MAgPIE 3.3-4.8 (NZ2050 REMIND)",
    ]) {
      const key = canonicalKey(ngfs, name);
      const target = key ? TARGETS[key] : undefined;
      expect(target?.mode, `${name} -> ${key}`).toBe("new");
      if (target?.mode === "new") ids.add(target.id);
    }
    expect(ids).toEqual(
      new Set([
        "NGFS-B2C-GCAM-2024",
        "NGFS-B2C-MESSAGE-2024",
        "NGFS-NZ2050-REMIND-2024",
      ]),
    );
    expect(
      Object.keys(TARGETS).filter((k) => k.startsWith("NGFS:")),
    ).toHaveLength(21);
  });

  it("rebuilds every new pathway from a template that exists", async () => {
    const { access } = await import("node:fs/promises");
    for (const t of Object.values(TARGETS))
      if (t.mode === "new")
        await expect(access(t.templateFile)).resolves.toBeUndefined();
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
          { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
          meta(over),
          sub,
          null,
          null,
          r,
        ),
      );

    it("accepts every field at its limit", () => {
      expect(
        newDoc({
          // Cookbook format: geography suffix inside the brackets, counted in the 20.
          "Name of Pathway": `${"a".repeat(177)} (${"B".repeat(17)} ID)`,
          "Name of publication": "p".repeat(200),
          "Description": text(100),
          "Pathway Overview": text(2500),
        }),
      ).toBe("");
    });

    it("errors on each field one over its limit", () => {
      expect(newDoc({ "Name of Pathway": `${"a".repeat(194)} (CODE)` })).toBe(
        "T/name: 201 chars > 200 -- shorten it in the workbook",
      );
      expect(
        newDoc({ "Name of Pathway": "Plan (Indonesia on-grid power)" }),
      ).toContain(
        'T/name: short name "(Indonesia on-grid power)": 23 chars > 20',
      );
      expect(newDoc({ "Name of publication": "p".repeat(201) })).toContain(
        "T/publication.title: 201 chars > 200",
      );
      expect(newDoc({ Description: text(101) })).toContain(
        "T/description: 101 chars > 100",
      );
      expect(newDoc({ "Pathway Overview": text(2501) })).toContain(
        "T/pathwayDescription: 2501 chars > 2500",
      );
    });

    it("does not check the name, description or publication of an update, which keeps its own", () => {
      const errors = errorsOf((r) =>
        buildDoc(
          { mode: "update", file: "T.json" },
          meta({
            "Name of Pathway": `${"a".repeat(300)} (${"B".repeat(30)})`,
            "Name of publication": "p".repeat(300),
            "Description": text(150),
          }),
          sub,
          { id: "T", name: { full: "Kept" }, description: "Kept." },
          null,
          r,
        ),
      );
      expect(errors).toBe("");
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
        { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
        {
          "Name of Pathway": "Scenario (S)",
          "Description": "A short description.",
          "Sectors": "Power",
          "Technology coverage": tech,
          "Metric": metric,
        },
        sub,
        null,
        null,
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
      { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
      {
        "Name of Pathway": "Scenario (S)",
        "Description": "A short description.",
        "Sectors": "Power; Steel",
        "Technology coverage": "Coal; Gas",
      },
      EMPTY_SUB,
      null,
      null,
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
        { mode: "update", file: "T.json" },
        { "Sectors": sectors, "Technology coverage": tech },
        EMPTY_SUB,
        { id: "T" },
        null,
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
      { mode: "update", file: "T.json" },
      { ...VALID, ...cells },
      EMPTY_SUB,
      EXISTING,
      null,
      report,
    );
    return { doc, notes: report.lines.join("\n"), errors: report.errors };
  };
  const create = (cells: Record<string, string>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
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

describe("a new pathway's name and description (#1128 I9)", () => {
  const create = (cells: Record<string, string>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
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
      null,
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
      "T: Name of Pathway is blank -- a new pathway needs one",
    ]);
  });

  it("refuses a name that is only a code", () => {
    expect(create({ "Name of Pathway": "(CPS)" }).errors).toEqual([
      'T: Name of Pathway "(CPS)" is only a code -- a new pathway needs a full name',
    ]);
  });

  it.each(["", "  ", "NULL"])("refuses a blank description %j", (cell) => {
    expect(create({ Description: cell }).errors).toEqual([
      "T: Description is blank -- a new pathway needs one",
    ]);
  });

  it("leaves an update's own name and description alone", () => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "update", file: "T.json" },
      { "Sectors": "Power", "Name of Pathway": "", "Description": "" },
      EMPTY_SUB,
      { id: "T", name: { full: "Kept", short: "K" }, description: "Kept." },
      null,
      report,
    );
    expect(report.errors).toEqual([]);
    expect(doc.name).toEqual({ full: "Kept", short: "K" });
    expect(doc.description).toBe("Kept.");
  });
});

describe("template links for a new pathway (#1005)", () => {
  const FOLDER_AND_FILE = "https://iea.org/2024/10/weo-2024.pdf";
  const FILE_ONLY = "https://iea.org/reports/weo-2024";
  const NO_YEAR = "https://iea.org/data-and-statistics";
  const create = (yearCell: string) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "new", file: "T.json", id: "T", templateFile: "t.json" },
      {
        "Name of Pathway": "Scenario (S)",
        "Description": "A short description.",
        "Sectors": "Power",
        "Regions": "TH",
        "Pathway Type": "Exploratory",
        "Year of Publication": yearCell,
      },
      EMPTY_SUB,
      null,
      {
        publication: {
          year: 2024,
          links: [
            { url: FOLDER_AND_FILE },
            { url: FILE_ONLY },
            { url: NO_YEAR },
          ],
        },
      },
      report,
    );
    const links = (doc.publication as { links: { url: string }[] }).links;
    return { urls: links.map((l) => l.url), notes: report.lines.join("\n") };
  };

  it("lists every link it rewrites, for someone to check", () => {
    const { urls, notes } = create("2025");
    expect(urls[1]).toBe("https://iea.org/reports/weo-2025");
    expect(notes).toContain(
      `T/publication.links: rewrote "${FILE_ONLY}" -> "https://iea.org/reports/weo-2025" -- check it resolves`,
    );
  });

  it("flags a rewritten link that still mentions the template's year", () => {
    const { urls, notes } = create("2025");
    // Only the first occurrence changes: here, the folder date.
    expect(urls[0]).toBe("https://iea.org/2025/10/weo-2024.pdf");
    expect(notes).toContain(
      `rewrote "${FOLDER_AND_FILE}" -> "https://iea.org/2025/10/weo-2024.pdf" (it still mentions 2024) -- check it resolves`,
    );
  });

  it("lists a link copied unchanged from another edition's template", () => {
    const { urls, notes } = create("2025");
    expect(urls[2]).toBe(NO_YEAR);
    expect(notes).toContain(
      `T/publication.links: kept "${NO_YEAR}" from the 2024 template unchanged -- check it is right for 2025`,
    );
  });

  it("says nothing about links when the template is the same edition", () => {
    const { urls, notes } = create("2024");
    expect(urls).toEqual([FOLDER_AND_FILE, FILE_ONLY, NO_YEAR]);
    expect(notes).not.toContain("publication.links");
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
  const META = { Sectors: "Power" };
  const UPDATE = { mode: "update", file: "T.json" } as const;
  const NEW = {
    mode: "new",
    file: "T.json",
    id: "T",
    templateFile: "t.json",
  } as const;

  it("keeps an update's existing values for every empty sheet, and says so", () => {
    const report = new Report();
    const doc = buildDoc(UPDATE, META, EMPTY_SUB, EXISTING, null, report);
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
      null,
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
    const doc = buildDoc(NEW, META, EMPTY_SUB, null, null, report);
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
    const doc = buildDoc(UPDATE, META, EMPTY_SUB, { id: "T" }, null, report);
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
      const doc = buildDoc(UPDATE, META, STEEL_ONLY, EXISTING, null, report);
      expect(doc.dataAvailability).toEqual(EXISTING.dataAvailability);
      expect(report.lines.join("\n")).toContain(
        "T: no usable data_availability rows -- kept existing dataAvailability",
      );
    });

    it("leaves a new pathway without one", () => {
      const report = new Report();
      const doc = buildDoc(NEW, META, STEEL_ONLY, null, null, report);
      expect(doc).not.toHaveProperty("dataAvailability");
    });
  });
});

describe("metric list", () => {
  const sub = EMPTY_SUB;
  const update = (metricCell: string, existing: Record<string, unknown>) => {
    const report = new Report();
    const doc = buildDoc(
      { mode: "update", file: "T.json" },
      { Sectors: "Power", Metric: metricCell },
      sub,
      { id: "T", ...existing },
      null,
      report,
    );
    return { metric: doc.metric, notes: report.lines.join("\n") };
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
    const { notes } = update("Power: [Absolute emissions]", {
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
    const doc = buildDoc(
      { mode: "update", file: FILE },
      {
        Sectors: (existing.sectors as { name: string }[])
          .map((s) => s.name)
          .join("; "),
        Regions: "PH",
      },
      EMPTY_SUB,
      existing,
      null,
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

describe("reportUnrecognizedRows (#993)", () => {
  const UNMATCHED = ["Some Org | Plan (P) (key=?)"];
  const ORPHANS = ["key_features: IEA | STEPS (key=IEA:STEPS:)"];

  it("is quiet when every row was placed", () => {
    const report = new Report();
    reportUnrecognizedRows([], [], false, report);
    expect(report.errors).toEqual([]);
    expect(report.lines).toEqual([]);
  });

  it("stops the import on unrecognised rows by default, one error per kind", () => {
    const report = new Report();
    reportUnrecognizedRows(UNMATCHED, ORPHANS, false, report);
    expect(report.errors).toEqual([
      "1 workbook metadata row(s) with no TARGETS entry: Some Org | Plan (P) (key=?)" +
        " -- add a TARGETS entry, or fix the publisher or pathway name," +
        " or re-run with --allow-unmatched to skip them",
      "1 sub-sheet row(s) matching no metadata row: key_features: IEA | STEPS (key=IEA:STEPS:)" +
        " -- fix the publisher or pathway name to match the metadata row," +
        " or re-run with --allow-unmatched to skip them",
    ]);
    expect(report.lines).toEqual([]);
  });

  it("lists and skips them with --allow-unmatched", () => {
    const report = new Report();
    reportUnrecognizedRows(UNMATCHED, ORPHANS, true, report);
    expect(report.errors).toEqual([]);
    expect(report.lines).toEqual([
      "  - 1 workbook metadata row(s) with no TARGETS entry: Some Org | Plan (P) (key=?) -- not imported (--allow-unmatched)",
      "  - 1 sub-sheet row(s) matching no metadata row: key_features: IEA | STEPS (key=IEA:STEPS:) -- not imported (--allow-unmatched)",
    ]);
  });
});

describe("rows the import would otherwise lose without a word", () => {
  const row = (pathway: string, publication = "World Energy Outlook 2025") => ({
    "Name of Publisher": "International Energy Agency (IEA)",
    "Name of publication": publication,
    "Name of Pathway": pathway,
  });

  it("reports sub-sheet rows that belong to no metadata row", () => {
    const orphans = orphanSubRows([row("Stated Policies Scenario (STEPS)")], {
      key_features: [
        row("Stated Policies Scenario (STEPS)"),
        // Year-less title: keys to "IEA:STEPS:", which no metadata row has.
        row("Stated Policies Scenario (STEPS)", "World Energy Outlook"),
        row("Stated Policies Scenario (STEPS)", "World Energy Outlook"),
      ],
      core_drivers: [row("Stated Policies Scenario (STEPS)")],
    });
    expect(orphans).toEqual([
      "key_features: International Energy Agency (IEA) | Stated Policies Scenario (STEPS) (key=IEA:STEPS:)",
    ]);
  });

  it("stops on a new pathway whose template is missing", async () => {
    const report = new Report();
    const files = await loadTargetFiles(
      "T:NEW:",
      {
        mode: "new",
        file: "T.json",
        id: "T",
        templateFile: "does/not/exist.json",
      },
      report,
    );
    expect(files).toBeNull();
    expect(report.errors.join("\n")).toContain(
      "template does/not/exist.json for T:NEW: not found or unreadable",
    );
  });

  it("refuses to update a file that is not on the v2 schema", async () => {
    const dir = await mkdtemp(join(tmpdir(), "import-pathway-"));
    const file = join(dir, "T.json");
    const v1 = "http://pathways.rmi.org/schema/pathwayMetadata.v1.json";
    try {
      await writeFile(file, JSON.stringify({ $schema: v1, id: "T" }));
      const report = new Report();
      const files = await loadTargetFiles(
        "T:OLD:",
        { mode: "update", file },
        report,
      );
      expect(files).toBeNull();
      expect(report.errors.join("\n")).toContain(
        `T:OLD:: target file ${file} has $schema "${v1}"`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("loads a v2 file for update", async () => {
    const report = new Report();
    const files = await loadTargetFiles(
      "T:V2:",
      { mode: "update", file: "testdata/valid/pathwayMetadata_v2_full.json" },
      report,
    );
    expect(files?.existing?.$schema).toBe(
      "http://pathways.rmi.org/schema/pathwayMetadata.v2.json",
    );
    expect(report.errors).toEqual([]);
  });

  it("never lets a partly unreadable Metric cell remove an update's metrics", () => {
    const update = (cell: string, metric: string[]) => {
      const report = new Report();
      const doc = buildDoc(
        { mode: "update", file: "T.json" },
        { Sectors: "Power", Metric: cell },
        EMPTY_SUB,
        { id: "T", metric },
        null,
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
