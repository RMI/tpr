/**
 * Pathway addresses that were live on production and were then removed, with
 * a short explanation and the pathways to offer instead (#1202).
 *
 * The detail page shows this on its not-found view, so that someone following
 * an old link or search result learns what happened and where to go.
 *
 * This is the permanent answer for these addresses, not a stopgap: #1198
 * decided against redirects. A redirect to one NGFS model would quietly swap
 * the numbers someone bookmarked, since the three models give different
 * results; and nothing in the newer Malaysia report replaces MAP or MAP1.
 * Keep these entries while the old addresses may still be linked from
 * elsewhere. The page stays noindex, so search engines drop them meanwhile.
 */
export interface RetiredPathway {
  /** Heading of the notice. */
  heading: string;
  /** What happened to the pathway, in a sentence or two. */
  explanation: string;
  /** Ids of the pathways to offer instead, in display order. */
  replacements: readonly string[];
}

const NGFS_MODELS = ["GCAM", "MESSAGE", "REMIND"] as const;

// The 2026-12-08 release replaced each NGFS Phase V scenario with one pathway
// per model. `NGFS-B2DS-2024` became `NGFS-B2C-*` (confirmed in #1198).
function splitByModel(scenarioName: string, newCode: string): RetiredPathway {
  return {
    heading: "This scenario is now published per model",
    explanation: `The NGFS publishes ${scenarioName} separately for each of the three models it uses, and their results differ. Choose a model:`,
    replacements: NGFS_MODELS.map((m) => `NGFS-${newCode}-${m}-2024`),
  };
}

// Removed in c0d8d5ff: the Phase 2.2 report has no MAP or MAP1 scenario.
function malaysiaPhase21(scenarioName: string): RetiredPathway {
  return {
    heading: "This pathway has been retired",
    explanation: `${scenarioName} came from the ASEAN Green Future Phase 2.1 report for Malaysia. The newer Phase 2.2 report has no such scenario. These Malaysia pathways come from the newer report:`,
    replacements: [
      "UNSDSN-CW-EP-MY-2024",
      "UNSDSN-CW-OEP-MY-2024",
      "UNSDSN-CW-OMAP-MY-2024",
    ],
  };
}

export const RETIRED_PATHWAYS: ReadonlyMap<string, RetiredPathway> = new Map([
  ["NGFS-B2DS-2024", splitByModel("the Below 2°C scenario", "B2C")],
  ["NGFS-CP-2024", splitByModel("the Current Policies scenario", "CP")],
  ["NGFS-DT-2024", splitByModel("the Delayed Transition scenario", "DT")],
  ["NGFS-FW-2024", splitByModel("the Fragmented World scenario", "FW")],
  ["NGFS-LD-2024", splitByModel("the Low Demand scenario", "LD")],
  [
    "NGFS-NDC-2024",
    splitByModel("the Nationally Determined Contributions scenario", "NDC"),
  ],
  ["NGFS-NZ2050-2024", splitByModel("the Net Zero 2050 scenario", "NZ2050")],
  [
    "UNSDSN-CW-MAP-MY-2024",
    malaysiaPhase21("The More Ambitious Policy scenario"),
  ],
  [
    "UNSDSN-CW-MAP1-MY-2024",
    malaysiaPhase21("The More Ambitious Policy 1 scenario"),
  ],
]);
