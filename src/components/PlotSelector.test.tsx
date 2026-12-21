import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlotSelector } from "./PlotSelector";
import type { TimeSeries } from "./PlotSelector";
import MultiLineChart from "./MultiLineChart";

vi.mock("./MultiLineChart", () => ({
  default: vi.fn(() => <div data-testid="multi-line-chart" />),
}));
vi.mock("./NormalizedStackedAreaChart", () => ({
  default: () => <div data-testid="stacked-area-chart" />,
}));
vi.mock("../utils/geographyUtils", () => ({
  geographyLabel: (geo: string) => geo,
}));

const mockedMultiLineChart = vi.mocked(MultiLineChart);

function makeTimeseries(metric: string): TimeSeries {
  return {
    data: [
      {
        sector: "power",
        sectorSegment: ["Power generation"],
        metric,
        geography: "Global",
        year: "2020",
        value: 100,
        unit: "MtCO2e",
        technology: metric,
      },
      {
        sector: "power",
        sectorSegment: ["Power generation"],
        metric,
        geography: "Global",
        year: "2030",
        value: 200,
        unit: "MtCO2e",
        technology: metric,
      },
    ],
  };
}

describe("PlotSelector", () => {
  beforeEach(() => {
    mockedMultiLineChart.mockClear();
  });

  // MultiLineChart itself widens every y-axis to include 0, so PlotSelector
  // passes no bounds of its own.
  it.each([
    ["emissionsIntensity", "Emissions Intensity"],
    ["absoluteEmissions", "Absolute Emissions"],
  ])(
    "leaves the %s line chart's y-axis bounds unset",
    async (metric, label) => {
      render(<PlotSelector timeseriesdata={makeTimeseries(metric)} />);

      const plotSelect = screen.getByLabelText("Select Plot");
      await userEvent.setup().selectOptions(plotSelect, label);

      expect(mockedMultiLineChart).toHaveBeenCalled();
      const props = mockedMultiLineChart.mock.calls.at(-1)?.[0];
      expect(props?.yMin).toBeUndefined();
      expect(props?.yMax).toBeUndefined();
    },
  );
});
