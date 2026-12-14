/**
 * Import pathway metadata from the working Excel workbook into v2 JSON (#860).
 * Reads the values out of `pathway_data_prepared.xlsx` and writes them onto the
 * metadata files.
 *
 *   npx ts-node --esm scripts/import-pathway-data.ts --dry-run
 *   npx ts-node --esm scripts/import-pathway-data.ts
 *   npx ts-node --esm scripts/import-pathway-data.ts --xlsx other.xlsx --sheet-prefix pathway_
 *   npx ts-node --esm scripts/import-pathway-data.ts --dry-run --allow-unmatched
 *
 * A workbook row the import cannot place -- a metadata row with no TARGETS
 * entry, or a sub-sheet row matching no metadata row -- stops the import (#993).
 * `--allow-unmatched` lists and skips such rows instead, for a workbook that
 * holds pathways not ready to import.
 *
 * Then run `npm run schema:check` and prettier over the written src/data JSON.
 *
 * This is a development tool, not a runtime path. It prints a report of
 * everything it could not map cleanly (unresolved scopes, enum/vocabulary
 * mismatches), and stops on authoring errors -- over-length prose (the
 * cookbook's limits, tpr-tpc decision 0028), conflicting rows, Excel error
 * cells, and any built file that `npm run schema:check` would reject
 * (validateBuiltDocs). When there are none it writes every file, or none
 * (commitWrites).
 *
 * Sheet names are parameterized (`--sheet-prefix`, default `draft_`) because the
 * final `pathway_*` sheets are not populated yet; switch the prefix once they are.
 *
 * TARGETS lists every pathway metadata file in src/data -- updates to existing
 * files, and the files new pathways create from a template. So the next import
 * overwrites any hand edit to these files: correct the workbook instead. Region
 * memberships come from each pathway's Regions cell.
 *
 * The workbook has no column for `sectors[].segments` or
 * `dataAvailability.overall`, so an update does not carry them over (#1128).
 * No file uses either today; one that starts to needs a column first.
 */
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { commitWrites } from "./commit-writes.ts";
import isoCountries from "i18n-iso-countries";
import {
  availabilityMetricsForSector,
  SECTORS_BY_KEY,
  technologyBelongsToSector,
} from "../src/utils/timeseriesTaxonomy.ts";
import {
  isForbiddenKeyFeatureSector,
  type KeyFeatureKey,
} from "../src/utils/keyFeatureRules.ts";
import { validateFilesBySchema } from "../src/utils/validateData.ts";
import { validateScopedEntries } from "../src/utils/validateScopes.ts";
import { commonSchemas } from "../src/schema/common/index.ts";
import type { PathwayMetadataV2 } from "../src/types/pathwayMetadata.v2.d.ts";
import countryCodeSchema from "../src/schema/common/countryCode.v1.json" with { type: "json" };
import pathwayMetadataV2Schema from "../src/schema/pathwayMetadata.v2.json" with { type: "json" };
import sectorSchema from "../src/schema/common/sector.v1.json" with { type: "json" };
import technologySchema from "../src/schema/common/technology.v1.json" with { type: "json" };
import metricSchema from "../src/schema/common/metric.v1.json" with { type: "json" };
import emissionsScopeSchema from "../src/schema/common/emissionsScope.v1.json" with { type: "json" };
import dataAvailabilitySchema from "../src/schema/common/dataAvailability.v1.json" with { type: "json" };
import dataAvailabilityMetricSchema from "../src/schema/common/dataAvailabilityMetric.v1.json" with { type: "json" };
import sectorSegmentSchema from "../src/schema/common/sectorSegment.v1.json" with { type: "json" };

/** Valid ISO 3166-1 alpha-2 codes, from the schema (rejects e.g. "XK"). */
const VALID_COUNTRIES = new Set<string>(
  (countryCodeSchema as { enum?: string[] }).enum ?? [],
);

const V2_ID =
  (pathwayMetadataV2Schema as { $id?: string }).$id ??
  "http://pathways.rmi.org/schema/pathwayMetadata.v2.json";

/** Widest sentinels, mirroring src/utils/validateScopes.ts. */
const ACROSS_SECTORS = "across sectors";
const GLOBAL_SCOPE = "Global";
const ACROSS_REGIONS = "across regions";

/**
 * Workbook sheet selection -- the single source of truth. The data is not
 * finalized, so this is expected to change:
 *  - `SHEET_PREFIX` picks which set to read. It currently reads the populated
 *    `draft_` sheets; change it to `"pathway_"` (or override for one run with
 *    `--sheet-prefix pathway_`) once the final sheets are filled in.
 *  - `SHEET_BASENAMES` maps each logical sheet to its un-prefixed name; edit
 *    here if a sheet is renamed.
 *  - The `draft_` sheets carry two header rows (row 1 is a prose instruction);
 *    the final `pathway_` sheets carry one. `TWO_HEADER_ROW_PREFIX` selects that.
 */
const SHEET_PREFIX = "draft_";
const TWO_HEADER_ROW_PREFIX = "draft_";
const SHEET_BASENAMES = {
  metadata: "metadata",
  keyFeatures: "key_features",
  coreDrivers: "core_drivers",
  dependencies: "dependencies",
  dataAvailability: "data_availability",
} as const;

// --------------------------------------------------------------------------
// Controlled vocabularies, read from src/schema/** at load time so they cannot
// drift from the schema this output must validate against. Only the Excel-to-
// schema *mappings* below are literals -- those have no schema representation.
// --------------------------------------------------------------------------

