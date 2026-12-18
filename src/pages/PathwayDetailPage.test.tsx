import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";

// Structured-geography fixture (#799): one region the publication mapped to three
// countries, plus a global flag and a standalone country so the non-region badges
// are covered too.
const fixtures = [
  {
    id: "detail-a",
    name: { full: "Detail Pathway A", short: "A" },
    description: "Pathway A description",
    expertOverview: "Overview A",
    pathwayType: "Normative",
    modelYearNetzero: 2050,
    modelTempIncrease: 1.5,
    publication: {
      publisher: { full: "Publisher A", short: "PubA" },
      title: { full: "Publication A", short: "PubTitleA" },
      year: 2024,
    },
    sectors: [{ name: "Power" }],
    metric: ["Capacity"],
    geography: {
      global: true,
      regions: {
        "South East Asia": ["VN", "ID", "TH"],
      },
      country: { US: ["US"] },
    },
    keyFeatures: { emissionsTrajectory: "Significant decrease" },
    // Required by the v2 schema. Every tab's content mounts on load, so the
    // Assumptions & Dependencies table renders whichever tab is open.
    dependencies: [],
  },
  // Offered only as replacements for retired pathways (#1202); never mounted.
  {
    id: "detail-b",
    name: { full: "Detail Pathway B", short: "B" },
    sectors: [{ name: "Power" }],
  },
  {
    id: "detail-steel",
    name: { full: "Detail Pathway Steel", short: "S" },
    sectors: [{ name: "Steel" }],
  },
] as const;

const retiredFixtures = new Map([
  [
    "old-split",
    {
      heading: "This scenario is now published per model",
      explanation: "Choose a model:",
      // One replacement the build shows, one it doesn't.
      replacements: ["detail-a", "not-in-this-build"],
    },
  ],
  [
    "old-pair",
    {
      heading: "This scenario is now published per model",
      explanation: "Choose a model:",
      replacements: ["detail-a", "detail-b"],
    },
  ],
  [
    "old-no-common-sector",
    {
      heading: "This pathway has been retired",
      explanation: "These share no sector.",
      replacements: ["detail-a", "detail-steel"],
    },
  ],
  [
    "old-orphan",
    {
      heading: "This pathway has been retired",
      explanation: "Nothing replaces it here.",
      replacements: ["not-in-this-build"],
    },
  ],
]);

async function mountDetailPage(id: string): Promise<void> {
  // Reset the module graph so the mocks below apply to the next import.
  vi.resetModules();

  // The page reads pathwayMetadata at module load, so mock BEFORE importing it.
  vi.doMock("../data/pathwayMetadata", () => ({ pathwayMetadata: fixtures }), {
    virtual: true,
  });
  // Fixture retired pathways (#1202), so the tests don't depend on real ids.
  vi.doMock("../data/retiredPathways", () => ({
    RETIRED_PATHWAYS: retiredFixtures,
  }));
  // Keep the timeseries fetch out of the test: no network, no async plot loading.
  // With no datasets, every badge takes its "-pub" (outlined) variant, which does
  // not affect the tooltip wiring under test.
  vi.doMock("../utils/timeseriesIndex", () => ({
    fetchTimeseriesIndex: () => Promise.resolve({}),
    getTimeseriesIndex: () => ({}),
    datasetsForPathway: () => [],
    summarizeSummary: () => undefined,
  }));

  const { default: PathwayDetailPage } = await import("./PathwayDetailPage");
  // Imported from the same post-reset module graph as the page. A static import
  // would resolve to a different FilterContext instance than the one the page's
  // useFilters reads, and the provider would not be found.
  const { FilterProvider } = await import("../context/FilterContext");

  // The coverage panels these tests query live on the Scope & Granularity tab,
  // so deep-link straight to it rather than clicking through. FilterProvider
  // mirrors production (App.tsx wraps the router); the page reads the inherited
  // search selection, and useFilters throws outside a provider.
  render(
    <FilterProvider>
      <MemoryRouter initialEntries={[`/pathway/${id}?tab=scope`]}>
        <Routes>
          <Route
            path="/pathway/:id"
            element={<PathwayDetailPage />}
          />
        </Routes>
      </MemoryRouter>
    </FilterProvider>,
  );
}

// Mounting this page is slow and contention-sensitive: vi.resetModules() forces a
// fresh dynamic import, the page then waits out a 300 ms load timer, and a second
// async effect re-renders once the (stubbed) timeseries index resolves. Under
// full-suite parallelism that can overrun a short budget, so these waits are
// generous and the tests carry a matching per-test timeout — a query budget at or
// above vitest's default 5 s testTimeout would otherwise surface a real failure as
// an unhelpful "test timed out" instead of the query's own error.
const WAIT = { timeout: 10_000 };
const TEST_TIMEOUT = 20_000;

/**
 * The Geographies coverage panel.
 *
 * Every query below is scoped to it: the sticky context ribbon shows the same
 * geography labels on every tab, so an unscoped getByText would match twice.
 * Awaiting this landmark also stands in for awaiting the page's async mount.
 */
const geographiesPanel = (): Promise<HTMLElement> =>
  screen.findByRole("region", { name: "Geographies" }, WAIT);

