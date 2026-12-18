import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import PathwaySearch from "./PathwaySearch";
import { pathwayMetadata } from "../data/pathwayMetadata";
import { groupEditions } from "../utils/pathwayEditions";
import { PathwayMetadataType } from "../types";
import userEvent from "@testing-library/user-event";
import { FilterProvider } from "../context/FilterContext";
import { ComparisonProvider } from "../context/ComparisonContext";

// Mock the PathwayCard component to simplify testing
vi.mock("../components/PathwayCard", () => ({
  default: ({ pathway }: { pathway: PathwayMetadataType }) => (
    <div
      data-testid="pathway-card"
      data-pathway-id={pathway.id}
    >
      {pathway.name.short || pathway.name.full}
    </div>
  ),
}));

describe("PathwaySearch component", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  const renderPathwaySearch = () => {
    return render(
      <MemoryRouter>
        <FilterProvider>
          <ComparisonProvider>
            <PathwaySearch />
          </ComparisonProvider>
        </FilterProvider>
      </MemoryRouter>,
    );
  };

  it("renders one PathwayCard per edition series, not per record", () => {
    renderPathwaySearch();
    /*
      Replaces "a card for each pathway in the data". The grid now shows one
      card per series: a pathway re-published under a new year is one pathway
      with two editions, not two pathways, and showing both put two
      near-identical cards side by side.

      queryAll (not getAll) so an empty dataset yields [] rather than throwing —
      src/data may be fully excluded by validation until it is migrated.
    */
    const expectedCards = groupEditions(pathwayMetadata).length;
    const pathwayCards = screen.queryAllByTestId("pathway-card");
    expect(pathwayCards).toHaveLength(expectedCards);
  });

  it("has one page heading, for screen readers and search engines (#1209)", () => {
    renderPathwaySearch();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Find pathways" }),
    ).toBeInTheDocument();
  });

  /*
    The agreed deviation on the result total ("Found N pathways" counts records,
    not cards) needed no code change: `pathwaysNumber` was already
    `filteredPathways.length`. There is nothing new to assert, and the real
    total only renders once a filter is applied, so no test is added for it.
    The gap it creates is the difference asserted below.
  */
  it("collapses a multi-edition series into a single card", () => {
    // The behaviour the count above is really asserting, stated directly so a
    // corpus with no multi-edition series cannot make that test vacuous.
    const groups = groupEditions(pathwayMetadata);
    const multi = groups.filter((g) => g.editions.length > 1);
    expect(multi.length).toBeGreaterThan(0);
    expect(groups.length).toBeLessThan(pathwayMetadata.length);
  });

  it("cancels the pending filtering timer on unmount", () => {
    /*
      The filter effect turns the spinner off 300 ms later. Left pending, that
      timer could fire after a test file's jsdom was torn down and fail the run
      with "ReferenceError: window is not defined" (see PR #1154).
    */
    vi.useFakeTimers();
    try {
      const { unmount } = renderPathwaySearch();
      // Non-vacuous: the timer must exist before we check it is cleared.
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PathwaySearch integration: dropdowns render and filter with 'None'", () => {
  // IMPORTANT: we dynamically render PathwaySearch AFTER mocking pathwayMetadata,
  // so these tests don't interfere with any existing unit tests in this file.
  let PathwaySearchUnderTest: React.ComponentType<unknown>;

  // Use a typed userEvent instance to avoid "no-unsafe-call" on user interactions
  let u: ReturnType<typeof userEvent.setup>;

  const fixtures = [
    {
      id: "A",
      name: { full: "Pathway A", short: "no sectors, no geo, no temp" },
      sectors: undefined, // -> Sector "None"
      geography: undefined, // -> Geography "None"
      modelTempIncrease: undefined, // -> Temperature "None"
      pathwayType: "Net Zero",
      modelYearNetzero: 2050,
      metric: [],
      keyFeatures: {
        // "across regions", not a country: a pathway declaring no geography can
        // name no place, so the sentinel is the only token it could carry.
        emissionsTrajectory: [
          {
            sector: "across sectors",
            geography: "across regions",
            value: "foo",
          },
        ],
      },
    },
    {
      id: "B",
      name: { full: "Pathway B", short: "Power, Europe, 2°C" },
      sectors: [{ name: "Power" }],
      // Geography matches by ISO overlap now, so coverage carries real codes.
      // "Europe" here is represented by Germany (DE), "Asia" by Japan (JP).
      geography: { country: { DE: ["DE"] } },
      modelTempIncrease: 2,
      pathwayType: "Net Zero",
      modelYearNetzero: 2050,
      metric: ["Capacity"],
      keyFeatures: {
        emissionsTrajectory: [
          { sector: "across sectors", geography: "DE", value: "foo" },
        ],
      },
    },
    {
      id: "C",
      name: { full: "Pathway C", short: "empty sectors[], empty geo[], 1.5°C" },
      sectors: [], // -> Sector "None"
      geography: {}, // -> Geography "None"
      modelTempIncrease: 1.5,
      pathwayType: "NZi2050",
      modelYearNetzero: 2040,
      metric: [],
      keyFeatures: {
        emissionsTrajectory: [], // no geography declared -> no scope to attach a value to
      },
    },
    {
      id: "D",
      name: { full: "Pathway D", short: "Steel, Asia, no temp" },
      sectors: [{ name: "Steel" }],
      geography: { country: { JP: ["JP"] } },
      modelTempIncrease: undefined, // -> Temperature "None"
      pathwayType: "BAU",
      modelYearNetzero: 2030,
      metric: ["Capacity", "Generation"],
      keyFeatures: {
        emissionsTrajectory: [
          { sector: "across sectors", geography: "JP", value: "bar" },
        ],
      },
    },
    {
      id: "E",
      name: { full: "Pathway E", short: "Power, Europe+Asia, 2°C" },
      sectors: [{ name: "Power" }],
      geography: { country: { DE: ["DE"], JP: ["JP"] } },
      modelTempIncrease: 2,
      pathwayType: "Net Zero",
      modelYearNetzero: 2050,
      metric: ["Generation"],
      keyFeatures: {
        emissionsTrajectory: [
          { sector: "across sectors", geography: "DE", value: "bar" },
        ],
      },
    },
  ] as const;

  async function mountWithFixtures(): Promise<void> {
    sessionStorage.clear();
    // Reset module graph so our mock applies to the next import.
    vi.resetModules();
    // Mock BEFORE importing PathwaySearch
    vi.doMock(
      "../data/pathwayMetadata",
      () => ({ pathwayMetadata: fixtures }),
      {
        virtual: true,
      },
    );
    // FilterProvider must be imported from the same fresh module graph so
    // it shares the same React context instance as the re-imported PathwaySearch.
    const [
      { default: Component },
      { FilterProvider: FP },
      { ComparisonProvider: CP },
    ] = await Promise.all([
      import("./PathwaySearch"),
      import("../context/FilterContext"),
      import("../context/ComparisonContext"),
    ]);
    PathwaySearchUnderTest = Component;
    render(
      <MemoryRouter>
        <FP>
          <CP>
            <PathwaySearchUnderTest />
          </CP>
        </FP>
      </MemoryRouter>,
    );
  }

  async function openDropdown(labelRegex: RegExp): Promise<HTMLButtonElement> {
    // Labels are now inside the trigger button’s accessible name (e.g., "Sector..." / "Sector: 2").
    const triggers = await screen.findAllByRole(
      "button",
      { name: labelRegex },
      { timeout: 2000 },
    );
    const trigger =
      triggers.find((b) => b.getAttribute("aria-haspopup") === "listbox") ??
      triggers[0];
    if (!trigger) {
      const all = (await screen.findAllByRole("button"))
        .map((n) => `"${n.textContent}"`)
        .join(", ");
      throw new Error(
        `Dropdown trigger not found for ${labelRegex}. Button candidates: ${all}`,
      );
    }
    await u.click(trigger);
    return trigger as HTMLButtonElement;
  }

  async function selectOption(optionText: string): Promise<void> {
    const opt = await screen.findByText(optionText, {}, { timeout: 2000 });
    await u.click(opt);
  }

  function expectVisible(names: string[]) {
    for (const n of names) expect(screen.getByText(n)).toBeInTheDocument();
  }
  function expectHidden(names: string[]) {
    for (const n of names)
      expect(screen.queryByText(n)).not.toBeInTheDocument();
  }

  // Vitest awaits async hooks; this is safe in tests.
  beforeEach(async () => {
    u = userEvent.setup();
    await mountWithFixtures();
  });

  it("Sector: shows 'None' when any pathway has no sectors, selecting it filters correctly", async () => {
    await openDropdown(/sector/i);
    expect(await screen.findByText("None")).toBeInTheDocument();
    await selectOption("None");

    // Only pathways with no sectors: A (undefined), C (empty array)
    expectVisible([
      "no sectors, no geo, no temp",
      "empty sectors[], empty geo[], 1.5°C",
    ]);
    expectHidden(["Power, Europe, 2°C", "Steel, Asia, no temp"]);
  });

  it("Geography: shows 'None' when any pathway has missing/empty geography, selecting it filters correctly", async () => {
    await openDropdown(/geography/i);
    expect(await screen.findByText("None")).toBeInTheDocument();
    await selectOption("None");

    // Only pathways with no geography: A (undefined), C (empty array)
    expectVisible([
      "no sectors, no geo, no temp",
      "empty sectors[], empty geo[], 1.5°C",
    ]);
    expectHidden(["Power, Europe, 2°C", "Steel, Asia, no temp"]);
  });

  // Concrete selection (requested): pick a real value and ensure only matching pathways remain
  it("Sector: selecting a concrete option (Power) filters correctly", async () => {
    await openDropdown(/sector/i);
    // Select a real sector option
    await selectOption("Power");
    // Only Pathway B has sector "Power"
    expectVisible(["Power, Europe, 2°C"]);
    expectHidden([
      "no sectors, no geo, no temp",
      "empty sectors[], empty geo[], 1.5°C",
      "Steel, Asia, no temp",
    ]);
  });

  it("Geography: ANY vs ALL toggle affects results (Germany + Japan)", async () => {
    await openDropdown(/geography/i);
    // Select two country options; matching is by ISO overlap.
    await selectOption("Germany");
    await selectOption("Japan");

    // ANY (default): shows anything covering DE OR JP → B, D, E
    expectVisible([
      "Power, Europe, 2°C",
      "Steel, Asia, no temp",
      "Power, Europe+Asia, 2°C",
    ]);

    // Switch to ALL inside the open menu
    await u.click(screen.getByTestId("mode-toggle"));
    // Only E covers both DE and JP
    expectVisible(["Power, Europe+Asia, 2°C"]);
    expectHidden([
      "Power, Europe, 2°C",
      "Steel, Asia, no temp",
      "no sectors, no geo, no temp",
      "empty sectors[], empty geo[], 1.5°C",
    ]);
  });
});