/** Just enough of the JSON Schema shape to pull enums out of. */
type SchemaNode = {
  enum?: string[];
  type?: string;
  $ref?: string;
  anyOf?: SchemaNode[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  $defs?: Record<string, SchemaNode>;
  definitions?: Record<string, SchemaNode>;
};

/** The `displayName` enum of a common vocabulary schema (sector/tech/metric). */
function displayNameEnum(schema: SchemaNode): string[] {
  return (schema.$defs ?? schema.definitions ?? {}).displayName?.enum ?? [];
}

const SECTORS = displayNameEnum(sectorSchema as SchemaNode);
const METRICS = displayNameEnum(metricSchema as SchemaNode);
const TECHNOLOGIES = displayNameEnum(technologySchema as SchemaNode);

/** dataAvailability vocabularies (#870), read from the schema like the rest. */
const DA_DEFS = (dataAvailabilitySchema as SchemaNode).$defs ?? {};
const DA_METRICS = displayNameEnum(dataAvailabilityMetricSchema as SchemaNode);
const SEGMENTS = displayNameEnum(sectorSegmentSchema as SchemaNode);
const TIME_RESOLUTIONS = DA_DEFS.timeResolution?.enum ?? [];
const DATA_FORMATS = DA_DEFS.dataFormat?.enum ?? [];
const GRANULARITY_VALUES = [
  ...(DA_DEFS.granularityBreakdown?.enum ?? []),
  ...TECHNOLOGIES,
];
/** Sentinels shared by the list-valued fields; never resolved as places. */
const DA_SENTINELS = ["Unspecified", "Not covered"];

const V2_PROPS = (pathwayMetadataV2Schema as SchemaNode).properties ?? {};
const PATHWAY_TYPES = V2_PROPS.pathwayType?.enum ?? [];
const EVIDENCE_TYPES =
  V2_PROPS.dependencies?.items?.properties?.evidence_type?.enum ?? [];

/**
 * Per-field keyFeatures value enums, read straight from the v2 schema. A field's
 * `value` takes one of four shapes:
 *
 *  - an inline enum (most fields);
 *  - an array of enum strings (policyTypes / newTechnologiesIncluded);
 *  - a `$ref` to a shared enum schema;
 *  - an `anyOf` composing a `$ref` with an inline enum — emissionsScope, which
 *    draws its gas vocabulary from `emissionsScope.v1.json` (shared with
 *    pathwayTimeseries.v2) and adds the scope sentinel locally.
 *
 * The last shape is why `membersOf` is recursive rather than a branch per case.
 * Returning `[]` for an unrecognised shape is what it used to do for an
 * unhandled one, and it fails quietly: `matchEnum` then rejects every cell and
 * the whole field is dropped from every pathway. Hence the assertion below.
 *
 * KF_ARRAY_FIELDS records which fields are arrays.
 */
const REF_ENUMS: Record<string, string[]> = {
  "emissionsScope.v1.json": (emissionsScopeSchema as SchemaNode).enum ?? [],
};

function membersOf(node: SchemaNode | undefined): readonly string[] {
  if (!node) return [];
  if (node.enum) return node.enum;
  if (node.$ref) return REF_ENUMS[node.$ref.split("/").pop() ?? ""] ?? [];
  if (node.anyOf) return node.anyOf.flatMap(membersOf);
  return [];
}

const KF_SCALAR_ENUMS: Record<string, readonly string[]> = {};
const KF_ARRAY_ENUMS: Record<string, readonly string[]> = {};
const KF_ARRAY_FIELDS = new Set<string>();
for (const [field, spec] of Object.entries(
  V2_PROPS.keyFeatures?.properties ?? {},
)) {
  const value = spec.items?.properties?.value;
  if (!value) continue;
  if (value.type === "array") {
    KF_ARRAY_ENUMS[field] = membersOf(value.items);
    KF_ARRAY_FIELDS.add(field);
  } else {
    KF_SCALAR_ENUMS[field] = membersOf(value);
  }
}

// An empty vocabulary is never legitimate, and silently means "drop every value
// this field has". Better to refuse to run than to emit 60 files quietly
// missing a field.
for (const [field, members] of [
  ...Object.entries(KF_SCALAR_ENUMS),
  ...Object.entries(KF_ARRAY_ENUMS),
]) {
  if (members.length === 0) {
    throw new Error(
      `keyFeatures.${field}: could not read a value vocabulary out of the v2` +
        ` schema. Extend membersOf() to cover its 'value' shape -- leaving it` +
        ` empty would drop every ${field} cell in the workbook.`,
    );
  }
}
for (const [name, members] of Object.entries({
  dataAvailabilityMetric: DA_METRICS,
  sectorSegment: SEGMENTS,
  timeResolution: TIME_RESOLUTIONS,
  dataFormat: DATA_FORMATS,
})) {
  if (members.length === 0) {
    throw new Error(
      `dataAvailability: the ${name} vocabulary read empty from the schema --` +
        ` every availability row would be dropped.`,
    );
  }
}

/** Excel key_features column header -> v2 keyFeatures field name. */
const KF_COLUMN_TO_FIELD: Record<string, string> = {
  "Emissions trajectory": "emissionsTrajectory",
  "Energy efficiency": "energyEfficiency",
  "Energy demand": "energyDemand",
  "Electrification": "electrification",
  "Policy types": "policyTypes",
  "Technology cost trend": "technologyCostTrend",
  "Emissions scope": "emissionsScope",
  "Policy ambition": "policyAmbition",
  "Technology costs detail": "technologyCostsDetail",
  "New technologies included": "newTechnologiesIncluded",
  "Investment needs": "investmentNeeds",
};

/** Excel core_drivers column header -> v2 coreDrivers field name. */
const CORE_DRIVER_COLUMNS: Array<[string, string]> = [
  ["Policy", "policies"],
  ["Emissions targets", "emissionsTargets"],
  ["Technology costs", "technologyCosts"],
  ["Investment trend", "investmentChange"],
  ["Macroeconomic trends", "macroeconomicDrivers"],
  ["Behavioral shifts", "behavioralShifts"],
  ["Other drivers", "otherDrivers"],
];

/** Excel dependency dimension column -> schema `dependency_name` enum value. */
const DEPENDENCY_COLUMNS: Array<[string, string]> = [
  ["Policy Strategy", "Policy strategy"],
  ["Regulatory framework", "Regulatory framework"],
  ["Market and economics", "Market and economics"],
  ["Public acceptance", "Public acceptance"],
  ["Consumer and client behavior", "Consumer and client behavior"],
  ["Infrastructure and logistics", "Infrastructure and logistics"],
  ["Technology", "Technology"],
  ["Resource availability", "Resource availability"],
  [
    "Environmental impacts and ecosystem services",
    "Environmental impacts and ecosystem services",
  ],
  ["Labor availability", "Labor availability"],
];

/**
 * Geography tokens that keyFeatures rows use but the metadata `Regions` cell
 * spells differently. Only applied when the canonical form is a geography the
 * pathway actually declares, so it can never widen coverage.
 */
const GEO_ALIASES: Record<string, string> = {
  "eu": "European Union",
  "european union": "EU",
};

// --------------------------------------------------------------------------
// Row -> target file mapping, keyed as canonicalKey() builds it: the only
// stable join key across sheets is (publisher group, scenario code,
// country), since pathway-name strings and publisher labels vary between
// sheets (e.g. "State" vs "States" in ATS). IEA keys also carry the WEO
// edition year, because the workbook holds both WEO 2024 and WEO 2025 under
// the same scenario codes. The 2025 rows create new files and the 2024 rows
// update the existing ones, per the "keep both" decision. Everyone else maps
// 1:1 onto an existing file and is updated in place.
// --------------------------------------------------------------------------

type Target =
  | { mode: "update"; file: string; note?: string }
  | {
      mode: "new";
      file: string;
      id: string;
      templateFile: string;
      note?: string;
    };

export const TARGETS: Record<string, Target> = {
  // IEA World Energy Outlook 2025 -- new edition, new files.
  "IEA:CPS 2025:": {
    mode: "new",
    file: "src/data/iea/IEA-CPS-2025.json",
    id: "IEA-CPS-2025",
    templateFile: "src/data/iea/IEA-STEPS-2024.json",
    note: "new WEO-2025 scenario (no 2024 equivalent)",
  },
  "IEA:STEPS 2025:": {
    mode: "new",
    file: "src/data/iea/IEA-STEPS-2025.json",
    id: "IEA-STEPS-2025",
    templateFile: "src/data/iea/IEA-STEPS-2024.json",
    note: "WEO-2025 edition; IEA-STEPS-2024 kept",
  },
  "IEA:NZE 2025:": {
    mode: "new",
    file: "src/data/iea/IEA-NZE-2025.json",
    id: "IEA-NZE-2025",
    templateFile: "src/data/iea/IEA-NZE-2024.json",
    note: "WEO-2025 edition; IEA-NZE-2024 kept",
  },
  // IEA World Energy Outlook 2024 -- already v2, refreshed.
  "IEA:STEPS 2024:": {
    mode: "update",
    file: "src/data/iea/IEA-STEPS-2024.json",
  },
  "IEA:APS 2024:": { mode: "update", file: "src/data/iea/IEA-APS-2024.json" },
  "IEA:NZE 2024:": { mode: "update", file: "src/data/iea/IEA-NZE-2024.json" },
  // ACE 8th ASEAN Energy Outlook -- already v2, refreshed.
  "ACE:BAS:": {
    mode: "update",
    file: "src/data/asean-centre-for-energy/ACE-BAS-2024.json",
  },
  "ACE:ATS:": {
    mode: "update",
    file: "src/data/asean-centre-for-energy/ACE-ATS-2024.json",
  },
  "ACE:RAS:": {
    mode: "update",
    file: "src/data/asean-centre-for-energy/ACE-RAS-2024.json",
  },
  "ACE:CNS:": {
    mode: "update",
    file: "src/data/asean-centre-for-energy/ACE-CNS-2024.json",
  },
  // Canada Energy Regulator -- Canada's Energy Future 2026.
  "CER:CM:": {
    mode: "update",
    file: "src/data/canada-energy-regulator/CER-CM-2026.json",
  },
  "CER:Higher:": {
    mode: "update",
    file: "src/data/canada-energy-regulator/CER-HIGHER-2026.json",
  },
  "CER:Lower:": {
    mode: "update",
    file: "src/data/canada-energy-regulator/CER-LOWER-2026.json",
  },
  "CER:CNZ:": {
    mode: "update",
    file: "src/data/canada-energy-regulator/CER-CNZ-2026.json",
  },
  // Institut de l'énergie Trottier -- Canadian Energy Outlook, 3rd edition (2024).
  "IET:REF:": {
    mode: "update",
    file: "src/data/institut-energie-trottier/IET-REF-2024.json",
  },
  "IET:NZ50:": {
    mode: "update",
    file: "src/data/institut-energie-trottier/IET-NZ50-2024.json",
  },
  "IET:NZ50PS:": {
    mode: "update",
    file: "src/data/institut-energie-trottier/IET-NZ50PS-2024.json",
  },
  // Climate Change Committee -- The Seventh Carbon Budget (UK, 2025).
  "CCC:BP:": {
    mode: "update",
    file: "src/data/climate-change-committee/CCC-BP-2025.json",
  },
  "CCC:BL:": {
    mode: "update",
    file: "src/data/climate-change-committee/CCC-BL-2025.json",
  },
  // National Energy System Operator -- Future Energy Scenarios 2025 (GB).
  "NESO:HT:": {
    mode: "update",
    file: "src/data/national-energy-system-operator/NESO-HT-2025.json",
  },
  "NESO:EE:": {
    mode: "update",
    file: "src/data/national-energy-system-operator/NESO-EE-2025.json",
  },
  "NESO:HE:": {
    mode: "update",
    file: "src/data/national-energy-system-operator/NESO-HE-2025.json",
  },
  "NESO:FB:": {
    mode: "update",
    file: "src/data/national-energy-system-operator/NESO-FB-2025.json",
  },
  "NESO:10YF:": {
    mode: "update",
    file: "src/data/national-energy-system-operator/NESO-10YF-2025.json",
  },
  // UN SDSN / ClimateWorks -- Thailand.
  "SDSN:EXT TH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-EXT-TH-2024.json",
  },
  "SDSN:MAP TH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP-TH-2024.json",
  },
  "SDSN:NZE TH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-NZE-TH-2024.json",
  },
  // Philippines DOE. Excel Year of Publication is 2024 while the repo ids say
  // 2023 (id uses the plan's base year); same single report, so update in place.
  "PHDOE:REF:": {
    mode: "update",
    file: "src/data/philippines-department-of-energy/PHDOE-REFERENCE-2023.json",
    note: "Excel year 2024 vs repo id year 2023 (same report)",
  },
  "PHDOE:CES1:": {
    mode: "update",
    file: "src/data/philippines-department-of-energy/PHDOE-CES1-2023.json",
    note: "Excel year 2024 vs repo id year 2023 (same report)",
  },
  "PHDOE:CES2:": {
    mode: "update",
    file: "src/data/philippines-department-of-energy/PHDOE-CES2-2023.json",
    note: "Excel year 2024 vs repo id year 2023 (same report)",
  },
  // ASEAN Green Future -- stored under un-sdsn-cw. The workbook now publishes
  // these as "UN SDSN, CW" with the country inside the code ("EPP MM"), not as
  // "ASEAN Green Future ... [MM]", so the keys follow that spelling. Under the
  // old keys all seven silently stopped matching.
  "SDSN:EPP MM:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-EPP-MM-2025.json",
  },
  "SDSN:OEPP MM:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-OEPP-MM-2025.json",
  },
  "SDSN:OMAP MM:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-OMAP-MM-2025.json",
  },
  "SDSN:EP LA:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-EP-LA-2025.json",
  },
  "SDSN:OEP LA:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-OEP-LA-2025.json",
  },
  "SDSN:MAP LA:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP-LA-2025.json",
  },
  "SDSN:OMAP LA:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-OMAP-LA-2025.json",
  },
  // UN SDSN / ClimateWorks -- Singapore. Existing files, updated in place.
  "SDSN:BAS SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-BAS-SG-2024.json",
  },
  "SDSN:BAU SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-BAU-SG-2024.json",
  },
  "SDSN:HA1S SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-HA1S-SG-2024.json",
  },
  "SDSN:HA2S SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-HA2S-SG-2024.json",
  },
  "SDSN:HA1O SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-HA1O-SG-2024.json",
  },
  "SDSN:HA2O SG:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-HA2O-SG-2024.json",
  },
  // UN SDSN / ClimateWorks -- Malaysia. The workbook carries the Phase 2.2
  // report, which replaces Phase 2.1. EP MY keeps its id and file but is
  // rebuilt as "new" so its name, description and publication come from the
  // workbook rather than the 2.1 file. All three take the publisher block from
  // EP MY, whose links point at the 2.2 report. The 2.1-only MAP MY and
  // MAP1 MY pathways have been removed: 2.2 has no counterpart for them.
  "SDSN:EP MY:": {
    mode: "new",
    file: "src/data/un-sdsn-cw/SDSN-CW-EP-MY-2024.json",
    id: "UNSDSN-CW-EP-MY-2024",
    templateFile: "src/data/un-sdsn-cw/SDSN-CW-EP-MY-2024.json",
    note: "Phase 2.2 replaces Phase 2.1",
  },
  "SDSN:OEP MY:": {
    mode: "new",
    file: "src/data/un-sdsn-cw/SDSN-CW-OEP-MY-2024.json",
    id: "UNSDSN-CW-OEP-MY-2024",
    templateFile: "src/data/un-sdsn-cw/SDSN-CW-EP-MY-2024.json",
    note: "new Phase 2.2 pathway",
  },
  "SDSN:OMAP MY:": {
    mode: "new",
    file: "src/data/un-sdsn-cw/SDSN-CW-OMAP-MY-2024.json",
    id: "UNSDSN-CW-OMAP-MY-2024",
    templateFile: "src/data/un-sdsn-cw/SDSN-CW-EP-MY-2024.json",
    note: "new Phase 2.2 pathway",
  },
  // UN SDSN / ClimateWorks -- Philippines. MAP3 and MAP4 are new pathways
  // from the same report and take its publisher block from SEP PH.
  "SDSN:SEP PH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-SEP-PH-2024.json",
  },
  "SDSN:OEP PH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-OEP-PH-2024.json",
  },
  "SDSN:MAP1 PH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP1-PH-2024.json",
  },
  "SDSN:MAP2 PH:": {
    mode: "update",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP2-PH-2024.json",
  },
  "SDSN:MAP3 PH:": {
    mode: "new",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP3-PH-2024.json",
    id: "UNSDSN-CW-MAP3-PH-2024",
    templateFile: "src/data/un-sdsn-cw/SDSN-CW-SEP-PH-2024.json",
    note: "new pathway",
  },
  "SDSN:MAP4 PH:": {
    mode: "new",
    file: "src/data/un-sdsn-cw/SDSN-CW-MAP4-PH-2024.json",
    id: "UNSDSN-CW-MAP4-PH-2024",
    templateFile: "src/data/un-sdsn-cw/SDSN-CW-SEP-PH-2024.json",
    note: "new pathway",
  },
  // CGS / IESR Indonesia. Existing files, updated in place.
  "CGS:BaU:": {
    mode: "update",
    file: "src/data/cgs-iesr/CGS-IESR-BAU-2024.json",
  },
  "CGS:1.5°C:": {
    mode: "update",
    file: "src/data/cgs-iesr/CGS-IESR-1-5-2024.json",
  },
  // JRC GECO -- repo files already year 2025, same edition; update in place.
  // The workbook now writes the codes "(Reference)" and "(1.5°C)".
  "JRC:Reference:": {
    mode: "update",
    file: "src/data/jrc/JRC-GECO-REFERENCE-2025.json",
  },
  "JRC:NDC-LTS:": {
    mode: "update",
    file: "src/data/jrc/JRC-GECO-NDC-LTS-2025.json",
  },
  "JRC:1.5°C:": {
    mode: "update",
    file: "src/data/jrc/JRC-GECO-1-5-2025.json",
  },
  // Quantified Carbon for Clean Air Task Force -- Power System Expansion Germany (2025).
  "QC:All Tech.:": {
    mode: "update",
    file: "src/data/quantified-carbon-catf/QC-CATF-ALLTECH-2025.json",
  },
  "QC:No CCS:": {
    mode: "update",
    file: "src/data/quantified-carbon-catf/QC-CATF-NOCCS-2025.json",
  },
  "QC:No Nucl.:": {
    mode: "update",
    file: "src/data/quantified-carbon-catf/QC-CATF-NONUCL-2025.json",
  },
  "QC:No Nucl. No CCS:": {
    mode: "update",
    file: "src/data/quantified-carbon-catf/QC-CATF-NONUCL-NOCCS-2025.json",
  },
  // UTS-ISF, TransitionZero and Viet Nam EREA/DEA -- existing files,
  // updated in place. Viet Nam's baseline is "(BSL)" in the workbook and
  // keeps its existing short name, "Baseline".
  "UTS:OECM:": {
    mode: "update",
    file: "src/data/uts-isf/UTS-ISF-OECM-2024.json",
  },
  "TZ:BAU:": {
    mode: "update",
    file: "src/data/transitionzero/TZ-BAU-2024.json",
  },
  "TZ:EBAU:": {
    mode: "update",
    file: "src/data/transitionzero/TZ-EBAU-2024.json",
  },
  "TZ:REGI:": {
    mode: "update",
    file: "src/data/transitionzero/TZ-REGI-2024.json",
  },
  "TZ:ISG:": {
    mode: "update",
    file: "src/data/transitionzero/TZ-ISG-2024.json",
  },
  "EREA:BSL:": {
    mode: "update",
    file: "src/data/vn-erea-dea/EREA-DEA-VN-BASELINE-2024.json",
  },
  "EREA:NZ:": {
    mode: "update",
    file: "src/data/vn-erea-dea/EREA-DEA-NZ-2024.json",
  },
  "EREA:NZ+:": {
    mode: "update",
    file: "src/data/vn-erea-dea/EREA-DEA-NZPLUS-2024.json",
  },
  "EREA:GG:": {
    mode: "update",
    file: "src/data/vn-erea-dea/EREA-DEA-GG-2024.json",
  },
  "EREA:GT:": {
    mode: "update",
    file: "src/data/vn-erea-dea/EREA-DEA-GT-2024.json",
  },
  // JETP Indonesia.
  "JETP:CIPP:": {
    mode: "update",
    file: "src/data/jetp-id/JETP-CIPP-2023.json",
  },
  ...ngfsTargets(),
};

