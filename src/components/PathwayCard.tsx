import React, { useMemo } from "react";
import { Link } from "react-router";
import BadgeArray, { BadgeVariant } from "./BadgeArray";
import {
  flattenGeography,
  geographyKind,
  geographyLabel,
  geographyVariant,
  hasMemberList,
  normalizeGeography,
  sortGeographiesForDetails,
} from "../utils/geographyUtils";
import { PathwayMetadataType } from "../types";
import { ChevronRight, Plus, Check, Info, Layers } from "lucide-react";
import HighlightedText from "./HighlightedText";
import { prioritizeMatches, prioritizeGeographies } from "../utils/sortUtils";
import { getSectorTooltip, getMetricTooltip } from "../utils/tooltipUtils";
import getTemperatureColor from "../utils/getTemperatureColor";
import { useComparison, MAX_COMPARED } from "../context/ComparisonContext";
import { pathwayMetadata } from "../data/pathwayMetadata";
import { sectorsCompatible } from "../utils/comparisonScope";
import { editionYear } from "../utils/pathwayEditions";
import { index } from "../data/index.gen";
import {
  pathwayToolAvailability,
  sortByAvailability,
  GEOGRAPHY_AVAILABILITY_TOOLTIP,
  SECTOR_AVAILABILITY_TOOLTIP,
  METRIC_AVAILABILITY_TOOLTIP,
} from "../utils/timeseriesAvailability";
import TextWithTooltip from "./TextWithTooltip";
import RegionMembersTooltip from "./RegionMembersTooltip";

interface PathwayCardProps {
  pathway: PathwayMetadataType;
  searchTerm?: string;
  /**
   * Every edition in this pathway's series, oldest first, when the card stands
   * for a series rather than a single record. One entry or undefined means a
   * single-edition pathway, which renders exactly as it always has.
   */
  editions?: readonly PathwayMetadataType[];
  /** Open the editions modal. Owned by the page, so the card never imports it. */
  onOpenEditions?: () => void;
  /**
   * Show this card for reference only: dimmed, with its actions blocked.
   *
   * Used in the editions modal for an edition the current filters exclude. The
   * actions are refused in the handlers rather than with `disabled` or
   * `pointer-events-none`, because both of those also kill hover and keyboard
   * focus, and the card has to stay readable and reachable.
   */
  inactive?: boolean;
  /** Id of the note that explains why this card is inactive. */
  inactiveDescribedBy?: string;
}

const truncateText = (text: string, maxLength: number) =>
  text.length > maxLength ? text.slice(0, maxLength) + "..." : text;

