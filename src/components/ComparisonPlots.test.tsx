import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ComparisonPlots from "./ComparisonPlots";
import type { ComparisonPlotsEntry } from "./ComparisonPlots";
import MultiLineChart from "./MultiLineChart";
import NormalizedStackedAreaChart from "./NormalizedStackedAreaChart";

vi.mock("./MultiLineChart", () => ({
  default: vi.fn(() => <div data-testid="multi-line-chart" />),
}));
vi.mock("./NormalizedStackedAreaChart", () => ({
  default: vi.fn(() => <div data-testid="stacked-area-chart" />),
}));
const mockedMultiLineChart = vi.mocked(MultiLineChart);
const mockedStackedAreaChart = vi.mocked(NormalizedStackedAreaChart);

function makeEntry(
  pathwayId: string,
  geos: string[],
  metrics: string[] = ["technologyMix"],
  sectorSegment: string[] = ["Power generation"],
): ComparisonPlotsEntry {
  return {
    pathwayId,
    timeseriesdata: {
      data: geos.flatMap((geo) =>
        metrics.flatMap((metric) => [
          {
            sector: "power",
            sectorSegment,
            metric,
            geography: geo,
            year: "2020",
            value: 100,
            unit: "GW",
            technology: "Solar",
          },
          {
            sector: "power",
            sectorSegment,
            metric,
            geography: geo,
            year: "2030",
            value: 200,
            unit: "GW",
            technology: "Solar",
          },
        ]),
      ),
    },
  };
}

// Builds an entry with explicit values for a single metric, so tests can control
// the min/max that feed into the shared y-axis bounds computation.
function makeMetricEntry(
  pathwayId: string,
  metric: string,
  values: number[],
  geography = "Global",
): ComparisonPlotsEntry {
  return {
    pathwayId,
    timeseriesdata: {
      data: values.map((value, i) => ({
        sector: "power",
        sectorSegment: ["Power generation"],
        metric,
        geography,
        year: String(2020 + i * 10),
        value,
        unit: "MtCO2e",
        technology: metric,
      })),
    },
  };
}