/**
 * NGFS Phase V: one pathway per scenario and model, replacing the seven
 * per-scenario files. The workbook carries every per-model value, so the
 * template supplies only the publication block, which all 21 share. It is one
 * of the 21 themselves: the old files it was first copied from are gone.
 */
function ngfsTargets(): Record<string, Target> {
  const scenarios = ["LD", "NZ2050", "B2C", "DT", "NDC", "CP", "FW"];
  const models = ["GCAM", "MESSAGE", "REMIND"];
  return Object.fromEntries(
    scenarios.flatMap((scenario) =>
      models.map((model): [string, Target] => {
        const id = `NGFS-${scenario}-${model}-2024`;
        return [
          `NGFS:${scenario} ${model}:`,
          {
            mode: "new",
            file: `src/data/ngfs/${id}.json`,
            id,
            templateFile: "src/data/ngfs/NGFS-NZ2050-GCAM-2024.json",
            note: "NGFS Phase V, per model",
          },
        ];
      }),
    ),
  );
}

/**
 * Publisher label (any sheet's spelling) -> canonical group used in the key.
 *
 * Checked in order; the first group with a matching pattern wins (AGF before
 * SDSN). Every pattern is anchored: an acronym matches only as a whole word,
 * a name only as a whole phrase, and the bare short labels the sheets use
 * (`ACE`, `CER`, ...) only as the entire cell (#1113). Plain substrings used to
 * let another publisher's row through -- "U.S. Department of Energy (DOE)"
 * keyed as PHDOE, and any label containing "iea", "jrc" or "sdsn" -- and since
 * scenario codes like REF and BAU repeat across publishers, such a row
 * overwrote an unrelated pathway.
 */
const PUBLISHER_PATTERNS: ReadonlyArray<[string, readonly RegExp[]]> = [
  ["AGF", [/\basean green future\b/, /\bagf\b/]],
  ["IEA", [/\binternational energy agency\b/, /\biea\b/]],
  ["ACE", [/\basean cent(?:re|er) for energy\b/, /^ace$/]],
  ["CER", [/\bcanada energy regulator\b/, /^cer$/]],
  ["IET", [/\btrottier\b/, /^iet$/]],
  ["CCC", [/\bclimate change committee\b/, /^ccc$/]],
  ["NESO", [/\bnational energy system operator\b/, /^neso$/]],
  // The Philippines must be named: "Department of Energy" alone is any
  // country's (#1113).
  ["PHDOE", [/\bphilippines?\b/]],
  ["JRC", [/\bjoint research cent(?:re|er)\b/, /\bjrc\b/]],
  ["JETP", [/\bjetp\b/]],
  [
    "SDSN",
    [
      /\bsustainable development solutions network\b/,
      /\bsdsn\b/,
      /\bclimateworks\b/,
    ],
  ],
  [
    "CGS",
    [/\bcent(?:re|er) for global sustainability\b/, /\bcgs\b/, /\biesr\b/],
  ],
  ["NGFS", [/\bgreening the financial system\b/, /\bngfs\b/]],
  ["UTS", [/\buniversity of technology sydney\b/, /\buts[- ]isf\b/]],
  ["TZ", [/\btransitionzero\b/]],
  ["QC", [/\bquantified carbon\b/, /\bclean air task force\b/, /\bcatf\b/]],
  ["EREA", [/\brenewable energy authority\b/, /\berea\b/]],
];

export function publisherGroup(label: string): string | null {
  const l = label.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [group, patterns] of PUBLISHER_PATTERNS)
    if (patterns.some((p) => p.test(l))) return group;
  return null;
}

/** Scenario code + optional [CC] country, from the pathway name. */
export function scenarioParts(name: string): { code: string; country: string } {
  const country = /\[([A-Z]{2})\]/.exec(name)?.[1] ?? "";
  const parens = [...name.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
  let code = parens.length > 0 ? parens[parens.length - 1] : "";
  if (!code) {
    // A JRC name written without its code in brackets: the same codes the
    // workbook uses, so the row still reaches its TARGETS entry.
    const l = name.toLowerCase();
    if (l.startsWith("reference")) code = "Reference";
    else if (l.includes("ndc-lts")) code = "NDC-LTS";
    else if (l.includes("1.5")) code = "1.5°C";
  }
  return { code, country };
}

export function canonicalKey(
  publisher: string,
  pathwayName: string,
  publication = "",
): string | null {
  const group = publisherGroup(publisher);
  if (!group) return null;
  const { code, country } = scenarioParts(pathwayName);
  if (!code) return null;
  // WEO editions share scenario codes, so the edition year is part of the
  // key: the year after "Outlook" or "WEO", else the first year in the title.
  // A row whose publication names no year matches no IEA target and is
  // reported as unmatched.
  if (group === "IEA") {
    const year =
      /(?:Outlook|WEO)[^0-9]{0,3}(20\d\d)/i.exec(publication)?.[1] ??
      /\b(20\d\d)\b/.exec(publication)?.[1];
    return year
      ? `${group}:${code} ${year}:${country}`
      : `${group}:${code}:${country}`;
  }
  return `${group}:${code}:${country}`;
}

// --------------------------------------------------------------------------
// Workbook reading.
// --------------------------------------------------------------------------

type Row = Record<string, string>;

interface Sheets {
  metadata: Row[];
  keyFeatures: Row[];
  coreDrivers: Row[];
  dependencies: Row[];
  dataAvailability: Row[];
}

/** A cell value that has no text to import, and why. */
class UnreadableCell extends Error {}

/**
 * Flatten one ExcelJS cell value to trimmed text.
 *
 * Throws {@link UnreadableCell} for a value that has no text to import: an
 * Excel error (`#N/A`, `#REF!`, ...), held directly or as a formula's cached
 * result, or an object shape this function does not know. Both used to fall
 * through to `String(value)`, i.e. "[object Object]", which `ensurePeriod`
 * then turned into a valid-looking "[object Object]." in the data (#1112).
 */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (value instanceof Date) return String(value.getFullYear());
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("error" in v)
      throw new UnreadableCell(`Excel error ${String(v.error)}`);
    if (Array.isArray(v.richText)) {
      return v.richText
        .map((r) => (r as { text?: string }).text ?? "")
        .join("")
        .trim();
    }
    // A hyperlink's text is a string, or rich text when the link is styled.
    if ("text" in v) return cellText(v.text as ExcelJS.CellValue);
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("formula" in v || "sharedFormula" in v) return "";
  }
  throw new UnreadableCell(`unreadable cell value ${JSON.stringify(value)}`);
}

/**
 * Read one sheet into records. Draft sheets have two header rows -- row 1 is a
 * prose instruction, row 2 is the field name -- so field names come from row 2
 * and data from row 3 on. `CHECK *` and blank-header helper columns are dropped.
 * The final `pathway_*` sheets carry a single header row; `headerRow` handles that.
 *
 * A cell with no text to import ({@link cellText}) is an authoring error naming
 * sheet, cell and column, and reads as blank so the rest is still checked.
 */
export function readSheet(
  ws: ExcelJS.Worksheet | undefined,
  headerRow: number,
  report: Report,
): Row[] {
  if (!ws) return [];
  const read = (cell: ExcelJS.Cell, header: string | null): string => {
    try {
      return cellText(cell.value);
    } catch (e) {
      if (!(e instanceof UnreadableCell)) throw e;
      const column = header === null ? "header" : `column "${header}"`;
      report.error(
        `${ws.name}!${cell.address} (${column}): ${e.message} -- fix the cell in the workbook`,
      );
      return "";
    }
  };
  const headers: Record<number, string> = {};
  ws.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, col) => {
    const h = read(cell, null);
    if (h && !h.startsWith("CHECK")) headers[col] = h;
  });
  const rows: Row[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const rec: Row = {};
    let any = false;
    for (const [colStr, header] of Object.entries(headers)) {
      const text = read(row.getCell(Number(colStr)), header);
      rec[header] = text;
      if (text) any = true;
    }
    if (any) rows.push(rec);
  }
  return rows;
}

async function readWorkbook(
  path: string,
  prefix: string,
  report: Report,
): Promise<Sheets> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  // Draft sheets: two header rows. Final `pathway_` sheets: one.
  const headerRow = prefix === TWO_HEADER_ROW_PREFIX ? 2 : 1;
  const sheet = (base: string) => wb.getWorksheet(`${prefix}${base}`);
  return {
    metadata: readSheet(sheet(SHEET_BASENAMES.metadata), headerRow, report),
    keyFeatures: readSheet(
      sheet(SHEET_BASENAMES.keyFeatures),
      headerRow,
      report,
    ),
    coreDrivers: readSheet(
      sheet(SHEET_BASENAMES.coreDrivers),
      headerRow,
      report,
    ),
    dependencies: readSheet(
      sheet(SHEET_BASENAMES.dependencies),
      headerRow,
      report,
    ),
    dataAvailability: readSheet(
      sheet(SHEET_BASENAMES.dataAvailability),
      headerRow,
      report,
    ),
  };
}

// --------------------------------------------------------------------------
// Value normalization helpers.
// --------------------------------------------------------------------------

/** 0023's measure-level marker, lower-cased; meaningful only at a forbidden pair. */
const NOT_APPLICABLE_CELL = "not applicable";

/** Cells that mean "no value at this scope" -- the entry is omitted entirely. */
/**
 * Whether a cell records nothing at all, as against recording an absence.
 *
 * The `not applicable` / `not available` prefixes used to be here, and taking
 * them out is the point of the change. Cookbook decision 0023 made
 * `Not applicable at this scope level` an authored value rather than an empty
 * cell: it says this row is not the widest scope the field is calculated for.
 * #858 added it to the schema, and the epic turns on the distinction — an
 * explicit value terminates #869's fallback chain where an absent entry keeps
 * broadening. Swallowing it here threw away exactly what it was added to
 * express.
 *
 * 0023's other value, `Not Applicable` for a measure that is meaningless for
 * the sector (Electrification × Power, Energy efficiency × any single sector),
 * stays in the workbook but not in the data: such a pair has no entry at all.
 * It is deliberately not absent here, because it means something only at a
 * forbidden pair; {@link buildKeyFeatures} drops it there, and anywhere else it
 * is off-enum and reported.
 *
 * A consequence worth keeping: a cell still carrying a pre-0023 spelling now
 * fails `matchEnum` and is reported in `badValues` instead of vanishing, so the
 * importer's own report names the cells left to correct.
 */
export function isAbsent(raw: string): boolean {
  const l = raw.trim().toLowerCase();
  return l === "" || l === "null" || l === "n/a";
}

/**
 * The spellings of "not applicable" that mean "no value" in a core-driver or
 * dependency cell (#1105): the bare marker, and 0023's scope sentinel. Compared
 * lower-cased and without a trailing full stop.
 */
const NOT_APPLICABLE_SPELLINGS = new Set([
  NOT_APPLICABLE_CELL,
  "not applicable at this scope level",
]);

/**
 * Whether a free-text core-driver or dependency cell says "not applicable".
 *
 * Unlike key features, these fields have no sentinel value: a null core driver
 * already means "not a core driver", and a dependency that does not apply has
 * no row at all. So any cell that starts with "not applicable" is absent here
 * (#1105), and must not reach the data as prose. `extra` is true when the cell
 * goes on past a known spelling ("Not applicable: no aviation modelled"), so
 * the caller can note the text it is dropping. Key features keep the narrow
 * {@link isAbsent}.
 */
