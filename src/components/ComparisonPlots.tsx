import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { PlotType, TimeSeries, HoveredPoint } from "./PlotSelector";
import {
  PlotPanel,
  PLOT_OPTIONS,
  hasDataForMetric,
  hasDataForMetricAndGeo,
} from "./PlotPanel";
import Badge from "./Badge";
import { ScopedContainer, chartSegments } from "./ScopeTab";
import type { Geography } from "../types";
import { resolveGeography } from "../utils/geographyFallback";
import { getSectorDefinition } from "../utils/timeseriesTaxonomy";
import { plottedSegments } from "../utils/timeseriesSegments";
import { capToPlotYears } from "../utils/plotYears";
import { getSectorSegmentTooltip } from "../utils/tooltipUtils";
import { useElementWidth } from "../hooks/useElementWidth";

/**
 * Panel size before the columns have been measured, and the panel height
 * throughout: #842 asks for width only, and a constant height is what keeps
 * the columns baseline-aligned with each other.
 */
const CHART_DIMS: Record<number, { width: number; height: number }> = {
  2: { width: 400, height: 240 },
  3: { width: 320, height: 240 },
};

/** Quantise the measured width so a window drag does not re-run d3 per pixel. */
const WIDTH_STEP = 20;

/**
 * Column width minus the chart's width: the scope container's 1px borders and
 * `p-step-1` padding (18px), plus half a WIDTH_STEP, because the measured width is
 * rounded to the nearest step and may be up to that much over.
 */
const CHART_INSET = 2 + 16 + WIDTH_STEP / 2;

/**
 * Stable empty default for `requestedGeographies`. An inline `{}` would be a
 * new object every render, invalidating the memo below on every pass.
 */
const NO_REQUESTS: Readonly<Record<string, string | null>> = Object.freeze({});

/**
 * The plots are power-sector only: `PlotPanel` and `MultiLineChart` both
 * hardcode `sector="power"`. Naming it once here keeps that assumption visible,
 * matching `PlotGrid`.
 */
const PLOT_SECTOR = getSectorDefinition("power");

// ── Shared plot-type selector + N panels ─────────────────────────────────────

export interface ComparisonPlotsEntry {
  pathwayId: string;
  timeseriesdata: TimeSeries | null;
  datasetId?: string;
  /**
   * The pathway's own geography metadata. Region membership is
   * publication-specific, so the fallback for this column has to be resolved
   * against this pathway's mapping and no other's.
   */
  pathwayGeography?: Geography | null;
}

interface ComparisonPlotsProps {
  entries: ComparisonPlotsEntry[];
  /**
   * Each column's requested geography, keyed by pathway id and written in that
   * publisher's own spelling.
   *
   * Per column rather than one shared value because tokens are
   * publication-specific — a token one publisher declares may not exist in
   * another's data at all. A missing or null entry means "no preference",
   * resolving to the broadest geography that column has.
   */
  requestedGeographies?: Readonly<Record<string, string | null>>;
  /**
   * The shared sector the reader asked for. The plots are Power-only, so any
   * other sector gets an explanation rather than Power series relabelled.
   */
  requestedSector?: string | null;
  /**
   * Whether the reader has frozen the plots (#1033). When they have, and there
   * are charts to show, the plots stay pinned below the scope header while the
   * rest of the page scrolls.
   */
  frozen?: boolean;
  onFrozenChange?: (next: boolean) => void;
  /** The scope header's height, so frozen plots sit flush beneath it. */
  stickyTop?: number;
  className?: string;
}

