import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render } from "@testing-library/react";
// The chart's axes transition; in the app NormalizedStackedAreaChart loads this.
import "d3-transition";
import MultiLineChart from "./MultiLineChart";

function row(technology: string, year: string, value: number) {
  return {
    sector: "power",
    metric: "capacity",
    year,
    technology,
    value,
    geography: "Global",
    unit: "GW",
  };
}

// Ends in 2035, well before the x-axis does.
const data = {
  data: [
    row("coal", "2023", 10),
    row("coal", "2035", 5),
    row("solar", "2023", 1),
    row("solar", "2035", 20),
  ],
};

function labels(container: HTMLElement) {
  return Array.from(container.querySelectorAll<SVGTextElement>(".label"));
}

describe("MultiLineChart", () => {
  // jsdom cannot interpolate SVG transforms, so keep the axis transitions
  // from ever ticking.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps line labels right of the plot area when the lines end early", () => {
    const { container } = render(
      <MultiLineChart
        data={data}
        width={600}
        marginRight={80}
      />,
    );

    expect(labels(container).map((l) => l.textContent)).toEqual([
      "Coal",
      "Solar",
    ]);
    for (const label of labels(container)) {
      expect(label.getAttribute("x")).toBe("520");
    }
  });

  it("colours the highlighted line's label like the line", () => {
    const { container, rerender } = render(<MultiLineChart data={data} />);
    const fills = () => labels(container).map((l) => l.getAttribute("fill"));

    // The first technology starts out selected.
    expect(fills()).toEqual(["var(--color-donate)", null]);

    rerender(
      <MultiLineChart
        data={data}
        // A year without a solar row, so no tooltip, which needs getBBox.
        externalHoveredPoint={{ technology: "solar", year: "2030" }}
      />,
    );
    expect(fills()).toEqual([null, "var(--color-donate)"]);

    rerender(
      <MultiLineChart
        data={data}
        externalHoveredPoint={null}
      />,
    );
    expect(fills()).toEqual(["var(--color-donate)", null]);
  });

  it("highlights a line and its label, without a tooltip, while its label is hovered", () => {
    const onHoverPoint = vi.fn();
    const { container } = render(
      <MultiLineChart
        data={data}
        onHoverPoint={onHoverPoint}
      />,
    );
    const solarLabel = labels(container)[1];

    fireEvent.pointerEnter(container.querySelector("svg")!);
    fireEvent.pointerMove(solarLabel);

    const strokes = Array.from(container.querySelectorAll(".line")).map(
      (line) => [
        line.getAttribute("data-technology"),
        line.getAttribute("stroke"),
      ],
    );
    expect(strokes).toEqual(
      expect.arrayContaining([
        ["solar", "var(--color-donate)"],
        ["coal", "#ddd"],
      ]),
    );
    expect(solarLabel.getAttribute("fill")).toBe("var(--color-donate)");
    expect(container.querySelector(".tooltip")).toHaveAttribute(
      "display",
      "none",
    );
    // Sibling charts highlight the series too, with no year to show.
    expect(onHoverPoint).toHaveBeenLastCalledWith({
      technology: "solar",
      year: null,
    });
  });

  it("ignores a click on a label", () => {
    const { container } = render(<MultiLineChart data={data} />);
    const fills = () => labels(container).map((l) => l.getAttribute("fill"));

    fireEvent.click(labels(container)[1]);

    // Coal, the first technology, stays selected.
    expect(fills()).toEqual(["var(--color-donate)", null]);
  });

  describe("y-axis", () => {
    // Default height 400, marginTop 20, marginBottom 55: the y-axis runs from
    // pixel 345 (its lowest value) up to pixel 20 (its highest).
    const BOTTOM = 345;
    const TOP = 20;
    const MIDDLE = (BOTTOM + TOP) / 2;

    function series(values: number[]) {
      return {
        data: values.map((value, i) =>
          row("coal", String(2020 + i * 10), value),
        ),
      };
    }

    // The y pixel of each point of the (single) line, read from its path.
    function lineYs(container: HTMLElement) {
      const d = container.querySelector(".line")?.getAttribute("d") ?? "";
      return Array.from(d.matchAll(/[ML][^,]+,([^ML]+)/g), (m) => Number(m[1]));
    }

    it("starts at 0 when every value is positive", () => {
      const { container } = render(
        <MultiLineChart data={series([100, 200])} />,
      );
      expect(lineYs(container)).toEqual([MIDDLE, TOP]);
    });

    it("keeps a negative minimum, so 0 stays inside the axis", () => {
      const { container } = render(
        <MultiLineChart data={series([-50, 150])} />,
      );
      expect(lineYs(container)).toEqual([BOTTOM, TOP]);
    });

    it("ends at 0 when every value is negative", () => {
      const { container } = render(
        <MultiLineChart data={series([-200, -100])} />,
      );
      expect(lineYs(container)).toEqual([BOTTOM, MIDDLE]);
    });

    it("widens bounds passed in to include 0", () => {
      const { container } = render(
        <MultiLineChart
          data={series([100, 200])}
          yMin={100}
          yMax={400}
        />,
      );
      // Fits 0..400, not 100..400.
      expect(lineYs(container)).toEqual([BOTTOM - (BOTTOM - TOP) / 4, MIDDLE]);
    });
  });
});