export function notApplicableProse(raw: string): {
  absent: boolean;
  extra: boolean;
} {
  const l = raw.trim().toLowerCase();
  if (!/^not applicable\b/.test(l)) return { absent: false, extra: false };
  return {
    absent: true,
    extra: !NOT_APPLICABLE_SPELLINGS.has(l.replace(/\.$/, "")),
  };
}

export function matchEnum(
  raw: string,
  options: readonly string[],
): string | null {
  const cleaned = raw.trim().replace(/signifcant/gi, "Significant");
  const hit = options.find((o) => o.toLowerCase() === cleaned.toLowerCase());
  return hit ?? null;
}

export function ensurePeriod(text: string): string {
  const t = text.trim();
  return /\.$/.test(t) ? t : `${t}.`;
}

export function normalizeSector(raw: string): string | null {
  return (
    SECTORS.find((s) => s.toLowerCase() === raw.trim().toLowerCase()) ?? null
  );
}

function normalizeTechnology(raw: string): string | null {
  return (
    TECHNOLOGIES.find((t) => t.toLowerCase() === raw.trim().toLowerCase()) ??
    null
  );
}

function normalizeMetric(raw: string): string | null {
  return (
    METRICS.find((m) => m.toLowerCase() === raw.trim().toLowerCase()) ?? null
  );
}

/** Split a delimited list cell on `;` and `,`, dropping empties. */
export function splitList(raw: string): string[] {
  return raw
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// --------------------------------------------------------------------------
// Reporting.
// --------------------------------------------------------------------------

export class Report {
  readonly lines: string[] = [];
  /**
   * Authoring mistakes the workbook has to fix. Unlike a note, any one of these
   * stops the import: main() writes no files while the list is non-empty.
   */
  readonly errors: string[] = [];
  section(title: string) {
    this.lines.push(`\n## ${title}`);
  }
  note(text: string) {
    this.lines.push(`  - ${text}`);
  }
  error(text: string) {
    this.errors.push(text);
  }
}

/**
 * Length in code points -- what the cookbook and JSON-schema `maxLength` count.
 * `.length` counts UTF-16 units, which disagrees for e.g. emoji.
 */
export function charCount(text: string): number {
  return [...text].length;
}

/**
 * Whether `text` fits in `max` characters; reports it as an authoring error
 * when it does not. Over-length text is never truncated or dropped, since that
 * would lose content nobody chose to lose.
 */
export function withinLimit(
  text: string,
  max: number,
  where: string,
  report: Report,
): boolean {
  const n = charCount(text);
  if (n <= max) return true;
  report.error(`${where}: ${n} chars > ${max} -- shorten it in the workbook`);
  return false;
}

// --------------------------------------------------------------------------
// Field builders.
// --------------------------------------------------------------------------

interface Geography {
  global?: boolean;
  regions?: Record<string, string[]>;
  country?: Record<string, string[]>;
}

/**
 * A region with no member countries matches nothing, and the classifier tends
 * to pick these up from a passing mention of somewhere the pathway does not
 * cover. Rather than import a scope nobody can select, the import stops so the
 * cell is fixed in the workbook (#998).
 */
function memberless(id: string, label: string, dropped: string[]): string {
  const why = dropped.length
    ? ` (its only code(s) {${dropped.join(", ")}} are not ISO-3166)`
    : "";
  return (
    `${id}: region "${label}" has no member countries${why} -- ` +
    "list its ISO codes in the Regions cell, or remove it"
  );
}

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The member a free-text label names as a country, if it plainly does: its
 * English short name ("China", "Japan") or its ISO alpha-3 code ("USA"). A hint
 * for the error message, not a classifier: "United States of America" names a
 * country too and is not caught, so the cookbook's rule stays the authority.
 */
function countryNamedBy(label: string, members: string[]): string | null {
  const wanted = label.trim().toLowerCase();
  const alpha3 = isoCountries.alpha3ToAlpha2(label.trim().toUpperCase());
  for (const code of members) {
    if (code === alpha3) return code;
    if (REGION_NAMES.of(code)?.toLowerCase() === wanted) return code;
  }
  return null;
}

/**
 * Parse the metadata `Regions` cell into a v2 geography object. Format:
 *   Global; Africa: [DZ, EG]; CN: [CN, HK]; BR: [BR]; PH
 *
 * The key's shape says what an entry is (#1071):
 *   - `Global` sets the flag.
 *   - An ISO2 code is a country: bare (`PH`, meaning `PH: [PH]`) or with the
 *     codes the publication includes in it (`CN: [CN, HK]`). The key must be
 *     one of them, and a code belongs to one country at most.
 *   - Any other label is a region of two or more codes.
 *
 * A free-text label for one country -- `Japan: [JP]`, `China: [CN, HK]`,
 * `USA: [US, PR, VI]` -- is an error, not renamed: importing it under either
 * name leaves key-feature and data-availability cells that say "China" or "CN"
 * pointing at a scope the other does not reach.
 */
export function buildGeography(
  cell: string,
  report: Report,
  id: string,
): Geography | null {
  const raw = cell.trim().replace(/^"+|"+$/g, "");
  if (!raw) return null;
  const geo: Geography = {};
  const regions: Record<string, string[]> = {};
  const countries: Record<string, string[]> = {};
  const repeated = new Set<string>();

  const addCountry = (code: string, members: string[]) => {
    const existing = countries[code];
    if (!existing) {
      countries[code] = members;
      return;
    }
    const same =
      existing.length === members.length &&
      members.every((m) => existing.includes(m));
    // `JP; JP: [JP]` names one country twice. It is one scope, so it is
    // listed once. Two different code lists for one country cannot both hold.
    if (same) repeated.add(code);
    else
      report.error(
        `${id}: country ${code} is listed twice, as [${existing.join(", ")}] and ` +
          `[${members.join(", ")}] -- list it once, with every code it includes`,
      );
  };

  // Split top-level entries on `;` (member lists inside [..] use commas only).
  for (const part of raw
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const m = /^(.+?):\s*\[(.*)\]$/.exec(part);
    if (m) {
      const label = m[1].trim();
      const all = m[2]
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z]{2}$/.test(s));
      const members = [...new Set(all.filter((c) => VALID_COUNTRIES.has(c)))];
      const dropped = all.filter((c) => !VALID_COUNTRIES.has(c));
      if (dropped.length) {
        report.note(
          `${id}: geography region "${label}" dropped non-ISO code(s) {${dropped.join(", ")}}`,
        );
      }
      if (members.length === 0) {
        report.error(memberless(id, label, dropped));
        continue;
      }
      // `LA: [LA]` is how the cookbook writes an individually projected
      // country; `CN: [CN, HK]` one that includes territories.
      const key = label.toUpperCase();
      if (VALID_COUNTRIES.has(key)) {
        if (!members.includes(key)) {
          report.error(
            `${id}: country ${key} lists [${members.join(", ")}] but not ${key} itself -- ` +
              `a country is keyed by its own code, so add ${key}, or key it by the country it is`,
          );
          continue;
        }
        addCountry(key, members);
        continue;
      }
      const named =
        countryNamedBy(label, members) ??
        (members.length === 1 ? members[0] : null);
      if (named) {
        report.error(
          `${id}: "${label}" is the country ${named} -- a country is keyed by its code, ` +
            `so write ${named}: [${members.join(", ")}] in the Regions cell and ${named} ` +
            `in every scope that says "${label}"`,
        );
        continue;
      }
      regions[label] = members;
    } else if (/^global$/i.test(part)) {
      geo.global = true;
    } else if (/^[A-Z]{2}$/.test(part.toUpperCase()) && part.length === 2) {
      const c = part.toUpperCase();
      if (VALID_COUNTRIES.has(c)) addCountry(c, [c]);
      else report.note(`${id}: geography dropped non-ISO country "${part}"`);
    } else {
      // A region label with no bracketed member list.
      report.error(memberless(id, part, []));
    }
  }

  const ownerOf = new Map<string, string>();
  for (const [code, members] of Object.entries(countries)) {
    for (const member of members) {
      const owner = ownerOf.get(member);
      if (owner === undefined) ownerOf.set(member, code);
      else
        report.error(
          `${id}: ${member} is in both country ${owner} and country ${code} -- ` +
            "a code belongs to at most one country",
        );
    }
  }

  if (Object.keys(regions).length > 0) geo.regions = regions;
  if (repeated.size)
    report.note(
      `${id}: geography lists {${[...repeated].join(", ")}} more than once; kept once`,
    );
  if (Object.keys(countries).length > 0) geo.country = countries;
  return geo;
}

/** Every geography token entries on this pathway may name (mirrors validateScopes). */
export function allowedGeographies(geo: Geography | undefined): Set<string> {
  const allowed = new Set<string>([ACROSS_REGIONS]);
  if (!geo) return allowed;
  if (geo.global === true) allowed.add(GLOBAL_SCOPE);
  for (const entries of [geo.regions ?? {}, geo.country ?? {}]) {
    for (const [key, members] of Object.entries(entries)) {
      allowed.add(key);
      members.forEach((m) => allowed.add(m));
    }
  }
  return allowed;
}

/** Alnum-only, lowercase -- for punctuation/spacing-insensitive label matching. */
function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function resolveGeography(
  token: string,
  allowed: Set<string>,
): string | null {
  const t = token.trim();
  if (allowed.has(t)) return t;
  const up = t.toUpperCase();
  if (/^[A-Z]{2}$/.test(up) && allowed.has(up)) return up;
  const alias = GEO_ALIASES[t.toLowerCase()];
  if (alias && allowed.has(alias)) return alias;
  // A country written by name ("China") or alpha-3 code ("USA") where the
  // pathway declares it by its ISO2 code: the same scope, so the row keeps it
  // rather than being dropped with a note (#1128 I13).
  const named = countryNamedBy(
    t,
    [...allowed].filter((a) => /^[A-Z]{2}$/.test(a)),
  );
  if (named) return named;
  // Last resort: match ignoring case, punctuation and spacing, so a key-feature
  // token like "Rest Sub Saharan Africa" resolves to a declared region labeled
  // "Rest Sub-Saharan Africa". Genuine word differences ("Other" vs "Rest") do
  // not match and are reported instead.
  const tn = normKey(t);
  for (const a of allowed) {
    if (normKey(a) === tn) return a;
  }
  return null;
}

function sectorBreadth(s: string): number {
  return s === ACROSS_SECTORS ? 0 : 1;
}
function geographyBreadth(g: string): number {
  if (g === GLOBAL_SCOPE) return 0;
  if (g === ACROSS_REGIONS) return 1;
  // An assigned code, not any two letters: JRC's region "EU" is a region.
  return VALID_COUNTRIES.has(g) ? 3 : 2;
}

type ScopedEntry = {
  sector: string;
  geography: string;
  value: string | string[];
};

/** A key-feature value as one string: sorted, so a list's order is ignored. */
function showValue(value: ScopedEntry["value"]): string {
  return Array.isArray(value)
    ? `[${[...value].sort().join(", ")}]`
    : `"${value}"`;
}

function sameKeyFeatureValue(
  a: ScopedEntry["value"],
  b: ScopedEntry["value"],
): boolean {
  return showValue(a) === showValue(b);
}

/**
 * Build the 11 scoped keyFeatures arrays from this pathway's key_features rows.
 * Emits every resolvable (sector, geography) scope. Entries whose sector or
 * geography does not resolve against the pathway's declared coverage are
 * omitted and reported, so the file still passes validateScopedEntries.
 *
 * A cell at a field × sector that cannot apply (Electrification × Power, and
 * Energy efficiency × every sector but `across sectors`; see
 * `isForbiddenKeyFeatureSector`) is written as no entry at all. The workbook
 * may say so with 0023's `Not Applicable` or leave the cell blank; either is
 * dropped. Any other value there -- `No information` included -- is an
 * authoring error that stops the import, as validateScopedEntries would reject
 * the entry. Refused rather than dropped, so the workbook and the data cannot
 * disagree about what the pathway reports.
 */