const ComparisonPlots: React.FC<ComparisonPlotsProps> = ({
  entries: fullEntries,
  requestedGeographies = NO_REQUESTS,
  requestedSector = null,
  frozen = false,
  onFrozenChange,
  stickyTop = 0,
  className,
}) => {
  // Capped once, here, so everything below agrees with what is drawn — the
  // shared y-axis above all, which would otherwise stretch to values past
  // 2050 that no chart shows.
  const entries = useMemo(
    () =>
      fullEntries.map((e) => ({
        ...e,
        timeseriesdata: capToPlotYears(e.timeseriesdata),
      })),
    [fullEntries],
  );
  const n = entries.length;

  /*
    Size the charts to the column they sit in (#842), rather than to a constant
    that only matched one viewport width.

    One observer suffices: every column is `1fr`, so they share a width. The
    column is measured, since it is always there, and the chart is drawn
    inside its scope container: CHART_INSET takes off the container's border
    and padding, and the half-step the measurement may have rounded up by,
    so a chart is never wider than its box. The
    charts already re-scale on a width change — MultiLineChart and
    NormalizedStackedAreaChart both list `width` in their effect deps — so no
    remount is needed, and `dims` stays OUT of PlotPanel's key: keying on it
    would drop the shared hover state on every resize tick.
  */
  const [columnWidth, firstColumnRef] = useElementWidth(WIDTH_STEP);
  const fallbackDims = CHART_DIMS[n] ?? CHART_DIMS[3];
  const dims = useMemo(
    () => ({
      width:
        columnWidth !== null ? columnWidth - CHART_INSET : fallbackDims.width,
      height: fallbackDims.height,
    }),
    [columnWidth, fallbackDims],
  );

  // Derive which plot types have data across any pathway (for any geography)
  const availablePlotOptions = useMemo(
    () =>
      PLOT_OPTIONS.filter((opt) =>
        entries.some((e) => hasDataForMetric(e.timeseriesdata, opt.value)),
      ),
    [entries],
  );

  const [selectedPlot, setSelectedPlot] = useState<PlotType>("technologyMix");

  useEffect(() => {
    if (
      availablePlotOptions.length > 0 &&
      !availablePlotOptions.find((o) => o.value === selectedPlot)
    ) {
      setSelectedPlot(availablePlotOptions[0].value);
    }
  }, [availablePlotOptions, selectedPlot]);

  /*
    One resolution per column.

    There is no geography control here: the scope header above owns that axis,
    one dropdown per column. Two geography controls on one page would
    contradict each other, and this one offered the raw union of every column's
    timeseries tokens — a list in which most entries were unplottable for most
    columns.
  */
  const resolutions = useMemo(
    () =>
      entries.map((entry) => {
        const available = new Set<string>();
        entry.timeseriesdata?.data?.forEach((d) => {
          if (d.geography) available.add(d.geography);
        });
        return resolveGeography(
          [...available],
          requestedGeographies[entry.pathwayId] ?? null,
          entry.pathwayGeography ?? null,
        );
      }),
    [entries, requestedGeographies],
  );

  // Shared y-axis bounds across all pathways for the current plot type.
  //
  // Each entry contributes the rows for ITS OWN resolved geography: filtering
  // everything on one token would compute the axis from rows no chart shows,
  // and leave columns that fell back scaled to someone else's data. A column
  // PlotPanel hides (fewer than two years, e.g. once capped at 2050) adds
  // nothing either, or it would stretch the axis of the charts that are shown.
  const sharedYBounds = useMemo(() => {
    const isLineChart =
      selectedPlot === "capacity" ||
      selectedPlot === "generation" ||
      selectedPlot === "absoluteEmissions" ||
      selectedPlot === "emissionsIntensity";

    if (!isLineChart) return undefined;

    const allValues: number[] = [];
    entries.forEach((e, idx) => {
      const used = resolutions[idx]?.used;
      if (!used) return;
      if (!hasDataForMetricAndGeo(e.timeseriesdata, selectedPlot, used)) return;
      e.timeseriesdata?.data
        ?.filter(
          (d) =>
            d.geography === used &&
            d.sector === "power" &&
            d.metric === selectedPlot,
        )
        .forEach((d) => allValues.push(d.value));
    });

    if (allValues.length === 0) return undefined;

    const yMax = Math.max(...allValues);
    // Emissions intensity axes always start at 0; other line charts use the natural data min.
    const yMin =
      selectedPlot === "emissionsIntensity" ? 0 : Math.min(...allValues);
    return { yMin, yMax };
  }, [entries, selectedPlot, resolutions]);

  const [hoveredPoint, setHoveredPoint] = useState<HoveredPoint | null>(null);

  const handleHoverPoint = useCallback((point: HoveredPoint | null) => {
    setHoveredPoint(point);
  }, []);

  /*
    Switching plot type or geography remounts every panel; without this, a
    hover captured just before the switch would linger and apply to the
    newly-mounted panels until the next real hover/leave event.

    Keyed on what the panels actually RESOLVED to, not on the requested
    selection: the request arrives as an object, and depending on its identity
    would clear the shared hover on every render that happened to rebuild it,
    which is the same failure mode as putting `dims` in PlotPanel's key.
  */
  const resolvedKey = resolutions.map((r) => r.used ?? "").join("|");
  useEffect(() => {
    setHoveredPoint(null);
  }, [selectedPlot, resolvedKey]);

  const hasAnyData = availablePlotOptions.length > 0;

  const handlePlotChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      setSelectedPlot(e.target.value as PlotType);
    },
    [],
  );

  /*
    The charts are Power-only, so a selection for another sector gets an
    explanation rather than Power series under its heading. Gated on
    PLOT_SECTOR rather than on the sectors present in the data, because the
    hardcoding lives in PlotPanel — a dataset carrying Steel rows still would
    not make these charts Steel charts. Move this when PlotPanel takes a sector.
  */
  if (requestedSector !== null && requestedSector !== PLOT_SECTOR.displayName) {
    return (
      <p className={`text-body-01 text-rmigray-600 ${className ?? ""}`}>
        {`The benchmark plots cover the ${PLOT_SECTOR.displayName} sector only, so there is nothing to show for ${requestedSector}. Select ${PLOT_SECTOR.displayName} above to see them.`}
      </p>
    );
  }

  /*
    Only charts are pinned. With no data there is nothing worth the space, and
    no checkbox to unfreeze with; the preference itself is kept, so the plots
    freeze again once there is something to show.

    The grid stays in place either way and only gains `sticky`, so toggling
    neither moves nor remounts the panels: the plot type and hover survive.
    z-10 keeps it under the scope header (z-20), whose dropdowns and tooltips
    open over it.
  */
  const isPinned = frozen && hasAnyData;

  return (
    <div
      className={[
        "grid gap-x-step-4",
        className,
        isPinned
          ? "sticky z-10 bg-white border-b border-neutral-200 pt-step-2 pb-step-1"
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        gridTemplateColumns: `repeat(${n}, 1fr)`,
        alignItems: "start",
        ...(isPinned
          ? { top: `calc(var(--env-banner-height) + ${stickyTop}px)` }
          : {}),
      }}
    >
      {/* Shared plot-type selector — spans all pathway columns */}
      <div
        className="mb-step-3"
        style={{ gridColumn: "1 / -1" }}
      >
        {hasAnyData ? (
          <div className="flex items-center gap-step-2">
            <label className="text-body-compact-01 text-rmigray-700 whitespace-nowrap">
              Plot type
            </label>
            <select
              value={selectedPlot}
              onChange={handlePlotChange}
              className="rounded-md border-rmigray-300 shadow-sm focus:border-energy focus:ring-energy text-body-compact-01"
            >
              {availablePlotOptions.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </select>
            {onFrozenChange ? (
              <label className="ml-step-1 flex items-center gap-step-1 text-body-compact-01 text-rmigray-700 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={frozen}
                  onChange={(e) => onFrozenChange(e.target.checked)}
                />
                Freeze plots
              </label>
            ) : null}
          </div>
        ) : (
          <p className="text-body-compact-01 text-rmigray-400 italic">
            No timeseries data available for these pathways.
          </p>
        )}
      </div>

      {/*
        Which parts of the sector each column's series covers. Read from that
        column's own rows (#915): segments are recorded per row, so two
        pathways' series of the same metric can differ, and each column says
        what it shows, the way the detail page captions its small multiples.
        A column whose rows name no segment renders no segment badge.
      */}
      {entries.map((entry, idx) => {
        const resolution = resolutions[idx];
        const used = resolution?.used ?? "";
        // Only for a series PlotPanel draws; see PlotGrid.
        const segments = hasDataForMetricAndGeo(
          entry.timeseriesdata,
          selectedPlot,
          used,
        )
          ? plottedSegments(
              entry.timeseriesdata?.data,
              PLOT_SECTOR,
              selectedPlot,
              used,
            )
          : [];

        return (
          <div
            key={entry.pathwayId}
            // Only the first column is measured; they are all `1fr`.
            ref={idx === 0 ? firstColumnRef : undefined}
            className="flex min-w-0"
          >
            {/*
              The chart in its scope container: which geography this column
              actually shows, and why when it fell back, are in the tab's
              geography half and its tooltip. Per column,
              because the columns can differ. The sector-segment badges stay.
            */}
            {used ? (
              <ScopedContainer
                segments={chartSegments(
                  resolution,
                  PLOT_SECTOR.displayName,
                  entry.pathwayGeography,
                )}
                padding="p-step-1"
              >
                <PlotPanel
                  timeseriesdata={entry.timeseriesdata}
                  datasetId={entry.datasetId}
                  plotType={selectedPlot}
                  selectedGeography={used}
                  dims={dims}
                  yMin={sharedYBounds?.yMin}
                  yMax={sharedYBounds?.yMax}
                  hoveredPoint={hoveredPoint}
                  onHoverPoint={handleHoverPoint}
                />
                {segments.length > 0 ? (
                  <div className="mt-micro-2 flex flex-wrap items-center">
                    {segments.map((segment) => (
                      <Badge
                        key={segment}
                        variant="sectorSegment"
                        tooltip={getSectorSegmentTooltip(
                          PLOT_SECTOR.displayName,
                          segment,
                        )}
                      >
                        {segment}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </ScopedContainer>
            ) : (
              <PlotPanel
                timeseriesdata={entry.timeseriesdata}
                datasetId={entry.datasetId}
                plotType={selectedPlot}
                selectedGeography={used}
                dims={dims}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ComparisonPlots;
