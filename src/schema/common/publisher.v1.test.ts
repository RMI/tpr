import { describe, it, expect } from "vitest";
import { validateFilesBySchema } from "../../utils/validateData";
import { commonSchemas } from ".";
import pathwayMetadata from "../pathwayMetadata.v2.json" with { type: "json" };
import publicationJson from "./publication.v1.json" with { type: "json" };
import publisherJson from "./publisher.v1.json" with { type: "json" };
import v2Minimal from "../../../testdata/valid/pathwayMetadata_v2_minimal.json" with { type: "json" };

/**
 * The publisher list lives in its own file so the content team can own it
 * (#1172): adding a publisher is one entry, and a misspelling gives one error.
 */

type Label = { full: string; short?: string };

function errorsFor(publisher: Label): string[] {
  const data = {
    ...v2Minimal,
    publication: { ...v2Minimal.publication, publisher },
  };
  const { invalid } = validateFilesBySchema(
    [{ name: "pathway.json", data }],
    [pathwayMetadata],
    commonSchemas,
  );
  return invalid.flatMap((p) => p.errors);
}

describe("publisher.v1 (#1172)", () => {
  const publishers = publisherJson.enum as Label[];

  it("accepts every listed publisher, with or without a short name", () => {
    expect(publishers.some((p) => p.short === undefined)).toBe(true);
    for (const publisher of publishers)
      expect(errorsFor(publisher)).toEqual([]);
  });

  it("reports a misspelled publisher as a single error", () => {
    const errors = errorsFor({
      full: "Internatonal Energy Agency",
      short: "IEA",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/publication/publisher");
  });

  it("rejects a listed full name with the wrong short name", () => {
    expect(
      errorsFor({ full: "International Energy Agency", short: "JRC" }),
    ).toHaveLength(1);
  });

  it("lists each publisher once, in alphabetical order of the full name", () => {
    const names = publishers.map((p) => p.full);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      [...names].sort((a, b) =>
        a.localeCompare(b, "en", { sensitivity: "base" }),
      ),
    );
  });

  it("is the only place publishers are listed", () => {
    expect(publicationJson.properties.publisher.$ref).toBe(publisherJson.$id);
    expect(publicationJson).not.toHaveProperty("definitions");
  });
});