export function buildKeyFeatures(
  rows: Row[],
  declaredSectors: Set<string>,
  geoAllowed: Set<string>,
  report: Report,
  id: string,
): Record<string, ScopedEntry[]> {
  const fields: Record<string, ScopedEntry[]> = {};
  // field -> "<sector>\0<geography>" -> the value first given there.
  const seen: Record<string, Map<string, ScopedEntry["value"]>> = {};
  for (const field of Object.values(KF_COLUMN_TO_FIELD)) {
    fields[field] = [];
    seen[field] = new Map();
  }
  const badSectors = new Set<string>();
  const badGeos = new Set<string>();
  const badValues = new Set<string>();
  // "<column>\0<sector>" -> the geographies of rows with a value there.
  const forbidden = new Map<string, string[]>();
  let dupScopes = 0;
  // "<field>\0<sector>\0<geography>" -> every distinct value given there.
  const conflicts = new Map<string, string[]>();

  for (const row of rows) {
    const rawSector = row["Key features sector scope"] ?? "";
    const rawGeo = row["Key features regional scope"] ?? "";
    /*
      The sheet's sector-scope sentinel is the schema's, so this normalizes
      case and nothing else. It used to translate `across sectors` into a
      repo-local `cross-sector`; #858 settled on the cookbook's spelling, so
      that translation now produces a value the schema rejects -- and did so for
      40 of this workbook's 98 key-feature rows.
    */
    let sector: string | null;
    if (rawSector.trim().toLowerCase() === ACROSS_SECTORS)
      sector = ACROSS_SECTORS;
    else sector = normalizeSector(rawSector);
    if (
      !sector ||
      (sector !== ACROSS_SECTORS && !declaredSectors.has(sector))
    ) {
      badSectors.add(rawSector.trim() || "(blank)");
      continue;
    }
    const geography = resolveGeography(rawGeo, geoAllowed);
    if (!geography) {
      badGeos.add(rawGeo.trim() || "(blank)");
      continue;
    }
    const scopeKey = `${sector}\u0000${geography}`;

    for (const [column, field] of Object.entries(KF_COLUMN_TO_FIELD)) {
      const raw = row[column] ?? "";
      if (isAbsent(raw)) continue;
      if (isForbiddenKeyFeatureSector(field as KeyFeatureKey, sector)) {
        if (raw.trim().toLowerCase() === NOT_APPLICABLE_CELL) continue;
        const key = `${column}\u0000${sector}`;
        forbidden.set(key, [...(forbidden.get(key) ?? []), geography]);
        continue;
      }
      let value: string | string[] | null = null;
      if (KF_ARRAY_FIELDS.has(field)) {
        const tokens = splitList(raw);
        const mapped: string[] = [];
        for (const tok of tokens) {
          const hit = matchEnum(tok, KF_ARRAY_ENUMS[field]);
          if (hit) {
            if (!mapped.includes(hit)) mapped.push(hit);
          } else {
            badValues.add(`${field}:"${tok}"`);
          }
        }
        value = mapped.length > 0 ? mapped : null;
      } else {
        const hit = matchEnum(raw, KF_SCALAR_ENUMS[field]);
        if (hit) value = hit;
        else badValues.add(`${field}:"${raw}"`);
      }
      if (value === null) continue;
      const first = seen[field].get(scopeKey);
      if (first !== undefined) {
        // The same value twice is harmless and collapses. Different values at
        // one scope are refused (#1114): keeping the first, as this once did,
        // picked a winner by row order and hid the case from validateScopes,
        // which rejects it deliberately.
        if (sameKeyFeatureValue(first, value)) {
          dupScopes++;
          continue;
        }
        const key = `${field}\u0000${scopeKey}`;
        const values = conflicts.get(key) ?? [showValue(first)];
        if (!values.includes(showValue(value))) values.push(showValue(value));
        conflicts.set(key, values);
        continue;
      }
      seen[field].set(scopeKey, value);
      fields[field].push({ sector, geography, value });
    }
  }

  const emitted = Object.values(fields).reduce((n, a) => n + a.length, 0);
  const parts: string[] = [`${emitted} keyFeature entries emitted`];
  if (badSectors.size)
    parts.push(`undeclared sector scopes {${[...badSectors].join(", ")}}`);
  if (badGeos.size)
    parts.push(`unresolved geographies {${[...badGeos].join(", ")}}`);
  // Named, not just counted: these are the cells to correct in the workbook,
  // and a bare count says nothing about which. `badSectors` and `badGeos` above
  // have always named theirs; this one is now the more useful of the three,
  // since isAbsent stopped hiding retired scope-sentinel spellings from it.
  if (badValues.size)
    parts.push(
      `${badValues.size} off-enum value(s) dropped {${[...badValues].join(", ")}}`,
    );
  if (dupScopes)
    parts.push(`${dupScopes} identical duplicate-scope value(s) collapsed`);
  if (parts.length > 1) report.note(`${id}: ${parts.join("; ")}`);

  for (const [key, values] of conflicts) {
    const [field, sector, geography] = key.split("\u0000");
    report.error(
      `${id}/keyFeatures.${field}: rows at sector "${sector}", geography` +
        ` "${geography}" give different values {${values.join(" vs ")}} -- one` +
        ` scope takes one value; fix or remove the extra row(s)`,
    );
  }

  // One error per column and sector, naming its rows, rather than one per cell:
  // a pathway can have dozens of Power rows.
  for (const [key, geographies] of forbidden) {
    const [column, sector] = key.split("\u0000");
    report.error(
      `${id}: ${column} cannot apply to the ${sector} sector, but ${geographies.length}` +
        ` ${sector} row(s) give it a value {${geographies.join(", ")}} -- leave` +
        ` those ${column} cells blank or "Not Applicable" (not "No information")`,
    );
  }

  for (const field of Object.keys(fields)) {
    fields[field].sort(
      (a, b) =>
        sectorBreadth(a.sector) - sectorBreadth(b.sector) ||
        geographyBreadth(a.geography) - geographyBreadth(b.geography) ||
        a.sector.localeCompare(b.sector) ||
        a.geography.localeCompare(b.geography),
    );
  }
  return fields;
}

/**
 * The one core_drivers row a pathway takes (#1128 I10). Repeats that agree on
 * every driver are harmless and noted; rows that disagree are an authoring
 * error naming the columns, since reading only the first, as this once did,
 * ignored the others without a word.
 */
export function pickCoreDriversRow(
  rows: Row[],
  report: Report,
  key: string,
): Row | undefined {
  if (rows.length <= 1) return rows[0];
  const cell = (row: Row, column: string) => (row[column] ?? "").trim();
  const differing = CORE_DRIVER_COLUMNS.map(([column]) => column).filter(
    (column) => rows.some((row) => cell(row, column) !== cell(rows[0], column)),
  );
  if (differing.length === 0)
    report.note(
      `${key}: ${rows.length} identical core_drivers rows -- read once`,
    );
  else
    report.error(
      `${key}: ${rows.length} core_drivers rows disagree on ${differing.join(", ")} -- ` +
        "a pathway takes one core_drivers row; merge them in the workbook",
    );
  return rows[0];
}

export function buildCoreDrivers(
  row: Row | undefined,
  report: Report,
  id: string,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [column, field] of CORE_DRIVER_COLUMNS) {
    const raw = row?.[column] ?? "";
    const na = notApplicableProse(raw);
    if (na.extra) {
      report.note(
        `${id}/coreDrivers.${field}: "${raw.trim()}" read as not applicable -- text dropped`,
      );
    }
    if (isAbsent(raw) || na.absent) {
      out[field] = null;
      continue;
    }
    const text = ensurePeriod(raw);
    withinLimit(text, 500, `${id}/coreDrivers.${field}`, report);
    out[field] = text;
  }
  return out;
}