/** The TextWithTooltip trigger wrapping a badge (it carries tabIndex=0). */
const triggerFor = (panel: HTMLElement, label: string): HTMLElement => {
  const badge = within(panel).getByText(label);
  const trigger = badge.closest("[tabindex]");
  if (!(trigger instanceof HTMLElement)) {
    throw new Error(`No tooltip trigger found for badge "${label}"`);
  }
  return trigger;
};

/**
 * Focus a badge's tooltip trigger and resolve with the tooltip it opens.
 *
 * The focus is re-fired on every poll rather than dispatched once. A badge's text
 * lands in the DOM as soon as React commits, but the trigger only becomes
 * interactive once React flushes TextWithTooltip's passive effect and attaches its
 * focus listener. Those are separate ticks, so a single up-front dispatch can be
 * delivered to an element that is not yet listening — the event is dropped, no
 * state changes, and the wait then times out with "Unable to find role=tooltip"
 * no matter how long its budget is. Re-firing makes the wait self-healing.
 */
const openTooltipFor = async (
  panel: HTMLElement,
  label: string,
): Promise<HTMLElement> => {
  let tooltip: HTMLElement | null = null;
  await waitFor(() => {
    fireEvent.focus(triggerFor(panel, label));
    // The tooltip body is portaled to document.body, so it stays a global query.
    tooltip = screen.getByRole("tooltip");
  }, WAIT);
  return tooltip as unknown as HTMLElement;
};

describe("PathwayDetailPage — region geography tooltips", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it(
    "makes region badges hoverable and lists the mapped countries by name",
    async () => {
      await mountDetailPage("detail-a");

      const panel = await geographiesPanel();
      expect(within(panel).getByText("South East Asia")).toBeInTheDocument();

      // Focus is the keyboard-equivalent of hover in TextWithTooltip, and the
      // only one jsdom drives reliably.
      const tooltip = await openTooltipFor(panel, "South East Asia");
      expect(tooltip).toHaveTextContent("3 countries");
      expect(tooltip).toHaveTextContent("Indonesia");
      expect(tooltip).toHaveTextContent("Thailand");
      expect(tooltip).toHaveTextContent("Vietnam");
    },
    TEST_TIMEOUT,
  );

  it(
    "leaves Global and country badges without a tooltip trigger",
    async () => {
      await mountDetailPage("detail-a");

      const panel = await geographiesPanel();

      // "Global" and the country name render as plain badges: no tabbable
      // wrapper, so there is nothing to hover.
      expect(
        within(panel).getByText("Global").closest("[tabindex]"),
      ).toBeNull();
      expect(
        within(panel)
          .getByText("United States of America")
          .closest("[tabindex]"),
      ).toBeNull();
    },
    TEST_TIMEOUT,
  );
});

// The host answers every path with status 200, so an unknown pathway id must
// tell search engines not to index the page (#1203).
describe("PathwayDetailPage — unknown pathway", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  const robotsMeta = (): Element | null =>
    document.head.querySelector('meta[name="robots"]');

  it(
    "shows Pathway Not Found and asks search engines not to index it",
    async () => {
      await mountDetailPage("no-such-pathway");

      await screen.findByRole("heading", { name: "Pathway Not Found" }, WAIT);
      expect(robotsMeta()).toHaveAttribute("content", "noindex");
    },
    TEST_TIMEOUT,
  );

  it(
    "explains a retired pathway and links only to replacements this build shows (#1202)",
    async () => {
      await mountDetailPage("old-split");

      await screen.findByRole(
        "heading",
        { name: "This scenario is now published per model" },
        WAIT,
      );
      expect(screen.getByText("Choose a model:")).toBeInTheDocument();
      const list = screen.getByRole("list");
      const links = within(list).getAllByRole("link");
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveTextContent("Detail Pathway A");
      expect(links[0]).toHaveAttribute("href", "/pathway/detail-a");
      expect(
        screen.queryByRole("link", { name: "Compare them side by side" }),
      ).toBeNull();
      expect(
        screen.queryByRole("heading", { name: "Pathway Not Found" }),
      ).toBeNull();
      expect(robotsMeta()).toHaveAttribute("content", "noindex");
    },
    TEST_TIMEOUT,
  );

  it(
    "links to a side-by-side comparison of the replacements",
    async () => {
      await mountDetailPage("old-pair");

      const link = await screen.findByRole(
        "link",
        { name: "Compare them side by side" },
        WAIT,
      );
      expect(link).toHaveAttribute("href", "/compare?ids=detail-a,detail-b");
    },
    TEST_TIMEOUT,
  );

  it(
    "offers no comparison when the replacements share no sector",
    async () => {
      await mountDetailPage("old-no-common-sector");

      await screen.findByText("These share no sector.", {}, WAIT);
      expect(
        screen.queryByRole("link", { name: "Compare them side by side" }),
      ).toBeNull();
    },
    TEST_TIMEOUT,
  );

  it(
    "falls back to Pathway Not Found when no replacement is in this build",
    async () => {
      await mountDetailPage("old-orphan");

      await screen.findByRole("heading", { name: "Pathway Not Found" }, WAIT);
      expect(screen.queryByText("Nothing replaces it here.")).toBeNull();
      expect(robotsMeta()).toHaveAttribute("content", "noindex");
    },
    TEST_TIMEOUT,
  );

  it(
    "leaves a real pathway indexable",
    async () => {
      await mountDetailPage("detail-a");

      await geographiesPanel();
      expect(robotsMeta()).toBeNull();
    },
    TEST_TIMEOUT,
  );
});
