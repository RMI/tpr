import { describe, it, expect } from "vitest";
import type { PathwayMetadataType } from "../types";
import {
  canonicalUrl,
  pageTitle,
  pathwayPageDescription,
  pathwayPageName,
} from "./seoMeta";

const pathway = {
  id: "PUB-NZ-2025",
  name: { full: "Net Zero Scenario", short: "NZ" },
  description: "Normative global 1.5°C pathway reaching net zero CO2 by 2050",
  publication: {
    publisher: { full: "Publisher Agency", short: "PA" },
    title: { full: "Outlook 2025" },
    year: 2025,
  },
} as unknown as PathwayMetadataType;

describe("seoMeta (#1206)", () => {
  it("puts the page's own name before the site name", () => {
    expect(pageTitle("Find pathways")).toBe(
      "Find pathways | Transition Pathways Repository",
    );
    expect(pageTitle()).toBe("Transition Pathways Repository");
  });

  it("names a pathway with its publisher and edition year", () => {
    expect(pathwayPageName(pathway)).toBe("Net Zero Scenario (PA, 2025)");
  });

  it("uses the publisher's full name when it has no short one", () => {
    const noShort = {
      ...pathway,
      publication: {
        ...pathway.publication,
        publisher: { full: "Publisher Agency" },
      },
    } as PathwayMetadataType;
    expect(pathwayPageName(noShort)).toBe(
      "Net Zero Scenario (Publisher Agency, 2025)",
    );
  });

  it("describes a pathway as a scenario, ending its summary with one full stop", () => {
    expect(pathwayPageDescription(pathway)).toBe(
      "Normative global 1.5°C pathway reaching net zero CO2 by 2050. Assumptions, scope and data for this scenario.",
    );
    const withStop = { ...pathway, description: "Ends with a stop." };
    expect(pathwayPageDescription(withStop)).toMatch(
      /^Ends with a stop\. Assumptions/,
    );
  });

  it("stays within what search results show for the longest summary the schema allows", () => {
    // pathwayMetadata.v2.json: description maxLength 100, ending in "."
    const longest = { ...pathway, description: "x".repeat(99) + "." };
    expect(pathwayPageDescription(longest).length).toBeLessThanOrEqual(160);
  });

  it("always points the canonical address at the production site", () => {
    expect(canonicalUrl("/pathway/PUB-NZ-2025")).toBe(
      "https://pathways.rmi.org/pathway/PUB-NZ-2025",
    );
  });
});