export function buildDependencies(
  rows: Row[],
  declaredSectors: Set<string>,
  report: Report,
  id: string,
): Array<Record<string, string>> {
  const deps: Array<Record<string, string>> = [];
  const seen = new Set<string>();
  const blankEvidence: string[] = [];
  for (const row of rows) {
    const sector = normalizeSector(row["Sector"] ?? "");
    if (!sector) {
      report.note(
        `${id}/dependencies: sector "${row["Sector"]}" not a valid sector -- rows skipped`,
      );
      continue;
    }
    if (!declaredSectors.has(sector)) {
      report.note(
        `${id}/dependencies: sector "${sector}" not declared by pathway -- rows skipped`,
      );
      continue;
    }
    for (const [column, name] of DEPENDENCY_COLUMNS) {
      const prose = row[column] ?? "";
      const na = notApplicableProse(prose);
      if (na.extra) {
        report.note(
          `${id}/dependencies "${name}" (${sector}): "${prose.trim()}" read as not applicable -- row dropped`,
        );
      }
      if (isAbsent(prose) || na.absent) continue;
      const description = ensurePeriod(prose);
      withinLimit(
        description,
        500,
        `${id}/dependencies "${name}" (${sector})`,
        report,
      );
      // #1128 I8: a blank evidence cell defaults to "No evidence" and is
      // listed; a value outside the vocabulary is an authoring error, since
      // recording "No evidence" would contradict what the author wrote.
      const rawEvidence = (row[`${column}_Evidence type`] ?? "").trim();
      let evidence: string;
      if (isAbsent(rawEvidence)) {
        evidence = "No evidence";
        blankEvidence.push(`${name} (${sector})`);
      } else {
        const hit = matchEnum(rawEvidence, EVIDENCE_TYPES);
        if (!hit) {
          report.error(
            `${id}/dependencies "${name}" (${sector}): evidence type "${rawEvidence}" is not one of ` +
              `${EVIDENCE_TYPES.join(", ")} -- fix the cell in the workbook`,
          );
          continue;
        }
        evidence = hit;
      }
      const key = `${name}\u0000${sector}\u0000${description}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deps.push({
        dependency_name: name,
        dependency_description: description,
        sector,
        evidence_type: evidence,
      });
    }
  }
  if (blankEvidence.length > 0)
    report.note(
      `${id}/dependencies: blank evidence type read as "No evidence" for ${blankEvidence.join(", ")}`,
    );
  return deps;
}

// --------------------------------------------------------------------------
// dataAvailability (#870), from the data_availability sheet.
// --------------------------------------------------------------------------

type ByMetricRow = {
  metricName: string;
  sector: string;
  sectorSegment: string[];
  geography: string[];
  timeResolution: string;
  dataFormat: string;
  granularity: string[];
  scopeLimitations: string;
};

/**
 * The inner list of a `Sector: [a, b]` cell, for this row's sector. Cells also
 * arrive bare (`a, b`, `a; b`), in which case they pass through unchanged.
 */
export function unwrapSectorGroup(cell: string, sector: string): string {
  const groups = [...cell.matchAll(/([^:;[\]]+):\s*\[([^\]]*)\]/g)];
  if (groups.length === 0) return cell;
  const own = groups.find(
    (g) => g[1].trim().toLowerCase() === sector.toLowerCase(),
  );
  return (own ?? groups[0])[2];
}

/** Segments, case-normalised against the schema; sentinels included. */
export function parseSegments(
  cell: string,
  sector: string,
  bad: Set<string>,
): string[] {
  const out: string[] = [];
  for (const tok of unwrapSectorGroup(cell, sector).split(/[;,/]/)) {
    const t = tok.trim();
    if (!t) continue;
    const hit = matchEnum(t, SEGMENTS);
    if (hit) {
      if (!out.includes(hit)) out.push(hit);
    } else bad.add(`sectorSegment:"${t}"`);
  }
  return out;
}

/**
 * Geography coverage: `;`-separated, each token either a bare label (`ASEAN`,
 * `TH`) or the cookbook's `Label: [members]` form, of which only the label is
 * a scope token. Labels resolve against the pathway's own declared geography,
 * the same way key-feature scopes do.
 */
export function parseCoverage(
  cell: string,
  geoAllowed: Set<string>,
  bad: Set<string>,
): string[] {
  const out: string[] = [];
  for (const chunk of cell.split(";")) {
    const label = chunk
      .replace(/\[[^\]]*\]/g, "")
      .replace(/:\s*$/, "")
      .trim();
    if (!label) continue;
    const hit =
      matchEnum(label, DA_SENTINELS) ?? resolveGeography(label, geoAllowed);
    if (hit) {
      if (!out.includes(hit)) out.push(hit);
    } else bad.add(`geography:"${label}"`);
  }
  return out;
}

/**
 * Granularity: `;` or ` / ` separated. Commas are not separators at the top
 * level, because several values contain them ("Capital costs, O&M, etc.",
 * "By sector, part of value chain"); a chunk is split on commas only when it is
 * not itself a known value and every part is.
 */
export function parseGranularity(cell: string, bad: Set<string>): string[] {
  const out: string[] = [];
  const add = (v: string) => {
    if (!out.includes(v)) out.push(v);
  };
  for (const chunk of cell.split(/\s*;\s*|\s+\/\s+/)) {
    const t = chunk.trim();
    if (!t) continue;
    const hit = matchEnum(t, GRANULARITY_VALUES);
    if (hit) {
      add(hit);
      continue;
    }
    const parts = t
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const hits = parts.map((x) => matchEnum(x, GRANULARITY_VALUES));
    if (parts.length > 1 && hits.every(Boolean)) hits.forEach((h) => add(h!));
    else bad.add(`granularity:"${t}"`);
  }
  return out;
}

/**
 * The byMetric rows for one pathway. A row is emitted only when every required
 * field is present: an empty Data Format, say, is unauthored data, and making
 * one up would put a claim about the publication into the repo that nobody
 * made. Skipped rows are named in the report -- they are the authoring worklist.
 */
export function buildDataAvailability(
  rows: Row[],
  declaredSectors: Set<string>,
  geoAllowed: Set<string>,
  report: Report,
  id: string,
): { overall: null; byMetric: ByMetricRow[] } | null {
  if (rows.length === 0) return null;
  const byMetric: ByMetricRow[] = [];
  const skipped: string[] = [];
  const bad = new Set<string>();
  const seen = new Set<string>();

  for (const row of rows) {
    const rawMetric = (row["Metric"] ?? "").trim();
    const sector = normalizeSector(row["Sector"] ?? "");
    if (!sector || !declaredSectors.has(sector)) {
      skipped.push(
        `${rawMetric}: sector "${row["Sector"] ?? ""}" not declared`,
      );
      continue;
    }
    // Sector-aware first: Power spells it "Absolute Emissions", Steel and
    // Aviation "Absolute emissions", and a case-insensitive match against the
    // flat list would hand Steel the Power spelling.
    const metricName =
      matchEnum(rawMetric, availabilityMetricsForSector(sector) ?? []) ??
      matchEnum(rawMetric, DA_METRICS);
    const timeResolution = matchEnum(
      row["Time resolution"] ?? "",
      TIME_RESOLUTIONS,
    );
    const dataFormat = matchEnum(
      row["Data Format"] ?? row["Data format"] ?? "",
      DATA_FORMATS,
    );
    const scopeLimitations = (row["Scope limitations"] ?? "").trim();
    const sectorSegment = parseSegments(
      row["Sector segment"] ?? "",
      sector,
      bad,
    );
    const geography = parseCoverage(
      row["Geography coverage"] ?? "",
      geoAllowed,
      bad,
    );
    const granularity = parseGranularity(row["Granularity"] ?? "", bad);
    withinLimit(
      scopeLimitations,
      500,
      `${id}/dataAvailability ${sector} ${rawMetric || "(no metric)"}: scope limitations`,
      report,
    );

    // Every column is required (a row for every allowable pair, per the
    // cookbook), so a blank or unrecognised cell is an authoring error that
    // blocks the import -- dropping the row would silently lose what the rest
    // of it says.
    const missing = [
      !metricName && "metric",
      !timeResolution && "time resolution",
      !dataFormat && "data format",
      !scopeLimitations && "scope limitations",
      sectorSegment.length === 0 && "sector segment",
      geography.length === 0 && "geography",
      granularity.length === 0 && "granularity",
    ].filter(Boolean);
    if (missing.length > 0 || !metricName || !timeResolution || !dataFormat) {
      report.error(
        `${id}/dataAvailability ${sector} ${rawMetric || "(no metric)"}: ` +
          `blank or unrecognised ${missing.join(", ")}`,
      );
      continue;
    }

    // "Not covered" describes the whole (sector, metric) pair, so a row either
    // carries it on every variable or on none -- the rule validateScopedEntries
    // enforces. A row authored as covered on some variables and "Not covered"
    // on others contradicts itself, and only the author can say which half is
    // right: report it as an error rather than guess.
    const notCovered = (v: string | string[]) =>
      Array.isArray(v) ? v.includes("Not covered") : v === "Not covered";
    const variables = {
      "sector segment": sectorSegment,
      geography,
      "time resolution": timeResolution,
      "data format": dataFormat,
      granularity,
      "scope limitations": scopeLimitations,
    };
    const uncovered = Object.entries(variables)
      .filter(([, v]) => notCovered(v))
      .map(([k]) => k);
    if (uncovered.length > 0 && uncovered.length < 6) {
      report.error(
        `${id}/dataAvailability ${sector} ${metricName}: "Not covered" on ` +
          `${uncovered.join(", ")} only -- either every column says ` +
          `"Not covered" or none does`,
      );
      continue;
    }

    const key = [
      metricName,
      sector,
      [...sectorSegment].sort().join(","),
      [...geography].sort().join(","),
    ].join("\u0000");
    if (seen.has(key)) {
      skipped.push(`${metricName}: duplicate scope`);
      continue;
    }
    seen.add(key);
    byMetric.push({
      metricName,
      sector,
      sectorSegment,
      geography,
      timeResolution,
      dataFormat,
      granularity,
      scopeLimitations,
    });
  }

  // Emit in the cookbook's order rather than the workbook's, so the Data
  // Availability table reads the same for every pathway however the sheet was
  // sorted: sectors in SECTORS_BY_KEY order, then each sector's metrics in its
  // availabilityMetrics order. The sort is stable, so rows for the same metric
  // keep their sheet order. Anything the taxonomy does not list sorts last;
  // validation reports it.
  const rank = (list: readonly string[], value: string) => {
    const i = list.indexOf(value);
    return i === -1 ? list.length : i;
  };
  const sectorOrder = Object.values(SECTORS_BY_KEY).map((s) => s.displayName);
  byMetric.sort(
    (a, b) =>
      rank(sectorOrder, a.sector) - rank(sectorOrder, b.sector) ||
      rank(availabilityMetricsForSector(a.sector) ?? [], a.metricName) -
        rank(availabilityMetricsForSector(b.sector) ?? [], b.metricName),
  );

  const parts = [`${byMetric.length} availability row(s) emitted`];
  if (skipped.length)
    parts.push(`${skipped.length} skipped {${skipped.join("; ")}}`);
  if (bad.size) parts.push(`unrecognised values {${[...bad].join(", ")}}`);
  report.note(`${id}: ${parts.join("; ")}`);

  return byMetric.length > 0 ? { overall: null, byMetric } : null;
}

/**
 * Parse a per-sector list cell into a sector -> raw-tokens map. The workbook
 * spells these four ways, and all must keep every item:
 *
 *   `Power: [a, b]; Steel: [c]`   bracketed groups, comma-separated
 *   `Power: [a; b]`               bracketed, semicolon-separated
 *   `Power: a; b`                 a named sector followed by bare items
 *   `a; b`                        no sector named, keyed ""
 *
 * `;` separates groups only outside brackets, and an item without a label
 * belongs to the last sector named. Splitting on every `;` first used to keep
 * only the first item of the last three spellings, or none at all.
 */
export function parseSectorGroups(cell: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < cell.length; i++) {
    if (cell[i] === "[") depth++;
    else if (cell[i] === "]") depth = Math.max(0, depth - 1);
    else if (cell[i] === ";" && depth === 0) {
      parts.push(cell.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cell.slice(start));
  let sector = "";
  for (const part of parts) {
    // `Label:` starts a group when the label is a sector, or when what follows
    // is a list -- bracketed, or several comma-separated items. A group under
    // a label that is not a sector (`Electricity: [Solar PV, Wind]`) is kept
    // under that label, for the caller to report and drop: its items must not
    // join the previous sector's. Only a lone item after the colon -- `Gas:
    // CCGT` -- is read as one item whose text contains a colon (#1004).
    const match = /^\s*([^:[\]]+):\s*(.*)$/s.exec(part);
    const labelled =
      match && (normalizeSector(match[1]) || /[[,]/.test(match[2]))
        ? match
        : null;
    if (labelled) sector = labelled[1].trim();
    const items = (labelled ? labelled[2] : part)
      .replace(/[[\]]/g, "")
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length > 0) (out[sector] ??= []).push(...items);
  }
  return out;
}

/** Build v2 `sectors` for a new file from the Excel Sectors + Technology coverage. */
function buildSectors(
  sectorsCell: string,
  techCell: string,
  report: Report,
  id: string,
): Array<{ name: string; technologies: string[] }> {
  const techGroups = parseSectorGroups(techCell);
  // Normalize the tech-group keys to sector display names for lookup.
  const techBySector: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(techGroups)) {
    const s = normalizeSector(k);
    if (s) techBySector[s] = v;
  }
  const declared = [
    ...new Set(
      splitList(sectorsCell)
        .map(normalizeSector)
        .filter((s): s is string => s !== null),
    ),
  ];
  // Items with no sector label can only belong to a single-sector pathway --
  // there, even when the cell also has labelled groups (#1004: in
  // `Coal; Power: [Gas, Solar]`, Coal used to be dropped without a note).
  const unlabelled = techGroups[""] ?? [];
  if (unlabelled.length > 0 && declared.length > 1)
    report.note(
      `${id}/sectors: Technology coverage has item(s) with no sector label {${unlabelled.join(", ")}} ` +
        `but the pathway has ${declared.length} sectors -- write them as "Sector: [a, b]"; ` +
        `those technologies were dropped`,
    );
  for (const [label, items] of Object.entries(techGroups)) {
    if (label === "") continue;
    const s = normalizeSector(label);
    if (!s)
      report.note(
        `${id}/sectors: Technology coverage groups {${items.join(", ")}} under "${label}", ` +
          `which is not a sector -- dropped; label them with the sector they belong to`,
      );
    else if (!declared.includes(s))
      report.note(
        `${id}/sectors: Technology coverage lists ${s} {${items.join(", ")}}, a sector ` +
          `the pathway does not declare -- dropped`,
      );
  }
  const out: Array<{ name: string; technologies: string[] }> = [];
  const seen = new Set<string>();
  for (const rawName of splitList(sectorsCell)) {
    const name = normalizeSector(rawName);
    if (!name) {
      report.note(`${id}/sectors: "${rawName}" not a valid sector -- skipped`);
      continue;
    }
    if (seen.has(name)) continue;
    seen.add(name);
    const technologies: string[] = [];
    const rawTechs = [
      ...(techBySector[name] ?? []),
      ...(declared.length === 1 ? unlabelled : []),
    ];
    for (const rawTech of rawTechs) {
      const tech = normalizeTechnology(rawTech);
      if (tech && technologyBelongsToSector(tech, name) === "yes") {
        if (!technologies.includes(tech)) technologies.push(tech);
      } else if (rawTech) {
        report.note(
          `${id}/sectors.${name}: technology "${rawTech}" not valid for sector -- dropped`,
        );
      }
    }
    out.push({ name, technologies });
  }
  // Other sectors legitimately list none; a cell that yields none at all
  // means its spelling went unread.
  if (
    techCell.trim() &&
    !isAbsent(techCell) &&
    out.length > 0 &&
    out.every((s) => s.technologies.length === 0)
  )
    report.note(
      `${id}/sectors: no technologies could be read from Technology coverage "${techCell}"`,
    );
  return out;
}

/**
 * Note each metric that data availability marks as covered but `metric`
 * leaves out: the site's metric search reads only `metric`, so the pathway
 * would not show up for it. Availability-only metrics (technology cost,
 * investment requirement, ...) are not search metrics and are skipped.
 */
function reportUnlistedMetrics(
  metric: string[],
  dataAvailability: Json | undefined,
  report: Report,
  id: string,
): void {
  const rows =
    (dataAvailability?.byMetric as
      { metricName: string; dataFormat: string }[] | undefined) ?? [];
  const unlisted = new Set<string>();
  for (const row of rows) {
    if (row.dataFormat === "Not covered") continue;
    const m = normalizeMetric(row.metricName);
    if (m && !metric.includes(m)) unlisted.add(m);
  }
  for (const m of unlisted)
    report.note(
      `${id}/metric: data availability covers "${m}" but the Metric column doesn't list it`,
    );
}

/** Build the flat `metric` array from the Excel Metric cell. */
function buildMetrics(
  metricCell: string,
  report: Report,
  id: string,
): { metrics: string[]; unknown: string[] } {
  const groups = parseSectorGroups(metricCell);
  const metrics: string[] = [];
  const unknown: string[] = [];
  for (const tokens of Object.values(groups)) {
    for (const raw of tokens) {
      const m = normalizeMetric(raw);
      if (m) {
        if (!metrics.includes(m)) metrics.push(m);
      } else if (raw) {
        unknown.push(raw);
        report.note(
          `${id}/metric: "${raw}" not in metric vocabulary -- dropped`,
        );
      }
    }
  }
  return { metrics, unknown };
}

function parseYear(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : undefined;
}

function parseTemp(raw: string): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0.5 || n > 3) return undefined;
  return Math.round(n * 10) / 10;
}

// --------------------------------------------------------------------------
// Document assembly.
// --------------------------------------------------------------------------

type Json = Record<string, unknown>;

