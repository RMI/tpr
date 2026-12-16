import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";

// Integration coverage for the tabbed layout: that the detail page routes each
// v2 section into the right tab. Lives in its own file (like the sibling detail
// tests) so it stays independently mergeable, and carries a complete v2 fixture
// — coreDrivers, dependencies and dataAvailability — that the older fixtures lack.
const fixtures = [
  {
    id: "detail-tabs",
    name: { full: "Tabbed Pathway", short: "TP" },
    description: "Pathway blurb",
    pathwayDescription: "The full pathway description prose.",
    pathwayType: "Normative",
    modelYearNetzero: 2050,
    modelTempIncrease: 1.5,
    publication: {
      publisher: { full: "Publisher X", short: "PubX" },
      title: { full: "Publication X", short: "PubTitleX" },
      year: 2024,
      links: [{ url: "https://example.org/report.pdf", description: "Report" }],
    },
    sectors: [{ name: "Power", technologies: [] }],
    metric: ["Capacity"],
    geography: { global: true, regions: {}, country: {} },
    // Scoped v2 entries, not v1 bare values: the resolver reads only entry
    // arrays, so a v1-shaped fixture renders every feature as "No information"
    // and can never prove a value reached a pill.
    keyFeatures: {
      emissionsTrajectory: [
        {
          sector: "across sectors",
          geography: "Global",
          value: "Significant decrease",
        },
      ],
      policyAmbition: [
        {
          sector: "across sectors",
          geography: "Global",
          value: "High ambition policies",
        },
      ],
      policyTypes: [
        {
          sector: "across sectors",
          geography: "Global",
          value: ["Carbon price"],
        },
      ],
    },
    coreDrivers: {
      policies: "Carbon pricing sustained across the region.",
      emissionsTargets: null,
      technologyCosts: null,
      investmentChange: null,
      macroeconomicDrivers: null,
      behavioralShifts: null,
      otherDrivers: null,
    },
    dependencies: [
      {
        dependency_name: "Policy strategy",
        dependency_description: "Assumes sustained carbon pricing.",
        sector: "Power",
        evidence_type: "Quantitative",
      },
    ],
    dataAvailability: {
      overall: "Hosted as a single timeseries file.",
      byMetric: [
        {
          metricName: "Capacity",
          sector: "Power",
          sectorSegment: ["Power generation"],
          geography: ["Global"],
          timeResolution: "5-year steps",
          dataFormat: "Tabular",
          granularity: ["Unspecified"],
          scopeLimitations: "Unspecified",
        },
      ],
    },
  },
] as const;

// Mounting is slow: a fresh dynamic import, a 300 ms load timer, and a second
// async effect for the (stubbed) timeseries index. Match the sibling tests'
// generous budgets so a real failure surfaces as itself, not a timeout.
const WAIT = { timeout: 10_000 };
const TEST_TIMEOUT = 20_000;