describe("ComparisonPlots", () => {
  beforeEach(() => {
    mockedMultiLineChart.mockClear();
    mockedStackedAreaChart.mockClear();
  });

  it("lists the plot types in the set order, opening on Technology Mix (#1028)", () => {
    const all = [
      "technologyMix",
      "absoluteEmissions",
      "emissionsIntensity",
      "capacity",
      "generation",
    ];
    render(
      <ComparisonPlots
        entries={[
          makeEntry("p1", ["Global"], all),
          makeEntry("p2", ["Global"], all),
        ]}
      />,
    );

    const select = screen.getByRole("combobox");
    expect(
      [...(select as HTMLSelectElement).options].map((o) => o.textContent),
    ).toEqual([
      "Absolute Emissions",
      "Emissions Intensity",
      "Capacity",
      "Generation",
      "Technology Mix",
    ]);
    expect(select).toHaveValue("technologyMix");
  });

  describe("freeze plots", () => {
    const entries = () => [
      makeEntry("p1", ["Global"]),
      makeEntry("p2", ["Global"]),
    ];

    /** The plots' root: the grid that holds the selector and every panel. */
    const root = (container: HTMLElement) =>
      container.firstElementChild as HTMLElement;

    it("offers an unchecked checkbox, and reports a click", () => {
      const onFrozenChange = vi.fn();
      render(
        <ComparisonPlots
          entries={entries()}
          onFrozenChange={onFrozenChange}
        />,
      );

      const box = screen.getByRole("checkbox", { name: "Freeze plots" });
      expect(box).not.toBeChecked();

      fireEvent.click(box);
      expect(onFrozenChange).toHaveBeenCalledWith(true);
    });

    it("stays in the page flow until frozen", () => {
      const { container } = render(
        <ComparisonPlots
          entries={entries()}
          onFrozenChange={() => {}}
        />,
      );

      expect(root(container)).not.toHaveClass("sticky");
      expect(root(container).style.top).toBe("");
    });

    it("pins below the scope header when frozen", () => {
      const { container } = render(
        <ComparisonPlots
          entries={entries()}
          frozen
          onFrozenChange={() => {}}
          stickyTop={142}
        />,
      );

      expect(
        screen.getByRole("checkbox", { name: "Freeze plots" }),
      ).toBeChecked();
      expect(root(container)).toHaveClass("sticky");
      expect(root(container).style.top).toBe(
        "calc(var(--env-banner-height) + 142px)",
      );
    });

    it("pins nothing, and offers no checkbox, when there is no data", () => {
      const { container } = render(
        <ComparisonPlots
          entries={[
            { pathwayId: "p1", timeseriesdata: null },
            { pathwayId: "p2", timeseriesdata: null },
          ]}
          frozen
          onFrozenChange={() => {}}
        />,
      );

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(root(container)).not.toHaveClass("sticky");
    });

    it("pins nothing for a sector the plots do not cover", () => {
      const { container } = render(
        <ComparisonPlots
          entries={entries()}
          requestedSector="Steel"
          frozen
          onFrozenChange={() => {}}
        />,
      );

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(root(container)).not.toHaveClass("sticky");
    });
  });

  it("shows a 'no timeseries data' message when all entries have null data", () => {
    const entries: ComparisonPlotsEntry[] = [
      { pathwayId: "p1", timeseriesdata: null },
      { pathwayId: "p2", timeseriesdata: null },
    ];
    render(<ComparisonPlots entries={entries} />);
    expect(
      screen.getByText(/No timeseries data available/i),
    ).toBeInTheDocument();
  });

  it("offers no geography control of its own", () => {
    // The scope header above owns that axis; two geography controls on one page
    // would contradict each other, and this one listed the raw union of every
    // column's timeseries tokens.
    const entries = [makeEntry("p1", ["Global"]), makeEntry("p2", ["EU"])];
    render(<ComparisonPlots entries={entries} />);

    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.queryByText("Geography")).not.toBeInTheDocument();
  });

  it("resolves each column's own request", async () => {
    // Both columns ask for EU; p1 publishes it, p2 does not, so p2 falls back
    // and says so rather than rendering empty.
    const entries = [
      makeEntry("p1", ["Global", "EU"]),
      makeEntry("p2", ["Global"]),
    ];
    render(
      <ComparisonPlots
        entries={entries}
        requestedGeographies={{ p1: "EU", p2: "EU" }}
      />,
    );

    // Both columns name what they actually show, in their scope tabs.
    const tabs = await screen.findAllByRole("list", { name: "Scope shown" });
    expect(
      tabs.map((tab) =>
        within(tab)
          .getAllByRole("listitem")
          .map((half) => half.textContent),
      ),
    ).toEqual([
      ["Power", "EU"],
      ["Power", "Global"],
    ]);
    // p2 fell back: its geography half is yellow and says so in its tooltip,
    // not in a note under the chart.
    expect(screen.queryByText(/showing Global instead/i)).toBeNull();
    const global = within(tabs[1]).getByText("Global");
    expect(global).toHaveClass("bg-solar-100");
    const trigger = global.closest("[tabindex]") as HTMLElement;
    await waitFor(() => {
      fireEvent.focus(trigger);
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "No timeseries data for EU; showing Global instead.",
      );
    });
  });

  it("draws each chart no wider than its scope container's content box", () => {
    // A 400px column: the container's borders and p-2 padding take 18px, and
    // the measurement may be rounded up by half a 20px step.
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        this.cb(
          [{ target, contentRect: { width: 400 } } as ResizeObserverEntry],
          this,
        );
      }
      unobserve() {}
      disconnect() {}
    };
    try {
      const entries = [
        makeMetricEntry("p1", "absoluteEmissions", [50, 150]),
        makeMetricEntry("p2", "absoluteEmissions", [80, 200]),
      ];
      render(<ComparisonPlots entries={entries} />);
      fireEvent.change(screen.getAllByRole("combobox")[0], {
        target: { value: "absoluteEmissions" },
      });

      const widths = mockedMultiLineChart.mock.calls.map(([p]) => p.width);
      expect(widths.at(-1)).toBe(400 - 18 - 10);
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it("lets each column show a different geography", async () => {
    // The point of per-column selection: no shared token exists between many
    // real publishers, so the columns have to be able to differ.
    const entries = [
      makeEntry("p1", ["Global", "EU"]),
      makeEntry("p2", ["Global"]),
    ];
    render(
      <ComparisonPlots
        entries={entries}
        requestedGeographies={{ p1: "EU", p2: "Global" }}
      />,
    );

    // Both columns resolved exactly what they asked for, so neither falls back.
    expect(await screen.findByText("EU")).toBeInTheDocument();
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.queryByText(/showing .* instead/i)).toBeNull();
  });

  it("shows the per-panel no-data message when a column has nothing to resolve", () => {
    const entries = [
      makeEntry("p1", ["Global"]),
      { pathwayId: "p2", timeseriesdata: null },
    ];
    render(
      <ComparisonPlots
        entries={entries}
        requestedGeographies={{ p1: "Global", p2: "Global" }}
      />,
    );

    expect(
      screen.getByText(
        /currently no data available for the selected combination/i,
      ),
    ).toBeInTheDocument();
  });

  it("scales the shared y-axis to the rows each column actually shows", async () => {
    // p1 resolves EU; p2 falls back to Global. Filtering every column on the
    // requested token would compute the axis from rows no chart shows and drop
    // p2's range entirely.
    const entries = [
      makeMetricEntry("p1", "absoluteEmissions", [100, 200], "EU"),
      makeMetricEntry("p2", "absoluteEmissions", [10, 500], "Global"),
    ];
    render(
      <ComparisonPlots
        entries={entries}
        requestedGeographies={{ p1: "EU", p2: "Global" }}
      />,
    );
    await userEvent
      .setup()
      .selectOptions(screen.getAllByRole("combobox")[0], "Absolute Emissions");

    expect(mockedMultiLineChart.mock.calls.length).toBeGreaterThan(0);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.yMin).toBe(10);
      expect(props.yMax).toBe(500);
    });
  });

  it("plots no year after 2050, and scales the y-axis to what it plots", async () => {
    // Years 2020..2060: the 2060 peak must neither be drawn nor stretch the
    // shared axis. The download keeps it; the plots do not.
    const entries = [
      makeMetricEntry("p1", "absoluteEmissions", [100, 200, 300, 400, 900]),
      makeMetricEntry("p2", "absoluteEmissions", [50, 150]),
    ];
    render(<ComparisonPlots entries={entries} />);
    await userEvent
      .setup()
      .selectOptions(screen.getAllByRole("combobox")[0], "Absolute Emissions");

    expect(mockedMultiLineChart.mock.calls.length).toBeGreaterThan(0);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.yMax).toBe(400);
      const years = props.data.data.map((d) => Number(d.year));
      expect(Math.max(...years)).toBeLessThanOrEqual(2050);
    });
  });

  it("leaves a column the cap reduced to one year out of the shared y-axis", async () => {
    // p2 runs 2050..2060, so only 2050 survives the cap: its panel is hidden,
    // and its 10,000 must not flatten p1's 100..200 series.
    const p2 = makeMetricEntry("p2", "absoluteEmissions", [10000, 20000]);
    p2.timeseriesdata?.data.forEach((d, i) => {
      d.year = String(2050 + i * 10);
    });
    const entries = [
      makeMetricEntry("p1", "absoluteEmissions", [100, 200]),
      p2,
    ];
    render(<ComparisonPlots entries={entries} />);
    await userEvent
      .setup()
      .selectOptions(screen.getAllByRole("combobox")[0], "Absolute Emissions");

    expect(mockedMultiLineChart.mock.calls.length).toBeGreaterThan(0);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.yMin).toBe(100);
      expect(props.yMax).toBe(200);
    });
  });

  describe("sector segment badge", () => {
    it("captions each column with the part of the sector the metric covers", async () => {
      // Matches the detail page's small multiples, which caption each panel
      // with its geography and its sector segment.
      const entries = [
        makeEntry("p1", ["Global"]),
        makeEntry("p2", ["Global"]),
      ];
      render(
        <ComparisonPlots
          entries={entries}
          requestedGeographies={{ p1: "Global", p2: "Global" }}
        />,
      );

      // One per column, next to that column's geography.
      expect(await screen.findAllByText("Power generation")).toHaveLength(2);
    });

    it("reads each column's segments from its own rows", async () => {
      // Recorded per row (#915), so two pathways' series of the same metric
      // can cover different parts of the sector.
      const entries = [
        makeEntry("p1", ["Global"]),
        makeEntry(
          "p2",
          ["Global"],
          ["technologyMix"],
          ["Power generation", "Energy storage"],
        ),
      ];
      render(
        <ComparisonPlots
          entries={entries}
          requestedGeographies={{ p1: "Global", p2: "Global" }}
        />,
      );

      expect(await screen.findAllByText("Power generation")).toHaveLength(2);
      expect(screen.getAllByText("Energy storage")).toHaveLength(1);
    });

    it("carries the segment's definition as a tooltip", async () => {
      const entries = [
        makeEntry("p1", ["Global"]),
        makeEntry("p2", ["Global"]),
      ];
      render(
        <ComparisonPlots
          entries={entries}
          requestedGeographies={{ p1: "Global", p2: "Global" }}
        />,
      );

      // Badge renders its tooltip through TextWithTooltip, whose trigger is the
      // outer tabIndex span — the text node itself carries no listeners.
      const trigger = (
        await screen.findAllByText("Power generation")
      )[0].closest("[tabindex]") as HTMLElement;
      fireEvent.focus(trigger);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        /generation/i,
      );
    });

    it("omits the badge for a column with nothing to plot", () => {
      // No chart, no caption — the same rule the geography badge follows.
      const entries = [
        makeEntry("p1", ["Global"]),
        { pathwayId: "p2", timeseriesdata: null },
      ];
      render(
        <ComparisonPlots
          entries={entries}
          requestedGeographies={{ p1: "Global" }}
        />,
      );

      expect(screen.getAllByText("Power generation")).toHaveLength(1);
    });
  });

  it("omits the segment badge for a column whose series has one year", () => {
    // PlotPanel draws nothing for a single year, so a badge would describe
    // an empty chart.
    const oneYear = makeEntry("p2", ["Global"]);
    oneYear.timeseriesdata!.data = oneYear.timeseriesdata!.data.slice(0, 1);
    render(
      <ComparisonPlots
        entries={[makeEntry("p1", ["Global"]), oneYear]}
        requestedGeographies={{ p1: "Global", p2: "Global" }}
      />,
    );

    expect(screen.getAllByText("Power generation")).toHaveLength(1);
  });

  it("explains itself rather than relabelling Power series for another sector", () => {
    const entries = [makeEntry("p1", ["Global"]), makeEntry("p2", ["Global"])];
    render(
      <ComparisonPlots
        entries={entries}
        requestedSector="Steel"
      />,
    );

    expect(
      screen.getByText(
        /cover the Power sector only.*nothing to show for Steel/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("stacked-area-chart")).not.toBeInTheDocument();
  });

  it("renders the plots for the Power sector", () => {
    const entries = [makeEntry("p1", ["Global"]), makeEntry("p2", ["Global"])];
    render(
      <ComparisonPlots
        entries={entries}
        requestedSector="Power"
      />,
    );

    expect(screen.getAllByTestId("stacked-area-chart")).toHaveLength(2);
  });

  it("renders absolute emissions and emissions intensity as line charts", async () => {
    const entries = [
      makeEntry("p1", ["Global"], ["absoluteEmissions", "emissionsIntensity"]),
      makeEntry("p2", ["Global"], ["absoluteEmissions", "emissionsIntensity"]),
    ];
    render(<ComparisonPlots entries={entries} />);
    const plotSelect = screen.getAllByRole("combobox")[0];
    const user = userEvent.setup();

    await user.selectOptions(plotSelect, "Absolute Emissions");
    expect(screen.getAllByTestId("multi-line-chart")).toHaveLength(2);
    expect(screen.queryByTestId("vertical-bar-chart")).not.toBeInTheDocument();

    await user.selectOptions(plotSelect, "Emissions Intensity");
    expect(screen.getAllByTestId("multi-line-chart")).toHaveLength(2);
    expect(screen.queryByTestId("vertical-bar-chart")).not.toBeInTheDocument();
  });

  // The shared bounds are the data's own extent; MultiLineChart widens the
  // axis to include 0.
  it("syncs emissions intensity y-axis bounds across pathways", async () => {
    const entries = [
      makeMetricEntry("p1", "emissionsIntensity", [0.6, 0.15]),
      makeMetricEntry("p2", "emissionsIntensity", [0.9, 0.3]),
    ];
    render(<ComparisonPlots entries={entries} />);
    const plotSelect = screen.getAllByRole("combobox")[0];
    await userEvent.setup().selectOptions(plotSelect, "Emissions Intensity");

    expect(mockedMultiLineChart.mock.calls.length).toBeGreaterThan(0);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.yMin).toBe(0.15);
      expect(props.yMax).toBe(0.9);
    });
  });

  it("syncs absolute emissions y-axis bounds across pathways, keeping a negative minimum", async () => {
    const entries = [
      makeMetricEntry("p1", "absoluteEmissions", [50, 150]),
      makeMetricEntry("p2", "absoluteEmissions", [-20, 300]),
    ];
    render(<ComparisonPlots entries={entries} />);
    const plotSelect = screen.getAllByRole("combobox")[0];
    await userEvent.setup().selectOptions(plotSelect, "Absolute Emissions");

    expect(mockedMultiLineChart.mock.calls.length).toBeGreaterThan(0);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.yMin).toBe(-20);
      expect(props.yMax).toBe(300);
    });
  });

  it("broadcasts a hovered point from one MultiLineChart panel to its siblings, and clears it on hover-out", async () => {
    const entries = [
      makeMetricEntry("p1", "absoluteEmissions", [50, 150]),
      makeMetricEntry("p2", "absoluteEmissions", [80, 200]),
    ];
    render(<ComparisonPlots entries={entries} />);
    const plotSelect = screen.getAllByRole("combobox")[0];
    await userEvent.setup().selectOptions(plotSelect, "Absolute Emissions");

    expect(mockedMultiLineChart.mock.calls.length).toBe(2);
    mockedMultiLineChart.mock.calls.forEach(([props]) => {
      expect(props.externalHoveredPoint).toBeNull();
    });

    // Simulate panel 1 reporting a hovered point, the way its own
    // pointermove handler would via the onHoverPoint callback it was given.
    const point = { year: "2020", technology: "absoluteEmissions" };
    const sourceProps = mockedMultiLineChart.mock.calls[0][0];
    act(() => {
      sourceProps.onHoverPoint?.(point);
    });

    const hoveredCalls = mockedMultiLineChart.mock.calls.slice(-2);
    expect(hoveredCalls).toHaveLength(2);
    hoveredCalls.forEach(([props]) => {
      expect(props.externalHoveredPoint).toEqual(point);
    });

    // Simulate the pointer leaving that panel.
    act(() => {
      sourceProps.onHoverPoint?.(null);
    });

    mockedMultiLineChart.mock.calls.slice(-2).forEach(([props]) => {
      expect(props.externalHoveredPoint).toBeNull();
    });
  });

  it("wires NormalizedStackedAreaChart panels into the same shared hover state", () => {
    const entries = [makeEntry("p1", ["Global"]), makeEntry("p2", ["Global"])];
    render(<ComparisonPlots entries={entries} />);

    // Default selected plot type is technologyMix, rendered as
    // NormalizedStackedAreaChart panels.
    expect(mockedStackedAreaChart.mock.calls.length).toBe(2);
    mockedStackedAreaChart.mock.calls.forEach(([props]) => {
      expect(props.externalHoveredPoint).toBeNull();
    });

    const point = { year: "2020", technology: null };
    const sourceProps = mockedStackedAreaChart.mock.calls[0][0];
    act(() => {
      sourceProps.onHoverPoint?.(point);
    });

    mockedStackedAreaChart.mock.calls.slice(-2).forEach(([props]) => {
      expect(props.externalHoveredPoint).toEqual(point);
    });
  });

  it("clears the hovered point when the plot type changes, instead of carrying it over to the newly-mounted panels", async () => {
    const entries = [
      makeEntry("p1", ["Global"], ["absoluteEmissions", "emissionsIntensity"]),
      makeEntry("p2", ["Global"], ["absoluteEmissions", "emissionsIntensity"]),
    ];
    render(<ComparisonPlots entries={entries} />);
    const plotSelect = screen.getAllByRole("combobox")[0];
    const user = userEvent.setup();

    await user.selectOptions(plotSelect, "Absolute Emissions");
    expect(mockedMultiLineChart.mock.calls.length).toBe(2);

    const point = { year: "2020", technology: "absoluteEmissions" };
    const sourceProps = mockedMultiLineChart.mock.calls[0][0];
    act(() => {
      sourceProps.onHoverPoint?.(point);
    });
    mockedMultiLineChart.mock.calls.slice(-2).forEach(([props]) => {
      expect(props.externalHoveredPoint).toEqual(point);
    });

    await user.selectOptions(plotSelect, "Emissions Intensity");
    mockedMultiLineChart.mock.calls.slice(-2).forEach(([props]) => {
      expect(props.externalHoveredPoint).toBeNull();
    });
  });
});
