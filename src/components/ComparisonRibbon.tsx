import React from "react";
import { useNavigate } from "react-router";
import { X, Plus, GitCompareArrows, Trash2 } from "lucide-react";
import { useComparison, MAX_COMPARED } from "../context/ComparisonContext";
import { editionLabelSuffix } from "../utils/pathwayEditions";
import { useFilters } from "../context/FilterContext";
import { pathwayMetadata } from "../data/pathwayMetadata";
import {
  columnGeographyOptions,
  comparisonScopeAvailability,
  defaultGeographyForColumn,
  encodeColumnGeographies,
  resolveSharedSector,
} from "../utils/comparisonScope";
import { index } from "../data/index.gen";
import type { PathwayMetadataType } from "../types";

const SLOTS = [0, 1, 2] as const;

const ComparisonRibbon: React.FC = () => {
  const {
    comparedPathwayIds,
    removeFromComparison,
    clearComparison,
    ribbonExpanded: expanded,
    setRibbonExpanded: setExpanded,
  } = useComparison();
  const { filters } = useFilters();
  const navigate = useNavigate();

  /*
    The pathways the stored ids actually resolve to. An id restored from
    sessionStorage can name a pathway that no longer exists; it renders as an
    empty slot, so the count, the Compare button and the URL all follow this
    list rather than the raw ids -- otherwise the ribbon could show one pathway,
    say "2 selected", and send the reader to a comparison of one.
  */
  const pathways = React.useMemo(
    () =>
      comparedPathwayIds
        .map((id) => pathwayMetadata.find((p) => p.id === id))
        .filter((p): p is PathwayMetadataType => p !== undefined),
    [comparedPathwayIds],
  );
  const canCompare = pathways.length >= 2;

  /*
    Carry the reader's search scope into the comparison URL.

    Seeding here rather than on the comparison page keeps that page a pure
    function of its URL, and makes a shared link reproduce what the sender
    saw — a page seeding from `useFilters()` on mount would resolve an absent
    param against the *recipient's* session filters instead.
  */
  const handleCompare = () => {
    if (!canCompare) return;

    // Only what the page itself can select (#1017), by the page's own rule, so
    // the two cannot drift: a seed the page rejected would silently fall back
    // to its default.
    const availabilities = pathways.map((pathway) =>
      comparisonScopeAvailability(pathway, index.byPathway[pathway.id] ?? []),
    );
    const sector = resolveSharedSector(filters, pathways, (s) =>
      availabilities.some((a) => a.hasSector(s)),
    );

    /*
      Geography is one value per column, translated into each publication's own
      vocabulary — the reader's "Southeast Asia" becomes ACE's "South East
      Asia" and IEA's "Southeast Asia" independently, rather than one of them
      winning and the other falling back.
    */
    const geographies: Record<string, string> = {};
    pathways.forEach((pathway, idx) => {
      const options = columnGeographyOptions(pathway, availabilities[idx]);
      const token = defaultGeographyForColumn(filters, pathway, options);
      if (token !== null) geographies[pathway.id] = token;
    });

    const params = [`ids=${pathways.map((p) => p.id).join(",")}`];
    if (sector !== null) params.push(`sector=${encodeURIComponent(sector)}`);
    const encoded = encodeColumnGeographies(geographies);
    // Encoded again as a whole: the page reads it back through
    // URLSearchParams.get(), which decodes one layer, so without this a comma
    // or colon inside a token would come back as a delimiter. The page's own
    // setter gets the same second layer from URLSearchParams.set().
    if (encoded !== "") params.push(`geography=${encodeURIComponent(encoded)}`);

    void navigate(`/compare?${params.join("&")}`);
  };

  if (!expanded) {
    return (
      <div className="flex items-center justify-between py-step-1 border-t border-neutral-200">
        <button
          onClick={() => setExpanded(true)}
          className="flex items-center gap-step-1 text-body-compact-01 text-bluespruce hover:text-energy transition-colors"
        >
          <GitCompareArrows size={16} />
          Compare Pathways
          <Plus size={14} />
        </button>
        {pathways.length > 0 && (
          <span className="text-label-01 text-rmigray-500">
            {pathways.length} selected
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="border-t border-neutral-300 py-step-3 px-step-2 bg-neutral-100">
      {/* Below sm the actions go under the slots and wrap: in one row they
          are wider than a phone, and in the editions modal, which does not
          scroll sideways, the last of them would be cut off. */}
      <div className="flex flex-col sm:flex-row sm:items-start gap-step-2">
        {/* Pathway slots */}
        <div className="flex gap-step-2 flex-1 min-w-0">
          {SLOTS.map((slotIdx) => {
            const pathwayId = comparedPathwayIds[slotIdx];
            const pathway = pathwayId
              ? pathwayMetadata.find((p) => p.id === pathwayId)
              : undefined;

            if (pathway) {
              // The year is appended only when another edition of the same
              // pathway is in the tray, which would otherwise give two
              // identical slot labels.
              const label =
                (pathway.publication.publisher.short ??
                  pathway.publication.publisher.full) +
                ": " +
                pathway.name.full +
                editionLabelSuffix(pathway, pathways);
              return (
                <div
                  key={slotIdx}
                  className="flex items-center gap-step-1 bg-rmiblue-50 border border-rmiblue-200 rounded-md px-step-2 py-step-1 min-w-0 flex-1"
                >
                  <span className="text-label-01 text-bluespruce truncate flex-1">
                    {label}
                  </span>
                  <button
                    onClick={() => removeFromComparison(pathwayId)}
                    className="flex-shrink-0 text-rmigray-400 hover:text-rmired-500 transition-colors"
                    aria-label="Remove from comparison"
                  >
                    <X size={13} />
                  </button>
                </div>
              );
            }

            return (
              <div
                key={slotIdx}
                className="flex items-center justify-center border border-dashed border-neutral-300 rounded-md px-step-2 py-step-1 flex-1 min-h-[34px]"
              >
                <span className="text-label-01 text-rmigray-400">
                  {slotIdx < MAX_COMPARED - 1 ? "Select a pathway" : "Optional"}
                </span>
              </div>
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-step-1 flex-shrink-0">
          <button
            onClick={handleCompare}
            disabled={!canCompare}
            className={`px-step-2 py-step-1 rounded-md text-body-compact-01 transition-colors ${
              canCompare
                ? "bg-bluespruce text-white hover:bg-energy"
                : "bg-neutral-200 text-neutral-400 cursor-not-allowed"
            }`}
          >
            {canCompare ? "Compare" : "Compare (min. 2)"}
          </button>
          <button
            onClick={clearComparison}
            className="flex items-center gap-micro-2 px-step-2 py-step-1 text-label-01 text-rmigray-500 hover:text-rmired-500 border border-neutral-200 rounded-md transition-colors"
            aria-label="Clear all"
          >
            <Trash2 size={13} />
            Clear All
          </button>
          <button
            onClick={() => setExpanded(false)}
            className="px-step-2 py-step-1 text-label-01 text-rmigray-500 hover:text-rmigray-700 border border-neutral-200 rounded-md transition-colors"
          >
            Hide
          </button>
        </div>
      </div>
    </div>
  );
};

export default ComparisonRibbon;