const PathwayCard: React.FC<PathwayCardProps> = ({
  pathway,
  searchTerm = "",
  editions,
  onOpenEditions,
  inactive = false,
  inactiveDescribedBy,
}) => {
  const {
    addToComparison,
    removeFromComparison,
    isInComparison,
    comparedPathwayIds,
    ribbonExpanded,
  } = useComparison();
  const inComparison = isInComparison(pathway.id);
  // Resolved ids only, so a stale id in session storage neither fills a slot
  // here nor counts towards the sector check -- the same count the ribbon shows.
  const selectedPathways = comparedPathwayIds
    .map((id) => pathwayMetadata.find((p) => p.id === id))
    .filter((p): p is PathwayMetadataType => p !== undefined);
  const comparisonFull =
    selectedPathways.length >= MAX_COMPARED && !inComparison;

  /*
    Why this pathway cannot be added, or null when it can. One value rather than
    a fourth branch in each of the button's five conditionals.

    The sector rule is Alex's hard restriction: a comparison needs one sector in
    common, so the shared scope axis has something in it. Unresolvable ids are
    skipped, and a pathway declaring no sectors is never the reason — see
    `sharedSectors`.
  */
  const blockedReason: "full" | "sector" | null = inComparison
    ? null
    : comparisonFull
      ? "full"
      : sectorsCompatible(selectedPathways, pathway)
        ? null
        : "sector";

  /*
    The editions this card stands for, beyond the one it shows.

    A "hidden" edition is any other edition in the series: the card shows only
    the newest, so a compare selection on an older one would otherwise be
    invisible on the grid. The pill turns dark to say so.
  */
  const hasEditions = (editions?.length ?? 0) > 1;
  const otherEditions = hasEditions
    ? (editions ?? []).filter((edition) => edition.id !== pathway.id)
    : [];
  const hiddenInComparison = otherEditions.filter((edition) =>
    comparedPathwayIds.includes(edition.id),
  );
  const hiddenYears = hiddenInComparison
    .map((edition) => editionYear(edition))
    .join(", ");
  const editionCount = editions?.length ?? 0;
  const editionPillLabel =
    hiddenInComparison.length > 0
      ? `${hiddenYears} in compare`
      : `+${editionCount - 1} ${editionCount - 1 === 1 ? "edition" : "editions"}`;
  const editionPillAriaLabel =
    hiddenInComparison.length > 0
      ? `${hiddenYears} edition in comparison. See all ${editionCount} editions`
      : `See all ${editionCount} editions`;

  const actionLabel = inComparison
    ? "Remove from comparison"
    : blockedReason === "full"
      ? `Comparison full (max ${MAX_COMPARED})`
      : blockedReason === "sector"
        ? "Cannot add: no sector in common with your selection"
        : "Add to comparison";
  const availability = useMemo(
    () => pathwayToolAvailability(index.byPathway[pathway.id] ?? []),
    [pathway.id],
  );

  // Sort geography and sectors to prioritize matches, then by availability
  const sortedGeography = useMemo(
    () =>
      sortByAvailability(
        prioritizeGeographies(
          sortGeographiesForDetails(flattenGeography(pathway.geography)),
          searchTerm,
        ),
        (geo) => availability.hasGeography(geo),
      ),
    [pathway.geography, searchTerm, availability],
  );

  const sortedSectors = useMemo(
    () =>
      sortByAvailability(prioritizeMatches(pathway.sectors, searchTerm), (s) =>
        availability.hasSector(s.name),
      ),
    [pathway.sectors, searchTerm, availability],
  );

  const sortedMetrics = useMemo(
    () => sortByAvailability(pathway.metric, (m) => availability.hasMetric(m)),
    [pathway.metric, availability],
  );

  // Helper function to conditionally highlight text based on search term
  const highlightTextIfSearchMatch = (
    value: string | number | undefined | null | boolean,
  ) => {
    // If value is null or undefined, return empty string, otherwise cast to string.
    const text = value == null ? "" : String(value);

    // If there's a search term and it matches the text
    if (searchTerm && text.toLowerCase().includes(searchTerm.toLowerCase())) {
      return (
        <HighlightedText
          text={text}
          searchTerm={searchTerm}
        />
      );
    }
    // Otherwise return the plain text
    return text;
  };

  // Format temperature with °C
  const formattedTemp = pathway.modelTempIncrease
    ? `${pathway.modelTempIncrease}°C`
    : null;

  return (
    <div
      className={`bg-white rounded-lg shadow-md overflow-hidden hover:shadow-lg transition-shadow duration-300 flex flex-col h-full border border-neutral-200 ${
        inactive ? "opacity-60" : ""
      }`}
      aria-describedby={inactive ? inactiveDescribedBy : undefined}
    >
      <div className="flex items-stretch">
        <div className="px-step-3 py-step-2 bg-neutral-100 flex-grow flex items-center min-w-0">
          <span className="text-eyebrow-01 text-rmigray-700 truncate overflow-hidden whitespace-nowrap w-full">
            {highlightTextIfSearchMatch(pathway.pathwayType)} Pathway
          </span>
        </div>
        <div className="flex items-stretch h-[44px]">
          {" "}
          {/* Fixed height container */}
          {formattedTemp ? (
            <div
              className={`px-step-3 py-step-2 flex items-center justify-center ${getTemperatureColor(pathway.modelTempIncrease)}`}
            >
              <span className="text-label-01 text-rmigray-700">
                {highlightTextIfSearchMatch(formattedTemp)}
              </span>
            </div>
          ) : null}
          {pathway.modelYearNetzero ? (
            <div className="px-step-3 py-step-2 flex items-center bg-rmiblue-100 min-w-[80px]">
              <div className="flex flex-col items-center">
                <span className="text-micro-01 text-rmigray-600 h-[14px] whitespace-nowrap">
                  Net Zero By
                </span>
                <span className="text-label-01 text-rmigray-700 truncate overflow-hidden whitespace-nowrap max-w-[60px]">
                  {highlightTextIfSearchMatch(pathway.modelYearNetzero)}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="p-step-3 flex flex-col h-full">
        <div className="mb-step-3">
          <Link
            to={`/pathway/${pathway.id}`}
            aria-disabled={inactive || undefined}
            onClick={(event) => {
              if (inactive) event.preventDefault();
            }}
          >
            <h2 className="text-heading-03 text-bluespruce mb-step-1">
              <HighlightedText
                text={
                  (pathway.publication.publisher.short
                    ? pathway.publication.publisher.short
                    : pathway.publication.publisher.full) +
                  ": " +
                  pathway.name.full
                }
                searchTerm={searchTerm}
              />
            </h2>
          </Link>
          <p className="text-rmigray-600 text-body-compact-01 line-clamp-2">
            <HighlightedText
              text={pathway.description}
              searchTerm={searchTerm}
            />
          </p>
        </div>

        {/* Geographies section with dynamic badge count */}
        <div className="mb-step-2">
          <p className="text-label-01 text-rmigray-500 mb-micro-2 flex items-center gap-micro-2">
            Geographies:
            <TextWithTooltip
              text={
                <Info
                  size={12}
                  className="text-rmigray-400 cursor-help"
                />
              }
              tooltip={GEOGRAPHY_AVAILABILITY_TOOLTIP}
              ariaLabel="Geography availability information"
              position="right"
            />
          </p>
          <div className="flex flex-wrap">
            <BadgeArray
              variant={sortedGeography.map((geo): BadgeVariant => {
                const base = geographyVariant(geographyKind(geo));
                return availability.hasGeography(geo) ? base : `${base}-pub`;
              })}
              toLabel={(geo) => geographyLabel(normalizeGeography(geo))}
              renderLabel={(label) => highlightTextIfSearchMatch(label)}
              tooltipGetter={(geo) =>
                hasMemberList(pathway.geography, geo) ? (
                  <RegionMembersTooltip
                    geography={pathway.geography}
                    label={geo}
                    searchTerm={searchTerm}
                  />
                ) : undefined
              }
              maxRows={2}
            >
              {sortedGeography}
            </BadgeArray>
          </div>
        </div>

        {/* Sectors section with dynamic badge count */}
        <div className="mb-step-2">
          <p className="text-label-01 text-rmigray-500 mb-micro-2 flex items-center gap-micro-2">
            Sectors:
            <TextWithTooltip
              text={
                <Info
                  size={12}
                  className="text-rmigray-400 cursor-help"
                />
              }
              tooltip={SECTOR_AVAILABILITY_TOOLTIP}
              ariaLabel="Sector availability information"
              position="right"
            />
          </p>
          <div className="flex flex-wrap">
            <BadgeArray
              variant={sortedSectors.map((s) =>
                availability.hasSector(s.name) ? "sector" : "sector-pub",
              )}
              tooltipGetter={getSectorTooltip}
              renderLabel={(label) => highlightTextIfSearchMatch(label)}
              maxRows={2}
            >
              {sortedSectors.map((sector) => sector.name)}
            </BadgeArray>
          </div>
        </div>

        {/* Metrics section with dynamic badge count */}
        <div className="mb-step-2">
          <p className="text-label-01 text-rmigray-500 mb-micro-2 flex items-center gap-micro-2">
            Benchmark Metrics:
            <TextWithTooltip
              text={
                <Info
                  size={12}
                  className="text-rmigray-400 cursor-help"
                />
              }
              tooltip={METRIC_AVAILABILITY_TOOLTIP}
              ariaLabel="Benchmark metric availability information"
              position="right"
            />
          </p>
          <div className="flex flex-wrap">
            <BadgeArray
              variant={sortedMetrics.map((m) =>
                availability.hasMetric(m) ? "metric" : "metric-pub",
              )}
              tooltipGetter={getMetricTooltip}
              renderLabel={(label) => highlightTextIfSearchMatch(label)}
              maxRows={2}
            >
              {sortedMetrics}
            </BadgeArray>
          </div>
        </div>
        <div className="mt-auto pt-step-2 border-t border-gray-100">
          <div className="flex justify-between items-center mb-step-1">
            {/*
              `min-w-0` lets this block shrink below its content width, which a
              flex child refuses to do by default, and `truncate` then cuts the
              title rather than wrapping. Wrapping would add a line and change
              the card's height, which the search grid cannot absorb. The
              existing 40-character cut stays as the first line of defence.
            */}
            <div className="min-w-0">
              <p className="text-label-01 text-rmigray-500">Publication:</p>
              <p className="text-label-01 text-rmigray-800 truncate">
                <HighlightedText
                  text={truncateText(
                    pathway.publication.title.short ||
                      pathway.publication.title.full,
                    40, // <-- set your desired max length here
                  )}
                  searchTerm={searchTerm}
                />
              </p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="text-label-01 text-rmigray-500">Published:</p>
              <div className="flex items-center justify-end gap-step-1">
                {hasEditions && (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={editionPillAriaLabel}
                    onClick={onOpenEditions}
                    className={`inline-flex items-center gap-micro-2 rounded-full border px-step-1 py-micro-1 text-label-01 whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-energy-400 ${
                      hiddenInComparison.length > 0
                        ? "bg-bluespruce border-bluespruce text-white hover:bg-energy hover:border-energy"
                        : "bg-rmiblue-100 border-rmiblue-200 text-bluespruce hover:bg-rmiblue-200"
                    }`}
                  >
                    {hiddenInComparison.length > 0 ? (
                      <Check
                        size={12}
                        aria-hidden="true"
                      />
                    ) : (
                      <Layers
                        size={12}
                        aria-hidden="true"
                      />
                    )}
                    {editionPillLabel}
                  </button>
                )}
                <p className="text-label-01 text-rmigray-800 tabular-nums">
                  <HighlightedText
                    text={pathway.publication.year}
                    searchTerm={searchTerm}
                  />
                </p>
              </div>
            </div>
          </div>
          <div className="flex gap-step-1">
            <Link
              to={`/pathway/${pathway.id}`}
              aria-disabled={inactive || undefined}
              onClick={(event) => {
                if (inactive) event.preventDefault();
              }}
              className={`bg-rmiblue-100 transition-colors duration-200 h-12 flex items-center justify-center flex-1 ${
                inactive ? "cursor-not-allowed" : "hover:bg-rmiblue-200"
              }`}
            >
              <span className="text-bluespruce text-body-compact-01">
                View Details
              </span>
              <ChevronRight
                size={20}
                className="ml-step-1 text-bluespruce"
              />
            </Link>
            {ribbonExpanded && (
              <button
                type="button"
                onClick={() => {
                  if (inactive) return;
                  if (inComparison) removeFromComparison(pathway.id);
                  else addToComparison(pathway.id);
                }}
                disabled={!inactive && blockedReason !== null}
                aria-disabled={inactive || undefined}
                aria-label={actionLabel}
                aria-pressed={inComparison}
                title={actionLabel}
                className={`h-12 w-12 flex-shrink-0 flex items-center justify-center border transition-colors duration-200 ${
                  inComparison
                    ? "bg-bluespruce border-bluespruce text-white hover:bg-energy hover:border-energy"
                    : blockedReason !== null
                      ? "bg-neutral-100 border-neutral-200 text-neutral-300 cursor-not-allowed"
                      : "bg-white border-neutral-200 text-rmigray-500 hover:bg-rmiblue-50 hover:border-rmiblue-300 hover:text-bluespruce"
                }`}
              >
                {inComparison ? <Check size={18} /> : <Plus size={18} />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PathwayCard;
