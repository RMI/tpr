/**
 * The containment exemption follows what the reader searched for, not how many
 * codes it resolves to (#1116). No filter region has a single member today, so
 * one is added here; in its own file because vi.mock applies module-wide.
 */
import { describe, expect, it, vi } from "vitest";
import type { PathwayMetadataType } from "../types";
import { seedGeographyFromFilters } from "./scopeSeed";

vi.mock("./filterRegions", async (importOriginal) => {
  const original = await importOriginal<typeof import("./filterRegions")>();
  const extra = { "One-Member Region": ["TL"] };
  return {
    ...original,
    FILTER_REGIONS: { ...original.FILTER_REGIONS, ...extra },
    selectedGeographyToISO: (value: string) =>
      Object.hasOwn(extra, value)
        ? { kind: "iso", iso: new Set(extra[value as keyof typeof extra]) }
        : original.selectedGeographyToISO(value),
  };
});

/** A global pathway whose only region contains TL among ten others. */
const pathway = {
  sectors: [{ name: "Power", technologies: [] }],
  geography: {
    global: true,
    regions: {
      "Wider Region": [
        ...["BN", "ID", "KH", "LA", "MM", "MY", "PH", "SG", "TH", "VN"],
        "TL",
      ],
    },
    country: {},
  },
} as unknown as PathwayMetadataType;

describe("containment exemption by request kind (#1116)", () => {
  it("is not granted to a one-member filter region", () => {
    // 1 / 11: contained, but a region request must clear the cutoff.
    expect(seedGeographyFromFilters("One-Member Region", pathway)).toBeNull();
  });

  it("is still granted to the country with the same single code", () => {
    expect(seedGeographyFromFilters("TL", pathway)).toBe("Wider Region");
  });
});