async function mountDetailPage(
  initialEntry = "/pathway/detail-tabs",
): Promise<void> {
  vi.resetModules();
  vi.doMock("../data/pathwayMetadata", () => ({ pathwayMetadata: fixtures }), {
    virtual: true,
  });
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

  render(
    <FilterProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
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

const clickTab = (name: string): void =>
  fireEvent.click(screen.getByRole("tab", { name }));

// Role queries skip hidden elements, so this is the open tab's panel.
const activePanel = (): HTMLElement => screen.getByRole("tabpanel");

describe("PathwayDetailPage — tabbed layout wiring", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it(
    "shows the At a glance tab by default and keeps other tabs' content in the page, hidden",
    async () => {
      await mountDetailPage();
      // The Pathway Description prose is on the default tab.
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );
      // At a glance carries only the first three driver/feature groups.
      expect(
        screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent),
      ).toEqual(["Policies", "Emissions", "Technology"]);
      expect(
        within(activePanel()).getByText(
          "Carbon pricing sustained across the region.",
        ),
      ).toBeVisible();

      // Other tabs' content is in the page from the first load, so search
      // engines and AI tools that render the page see it, but it is hidden.
      expect(
        screen.getByText("Assumes sustained carbon pricing."),
      ).not.toBeVisible();
      expect(
        screen.getByRole("columnheader", {
          name: "Time resolution",
          hidden: true,
        }),
      ).not.toBeVisible();
      expect(
        screen.getByRole("region", { name: "Geographies", hidden: true }),
      ).not.toBeVisible();
    },
    TEST_TIMEOUT,
  );

  it(
    "routes the full driver/feature grid and dependencies into the Assumptions & Dependencies tab",
    async () => {
      await mountDetailPage();
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );

      clickTab("Assumptions & Dependencies");

      await screen.findByRole(
        "heading",
        { name: "Assumptions & Trends" },
        WAIT,
      );
      // All six groups here, against At a glance's three.
      expect(
        screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent),
      ).toEqual([
        "Policies",
        "Emissions",
        "Technology",
        "Investment",
        "Energy System",
        "Other",
      ]);
      expect(
        within(activePanel()).getByText(
          "Carbon pricing sustained across the region.",
        ),
      ).toBeVisible();
      // Six of the fixture's seven drivers are null.
      expect(
        within(activePanel()).getAllByText(
          "Not a core driver for this pathway.",
        ),
      ).toHaveLength(6);

      // The scoped keyFeature value reaches the pill as *selected*, so the
      // driver prose and its enumerated counterpart really do render together.
      expect(
        within(activePanel()).getByText("Carbon price").closest("span"),
      ).toHaveClass("bg-rmiblue-100");

      // The prose block belongs to At a glance, not here.
      expect(
        screen.getByText("The full pathway description prose."),
      ).not.toBeVisible();

      // Dependencies table row.
      expect(
        screen.getByRole("rowheader", { name: "Policy strategy" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Assumes sustained carbon pricing."),
      ).toBeInTheDocument();
    },
    TEST_TIMEOUT,
  );

  it(
    "routes dataAvailability into the Scope & Granularity tab",
    async () => {
      await mountDetailPage();
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );

      clickTab("Scope & Granularity");

      await screen.findByText(
        "Hosted as a single timeseries file.",
        undefined,
        WAIT,
      );
      expect(
        screen.getByRole("columnheader", { name: "Time resolution" }),
      ).toBeInTheDocument();
      // "Capacity" is now both a Benchmark Metrics badge and a table row
      // header on this tab, so stay specific about which one is meant.
      expect(
        screen.getByRole("rowheader", { name: "Capacity" }),
      ).toBeInTheDocument();

      // The coverage panels moved here, beneath the table.
      const table = screen.getByRole("heading", { name: "Data Availability" });
      const coverage = screen.getByRole("heading", { name: "Coverage" });
      expect(
        table.compareDocumentPosition(coverage) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      for (const name of ["Geographies", "Sectors", "Benchmark Metrics"]) {
        expect(screen.getByRole("region", { name })).toBeInTheDocument();
      }
    },
    TEST_TIMEOUT,
  );

  it(
    "puts Supplemental Information below the benchmark plots on the Timeseries tab",
    async () => {
      await mountDetailPage();
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );

      clickTab("Timeseries");

      const plots = await screen.findByRole(
        "heading",
        { name: "Benchmark Plots" },
        WAIT,
      );
      // datasetsForPathway is stubbed empty, so there is nothing to plot.
      expect(
        within(activePanel()).getByText(
          "No benchmark data can be displayed for this pathway.",
        ),
      ).toBeVisible();

      // Supplemental Information sits below the tab panels, so under the plots.
      const supplemental = screen.getByRole("heading", {
        name: "Supplemental Information",
      });
      expect(
        plots.compareDocumentPosition(supplemental) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    },
    TEST_TIMEOUT,
  );

  it(
    "introduces every section under its heading, except Pathway Description (#1029)",
    async () => {
      await mountDetailPage();
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );

      const intro = (name: string): Element | null =>
        screen.getByRole("heading", { name }).nextElementSibling;

      // The description prose explains itself.
      expect(intro("Pathway Description")?.tagName).not.toBe("P");
      expect(intro("Timeseries Preview")).toHaveTextContent(
        /Navigate to the “Timeseries” tab/,
      );
      expect(intro("Assumptions & Trends Preview")).toHaveTextContent(
        /Navigate to the “Assumptions & Dependencies” tab/,
      );

      clickTab("Assumptions & Dependencies");
      await screen.findByRole(
        "heading",
        { name: "Assumptions & Trends" },
        WAIT,
      );
      expect(intro("Assumptions & Trends")).toHaveTextContent(
        /^The key assumptions the pathway makes/,
      );
      expect(intro("Dependencies")).toHaveTextContent(
        /^Dependencies are factors in the broader environment/,
      );

      clickTab("Timeseries");
      await screen.findByRole("heading", { name: "Benchmark Plots" }, WAIT);
      expect(intro("Benchmark Plots")).toHaveTextContent(
        /^Sector-specific overview of how key metrics develop/,
      );
      expect(intro("Supplemental Information")).toHaveTextContent(
        /^Citations, license information/,
      );

      clickTab("Scope & Granularity");
      await screen.findByRole("heading", { name: "Data Availability" }, WAIT);
      expect(intro("Data Availability")).toHaveTextContent(
        /^Overview of availability, coverage, granularity/,
      );
      expect(intro("Coverage")).toHaveTextContent(
        /^Pathway level coverage of geographies, sectors, and metrics\.$/,
      );
    },
    TEST_TIMEOUT,
  );

  // The SEO release gate (#1197): every pathway page links to its source on
  // first load, whichever tab it opens on.
  it(
    "shows the source citation and link once, under every tab (#1201)",
    async () => {
      await mountDetailPage();
      await screen.findByText(
        "The full pathway description prose.",
        undefined,
        WAIT,
      );

      for (const name of [
        "At a glance",
        "Assumptions & Dependencies",
        "Timeseries",
        "Scope & Granularity",
      ]) {
        clickTab(name);
        const heading = screen.getByRole("heading", {
          name: "Supplemental Information",
        });
        expect(heading).toBeVisible();
        // Below the open tab's content, not inside it.
        expect(activePanel()).not.toContainElement(heading);
        expect(
          activePanel().compareDocumentPosition(heading) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(screen.getByRole("link", { name: /Report/ })).toHaveAttribute(
          "href",
          "https://example.org/report.pdf",
        );
      }

      // In the page once, not once per tab.
      expect(
        screen.getAllByRole("heading", {
          name: "Supplemental Information",
          hidden: true,
        }),
      ).toHaveLength(1);
    },
    TEST_TIMEOUT,
  );

  it(
    "deep-links straight to a tab from the ?tab= query param",
    async () => {
      await mountDetailPage("/pathway/detail-tabs?tab=scope");

      // The Data Availability table renders without any tab click.
      await screen.findByRole("rowheader", { name: "Capacity" }, WAIT);
      expect(
        screen.getByRole("tab", { name: "Scope & Granularity" }),
      ).toHaveAttribute("aria-selected", "true");
    },
    TEST_TIMEOUT,
  );
});