/** Assemble the full v2 document for one pathway. */
export function buildDoc(
  target: Target,
  meta: Row,
  sub: {
    keyFeatures: Row[];
    coreDrivers: Row | undefined;
    dependencies: Row[];
    dataAvailability: Row[];
  },
  existing: Json | null,
  template: Json | null,
  report: Report,
): Json {
  const id =
    target.mode === "new" ? target.id : String(existing?.id ?? target.file);

  // Geography: rebuilt from Excel where present, else keep existing.
  let geography = buildGeography(
    meta["Regions"] ?? "",
    report,
    id,
  ) as Geography | null;
  if (!geography) {
    // A blank Regions cell (#1115): an update keeps its own geography and says
    // so; a new pathway must not take the template's, which is another
    // scenario's coverage.
    if (target.mode === "new") {
      report.error(
        `${id}: Regions is blank -- a new pathway takes geography from the workbook only`,
      );
      geography = null;
    } else {
      geography = (existing?.geography as Geography | undefined) ?? null;
      if (geography)
        report.note(`${id}: Regions is blank -- kept existing geography`);
    }
  } else if (existing?.geography) {
    const before = JSON.stringify(existing.geography);
    const after = JSON.stringify(geography);
    if (before !== after) {
      report.note(
        `${id}: geography rebuilt. before regions=[${Object.keys((existing.geography as Geography).regions ?? {}).join(", ")}]` +
          ` country=[${Object.keys((existing.geography as Geography).country ?? {}).join(", ")}] global=${(existing.geography as Geography).global}` +
          ` -> after regions=[${Object.keys(geography.regions ?? {}).join(", ")}]` +
          ` country=[${Object.keys(geography.country ?? {}).join(", ")}] global=${geography.global}`,
      );
    }
  }

  // Sectors are rebuilt from the Excel for every file, not preserved: the
  // workbook's Sectors cell is authoritative (it drives which keyFeatures scopes
  // are in-bounds), and preserving a file's sectors could carry a technology
  // that violates #461 and fails schema:check. Technologies are filtered to the
  // sector's own vocabulary (technologiesForSector), dropping e.g. "BESS".
  const sectors = buildSectors(
    meta["Sectors"] ?? "",
    meta["Technology coverage"] ?? "",
    report,
    id,
  );
  if (sectors.length === 0 && existing?.sectors) {
    report.note(
      `${id}: Excel declared no parseable sectors -- kept existing sectors`,
    );
  }
  const effectiveSectors =
    sectors.length > 0
      ? sectors
      : ((existing?.sectors as typeof sectors) ?? []);
  const declaredSectors = new Set<string>(effectiveSectors.map((s) => s.name));

  // Metric: the workbook's Metric cell, for updates as for new files. It drives
  // the site's metric search, so a stale list hides a pathway from searches
  // for metrics it covers. An update whose cell yields nothing keeps its own.
  // The same metrics in a different order keep the file's order, so a re-import
  // only touches files whose metrics actually changed.
  // A cell with an item outside the vocabulary is only partly read, and a
  // partial list could drop metrics the file rightly has: such a cell may add
  // metrics to an update but not remove any.
  const { metrics: fromWorkbook, unknown } = buildMetrics(
    meta["Metric"] ?? "",
    report,
    id,
  );
  const existingMetric = (existing?.metric as string[] | undefined) ?? [];
  const sameSet =
    fromWorkbook.length === existingMetric.length &&
    fromWorkbook.every((m) => existingMetric.includes(m));
  const partial =
    target.mode === "update" && unknown.length > 0 && existingMetric.length > 0;
  const kept = partial
    ? existingMetric.filter((m) => !fromWorkbook.includes(m))
    : [];
  if (kept.length > 0)
    report.note(
      `${id}/metric: kept ${kept.map((m) => `"${m}"`).join(", ")} although the Metric column omits it, because the column has item(s) outside the vocabulary`,
    );
  const metric =
    target.mode === "update" && (fromWorkbook.length === 0 || sameSet)
      ? existingMetric
      : partial
        ? [
            ...existingMetric,
            ...fromWorkbook.filter((m) => !existingMetric.includes(m)),
          ]
        : fromWorkbook;

  const geoAllowed = allowedGeographies(geography ?? undefined);

  /*
    Each sub-sheet is rebuilt only when it has rows for this pathway (#1106).
    No rows at all means the sheet says nothing about the pathway -- most often
    a differently spelled publisher or pathway code, which orphanSubRows only
    notes -- not that the pathway has no key features, drivers or dependencies.
    An update keeps what its file already carries, as dataAvailability always
    has, rather than writing empty arrays and null drivers over it. Each case is
    reported per sheet, so a sheet that silently stopped matching shows up.
  */
  const keepExisting = <T>(
    sheet: string,
    field: string,
    hasRows: boolean,
    build: () => T,
  ): T => {
    if (hasRows) return build();
    const kept = existing?.[field];
    if (target.mode === "update" && kept !== undefined) {
      report.note(`${id}: no ${sheet} rows -- kept existing ${field}`);
      return kept as T;
    }
    report.note(`${id}: no ${sheet} rows -- ${field} left empty`);
    return build();
  };
  const keyFeatures = keepExisting(
    "key_features",
    "keyFeatures",
    sub.keyFeatures.length > 0,
    () =>
      buildKeyFeatures(
        sub.keyFeatures,
        declaredSectors,
        geoAllowed,
        report,
        id,
      ),
  );
  const coreDrivers = keepExisting(
    "core_drivers",
    "coreDrivers",
    sub.coreDrivers !== undefined,
    () => buildCoreDrivers(sub.coreDrivers, report, id),
  );
  const dependencies = keepExisting(
    "dependencies",
    "dependencies",
    sub.dependencies.length > 0,
    () => buildDependencies(sub.dependencies, declaredSectors, report, id),
  );
  const dataAvailability = keepExisting(
    "data_availability",
    "dataAvailability",
    sub.dataAvailability.length > 0,
    () => {
      const built = buildDataAvailability(
        sub.dataAvailability,
        declaredSectors,
        geoAllowed,
        report,
        id,
      );
      if (built) return built;
      // Rows, but none usable -- all for an undeclared sector, say. Dropping
      // the field would erase the file's block without a word, and it is
      // optional, so validation would not notice. Keep it and say so instead;
      // if it no longer fits the pathway, validateBuiltDocs refuses it.
      const kept = existing?.dataAvailability;
      if (target.mode === "update" && kept !== undefined) {
        report.note(
          `${id}: no usable data_availability rows -- kept existing dataAvailability`,
        );
        return kept;
      }
      return undefined;
    },
  ) as Json | undefined;
  reportUnlistedMetrics(metric, dataAvailability, report, id);

  // pathwayDescription from the Excel "Pathway Overview"; keep existing otherwise.
  let pathwayDescription: string | null;
  const overview = (meta["Pathway Overview"] ?? "").trim();
  if (overview && !isAbsent(overview)) {
    pathwayDescription = ensurePeriod(overview);
    withinLimit(pathwayDescription, 2500, `${id}/pathwayDescription`, report);
  } else {
    pathwayDescription =
      (existing?.pathwayDescription as string | null | undefined) ?? null;
  }

  /*
    Scalars (#1115): the workbook's value when the cell is valid. Otherwise an
    update keeps its own value and the report says so; it used to happen
    silently, so an edit that failed to parse looked like no edit. A new
    pathway has no value of its own, and the template's belongs to another
    scenario -- inheriting it gave new files a sibling's temperature and
    net-zero year -- so an invalid cell is an error, a blank required one too,
    and a blank optional one leaves the field out.
  */
  const scalar = <T>(
    column: string,
    field: string,
    parse: (raw: string) => T | undefined,
    requiredForNew = false,
  ): T | undefined => {
    const raw = (meta[column] ?? "").trim();
    // Blank as the rest of the importer reads it: empty, NULL or n/a.
    const blank = isAbsent(raw);
    const parsed = blank ? undefined : parse(raw);
    if (parsed !== undefined) return parsed;
    const what = !blank
      ? `"${raw}" is not a valid ${column}`
      : `${column} is blank${raw ? ` ("${raw}")` : ""}`;
    if (target.mode === "new") {
      if (!blank || requiredForNew)
        report.error(
          `${id}: ${what} -- a new pathway takes ${field} from the workbook only`,
        );
      return undefined;
    }
    const kept = existing?.[field] as T | undefined;
    if (kept !== undefined)
      report.note(
        `${id}: ${what} -- kept existing ${field} ${JSON.stringify(kept)}`,
      );
    else if (!blank) report.note(`${id}: ${what} -- ${field} left out`);
    return kept;
  };
  const pathwayType = scalar(
    "Pathway Type",
    "pathwayType",
    (raw) => matchEnum(raw, PATHWAY_TYPES) ?? undefined,
    true,
  );
  const modelYearStart = scalar(
    "Start Year of Model",
    "modelYearStart",
    parseYear,
  );
  const modelYearEnd = scalar("End Year of Model", "modelYearEnd", parseYear);
  // "Not reached" is a value, not a bad cell: the pathway has no net-zero year,
  // so the field goes, even on an update whose file had one. Matched as a
  // prefix, so "Not reached by 2100" or "Not reached within the model
  // horizon" say the same; otherwise an update kept its old year.
  const netzeroCell = (meta["Net Zero Reached"] ?? "").trim();
  let modelYearNetzero: number | undefined;
  if (/^not reached\b/i.test(netzeroCell)) {
    if (existing?.modelYearNetzero !== undefined)
      report.note(
        `${id}: Net Zero Reached says "${netzeroCell}" -- removed modelYearNetzero ${String(existing.modelYearNetzero)}`,
      );
  } else {
    modelYearNetzero = scalar("Net Zero Reached", "modelYearNetzero", (raw) => {
      const year = parseYear(raw);
      return year !== undefined && year >= 2030 ? year : undefined;
    });
  }
  const modelTempIncrease = scalar(
    "Modeled Temperature Increase",
    "modelTempIncrease",
    parseTemp,
  );

  // Publication / name / description.
  let publication: unknown;
  let name: unknown;
  let description: unknown;
  if (target.mode === "new") {
    // Checked only here: an update keeps its existing name, description and
    // publication, so those cells are not imported for it.
    const pathwayName = (meta["Name of Pathway"] ?? "").trim();
    withinLimit(pathwayName, 200, `${id}/name`, report);
    const { code } = scenarioParts(pathwayName);
    withinLimit(code, 20, `${id}/name: short name "(${code})"`, report);
    const full = pathwayName
      .replace(/\s*\([^)]*\)/g, "")
      .replace(/\s*\[[A-Z]{2}\]/g, "")
      .trim();
    // #1128 I9: a new pathway has no name or description to fall back on, and
    // a blank cell used to give `{full: "", short: ""}` and the description ".".
    if (!full)
      report.error(
        pathwayName
          ? `${id}: Name of Pathway "${pathwayName}" is only a code -- a new pathway needs a full name`
          : `${id}: Name of Pathway is blank -- a new pathway needs one`,
      );
    name = { full, short: code };
    const rawDesc = (meta["Description"] ?? "").trim();
    if (isAbsent(rawDesc))
      report.error(`${id}: Description is blank -- a new pathway needs one`);
    const desc = ensurePeriod(rawDesc);
    withinLimit(desc, 100, `${id}/description`, report);
    description = desc;
    publication = buildPublicationForNew(
      template?.publication as Json,
      meta,
      report,
      id,
    );
  } else {
    publication = existing?.publication;
    name = existing?.name;
    description = existing?.description;
  }

  const doc: Json = {
    $schema: V2_ID,
    id,
    publication,
    name,
    description,
    geography,
    pathwayType,
  };
  if (modelTempIncrease !== undefined)
    doc.modelTempIncrease = modelTempIncrease;
  if (modelYearStart !== undefined) doc.modelYearStart = modelYearStart;
  if (modelYearEnd !== undefined) doc.modelYearEnd = modelYearEnd;
  if (modelYearNetzero !== undefined) doc.modelYearNetzero = modelYearNetzero;
  doc.sectors = effectiveSectors;
  doc.pathwayDescription = pathwayDescription;
  doc.metric = metric;
  doc.keyFeatures = keyFeatures;
  doc.coreDrivers = coreDrivers;
  doc.dependencies = dependencies;
  if (dataAvailability) doc.dataAvailability = dataAvailability;
  return doc;
}

/** Publication block for a new file: template's publisher block + Excel title/year. */
function buildPublicationForNew(
  template: Json | undefined,
  meta: Row,
  report: Report,
  id: string,
): Json {
  const pub: Json = template ? JSON.parse(JSON.stringify(template)) : {};
  const title = (meta["Name of publication"] ?? "").trim();
  withinLimit(title, 200, `${id}/publication.title`, report);
  const year = parseYear(meta["Year of Publication"] ?? "");
  const oldYear = pub.year as number | undefined;
  if (title) pub.title = { ...(pub.title as Json), full: title };
  if (year !== undefined) pub.year = year;
  /*
    Links come from the template, which is another edition when the years
    differ. The first occurrence of the template's year in each URL is bumped
    (WEO 2024 -> 2025), but that is a guess: in `/2024/10/weo-2024.pdf` it
    changes the folder date and not the file name, and replacing every
    occurrence would be wrong too, since a folder date is not the edition
    year. So every link of a new pathway from another edition is listed in the
    report, rewritten or not, for someone to check it resolves (#1005).
  */
  if (oldYear && year && oldYear !== year && Array.isArray(pub.links)) {
    const from = String(oldYear);
    const to = String(year);
    pub.links = (
      pub.links as Array<{ url?: string; description?: string }>
    ).map((l) => {
      const url = l.url;
      if (!url) return l;
      if (!url.includes(from)) {
        report.note(
          `${id}/publication.links: kept "${url}" from the ${from} template unchanged -- check it is right for ${to}`,
        );
        return l;
      }
      const rewritten = url.replace(from, to);
      const leftover = rewritten.includes(from)
        ? ` (it still mentions ${from})`
        : "";
      report.note(
        `${id}/publication.links: rewrote "${url}" -> "${rewritten}"${leftover} -- check it resolves`,
      );
      return { ...l, url: rewritten };
    });
  }
  if (!template)
    report.note(
      `${id}: no template for publication -- block may be incomplete`,
    );
  return pub;
}

// --------------------------------------------------------------------------
// Main.
// --------------------------------------------------------------------------

async function readJson(file: string): Promise<Json | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as Json;
  } catch {
    return null;
  }
}

/**
 * The file an update rewrites, or the template a new file copies its
 * publication block from; null when the pathway cannot be built. A missing
 * template is an authoring error, so the import stops instead of writing a
 * file without a publication block.
 */
export async function loadTargetFiles(
  key: string,
  target: Target,
  report: Report,
): Promise<{ existing: Json | null; template: Json | null } | null> {
  if (target.mode === "new") {
    const template = await readJson(target.templateFile);
    if (!template) {
      report.error(
        `template ${target.templateFile} for ${key} not found or unreadable -- fix TARGETS or restore the file`,
      );
      return null;
    }
    return { existing: null, template };
  }
  const existing = await readJson(target.file);
  if (!existing) {
    report.note(`${key}: target file ${target.file} not found -- skipped`);
    return null;
  }
  // Updates build on the file's own v2 fields, so anything else (a retired v1
  // file, #981) would be rebuilt from the workbook alone and lose them. The v1
  // codemods were deleted with v1 itself, so the message says where to get one.
  if (existing.$schema !== V2_ID) {
    report.error(
      `${key}: target file ${target.file} has $schema ${JSON.stringify(existing.$schema)}, expected ${V2_ID}. ` +
        `Convert it to v2 first: a v1 file can go through scripts/codemod-v1-to-v2.ts, ` +
        `which was deleted when v1 was retired (#981) -- restore it from git history to run it.`,
    );
    return null;
  }
  return { existing, template: null };
}

/** Group sub-sheet rows by canonical key. */
function groupByKey(rows: Row[]): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const row of rows) {
    const key = rowKey(row);
    if (!key) continue;
    (map.get(key) ?? map.set(key, []).get(key)!).push(row);
  }
  return map;
}

function rowKey(row: Row): string | null {
  return canonicalKey(
    row["Name of Publisher"] ?? "",
    row["Name of Pathway"] ?? "",
    row["Name of publication"] ?? "",
  );
}

/**
 * Sub-sheet rows that belong to no metadata row, one line per pathway and
 * sheet. Such rows are never imported, so a spelling that differs from the
 * metadata sheet (a year-less WEO title, a changed code) would otherwise lose
 * a pathway's key features or drivers without a word.
 */
/**
 * Metadata rows that would write the same file, one error per file (#1113).
 *
 * Each would be built and written in turn, the last silently winning -- and
 * with scenario codes like REF repeated across publishers, the rows need not
 * even be the same pathway. Grouped by file rather than key so that two keys
 * mapped onto one file are caught too.
 */
export function duplicateTargets(
  metadata: Row[],
  targets: Record<string, Target> = TARGETS,
): string[] {
  const byFile = new Map<string, { key: string; labels: string[] }>();
  for (const row of metadata) {
    const key = rowKey(row);
    const target = key === null ? undefined : targets[key];
    if (!key || !target) continue;
    const label = `"${row["Name of Publisher"] ?? ""} | ${row["Name of Pathway"] ?? ""}"`;
    const hit = byFile.get(target.file);
    if (hit) hit.labels.push(label);
    else byFile.set(target.file, { key, labels: [label] });
  }
  return [...byFile]
    .filter(([, { labels }]) => labels.length > 1)
    .map(
      ([file, { key, labels }]) =>
        `metadata: ${labels.length} rows resolve to ${file} (key ${key}): ` +
        `${labels.join(", ")} -- only one row may import into a file; ` +
        "fix the publisher or pathway name of the others",
    );
}

/**
 * Check every built file the way `schema:check` will (#1128 I6): the JSON
 * schema, then the cross-field scope rules (validateScopedEntries). Each
 * problem is an authoring error, so a file that would fail the check is never
 * written. Before this ran, the importer could write data-availability rows
 * the scope rules reject -- "Capacity" for Steel, a "Global; Unspecified"
 * geography -- and kept sub-sheet values (#1106) that no longer fit the
 * rebuilt sectors.
 */
export function validateBuiltDocs(
  pending: readonly { file: string; doc: Json }[],
  report: Report,
): void {
  const { valid, invalid } = validateFilesBySchema(
    pending.map(({ file, doc }) => ({ name: file, data: doc })),
    [pathwayMetadataV2Schema],
    commonSchemas,
  );
  for (const { name, errors } of invalid)
    for (const e of errors) report.error(`${name}: schema: ${e}`);
  for (const { name, data } of valid)
    for (const e of validateScopedEntries(data as PathwayMetadataV2))
      report.error(`${name}: scope: ${e}`);
}

/**
 * Workbook rows the import cannot place (#993): metadata rows with no TARGETS
 * entry, and sub-sheet rows that match no metadata row. Skipping them with
 * only a report line made a pathway easy to miss -- a typo in a code, a
 * publisher spelled differently, or a pathway not yet set up -- so by default
 * each kind is an authoring error and nothing is written. `--allow-unmatched`
 * is for a workbook that deliberately holds pathways not ready to import: the
 * rows are then listed and skipped, as before.
 */
export function reportUnrecognizedRows(
  unmatched: readonly string[],
  orphans: readonly string[],
  allowUnmatched: boolean,
  report: Report,
): void {
  const kinds: Array<[string, readonly string[], string]> = [
    [
      "workbook metadata row(s) with no TARGETS entry",
      unmatched,
      "add a TARGETS entry, or fix the publisher or pathway name",
    ],
    [
      "sub-sheet row(s) matching no metadata row",
      orphans,
      "fix the publisher or pathway name to match the metadata row",
    ],
  ];
  for (const [what, rows, fix] of kinds) {
    if (rows.length === 0) continue;
    const list = `${rows.length} ${what}: ${rows.join(" ;; ")}`;
    if (allowUnmatched)
      report.note(`${list} -- not imported (--allow-unmatched)`);
    else
      report.error(
        `${list} -- ${fix}, or re-run with --allow-unmatched to skip them`,
      );
  }
}

export function orphanSubRows(
  metadata: Row[],
  subSheets: Record<string, Row[]>,
): string[] {
  const metaKeys = new Set(metadata.map(rowKey).filter((k) => k !== null));
  const out: string[] = [];
  for (const [sheet, rows] of Object.entries(subSheets)) {
    const seen = new Set<string>();
    for (const row of rows) {
      const key = rowKey(row);
      if (key !== null && metaKeys.has(key)) continue;
      const label = `${sheet}: ${row["Name of Publisher"] ?? ""} | ${row["Name of Pathway"] ?? ""} (key=${key ?? "?"})`;
      if (!seen.has(label)) {
        seen.add(label);
        out.push(label);
      }
    }
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const allowUnmatched = args.includes("--allow-unmatched");
  const getArg = (flag: string, def: string) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  const xlsx = getArg("--xlsx", "pathway_data_prepared.xlsx");
  const prefix = getArg("--sheet-prefix", SHEET_PREFIX);
  const outRoot = getArg("--out", "src/data");
  void outRoot; // targets carry explicit paths; --out reserved for future use.

  const report = new Report();
  const sheets = await readWorkbook(xlsx, prefix, report);
  report.note(
    `Read ${xlsx} sheets ${prefix}{metadata,key_features,core_drivers,dependencies,data_availability}: ` +
      `${sheets.metadata.length} pathways, ${sheets.keyFeatures.length} key-feature rows, ` +
      `${sheets.dataAvailability.length} data-availability rows.`,
  );

  const kfByKey = groupByKey(sheets.keyFeatures);
  const cdByKey = groupByKey(sheets.coreDrivers);
  const depByKey = groupByKey(sheets.dependencies);
  const daByKey = groupByKey(sheets.dataAvailability);

  const seenKeys = new Set<string>();
  let updated = 0;
  let created = 0;
  const unmatched: string[] = [];
  // Written only once every pathway has been built without an error, so a
  // workbook with mistakes leaves src/data untouched rather than half-imported.
  const pending: { file: string; doc: Json }[] = [];

  for (const e of duplicateTargets(sheets.metadata)) report.error(e);

  report.section("Per-pathway");
  for (const meta of sheets.metadata) {
    const publisher = meta["Name of Publisher"] ?? "";
    const pathway = meta["Name of Pathway"] ?? "";
    const key = canonicalKey(
      publisher,
      pathway,
      meta["Name of publication"] ?? "",
    );
    if (!key || !TARGETS[key]) {
      unmatched.push(`${publisher} | ${pathway} (key=${key ?? "?"})`);
      continue;
    }
    seenKeys.add(key);
    const target = TARGETS[key];
    const files = await loadTargetFiles(key, target, report);
    if (!files) continue;
    const { existing, template } = files;

    const sub = {
      keyFeatures: kfByKey.get(key) ?? [],
      coreDrivers: pickCoreDriversRow(cdByKey.get(key) ?? [], report, key),
      dependencies: depByKey.get(key) ?? [],
      dataAvailability: daByKey.get(key) ?? [],
    };

    const doc = buildDoc(target, meta, sub, existing, template, report);

    pending.push({ file: target.file, doc });
    if (target.mode === "new") {
      created++;
      report.note(
        `NEW  ${target.file}${target.note ? ` (${target.note})` : ""}`,
      );
    } else {
      updated++;
      report.note(
        `UPD  ${target.file}${target.note ? ` (${target.note})` : ""}`,
      );
    }
  }

  // Targets in the table that no metadata row hit.
  for (const [key, t] of Object.entries(TARGETS)) {
    if (!seenKeys.has(key))
      report.note(`table entry ${key} -> ${t.file} had no matching Excel row`);
  }

  report.section("Summary");
  report.note(
    `${dryRun ? "Would update" : "Updated"} ${updated} file(s), ` +
      `${dryRun ? "would create" : "created"} ${created} new file(s).`,
  );
  // Last, so it sees each file exactly as it would be written.
  validateBuiltDocs(pending, report);
  const orphans = orphanSubRows(sheets.metadata, {
    key_features: sheets.keyFeatures,
    core_drivers: sheets.coreDrivers,
    dependencies: sheets.dependencies,
    data_availability: sheets.dataAvailability,
  });
  reportUnrecognizedRows(unmatched, orphans, allowUnmatched, report);
  console.info(report.lines.join("\n"));

  if (report.errors.length > 0) {
    console.error(
      `\n## ${report.errors.length} authoring error(s) -- nothing written\n` +
        "Fix these in the workbook and re-run the import:\n" +
        report.errors.map((e) => `  - ${e}`).join("\n"),
    );
    process.exitCode = 1;
    return;
  }
  if (dryRun) return;
  // All or nothing (#1128 I7): a missing publisher folder is created, and a
  // failed write puts back every file already written.
  await commitWrites(
    pending.map(({ file, doc }) => ({
      path: file,
      text: `${JSON.stringify(doc, null, 2)}\n`,
    })),
  );
  console.info(
    '\nRun `npm run schema:check` and `npx prettier --write "src/data/**/*.json"` next.',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => {
    console.error(String(e instanceof Error ? e.stack : e));
    process.exit(1);
  });
}
