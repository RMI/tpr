import React, { useState, useEffect, useMemo, useRef } from "react";
import PathwayCard from "../components/PathwayCard";
import EditionsModal from "../components/EditionsModal";
import SearchSection from "../components/SearchSection";
import ComparisonRibbon from "../components/ComparisonRibbon";
import PageMeta from "../components/PageMeta";
import { pathwayMetadata } from "../data/pathwayMetadata";
import { filterPathways } from "../utils/searchUtils";
import { SearchFilters, PathwayMetadataType } from "../types";
import { useFilters } from "../context/FilterContext";
import { groupEditions, newestEdition } from "../utils/pathwayEditions";

const PathwaySearch: React.FC = () => {
  // Ref for the top section to handle scrolling
  const topSectionRef = useRef<HTMLDivElement>(null);
  // Ref for the search section to detect sticky state
  const searchSectionRef = useRef<HTMLDivElement>(null);

  // State to track if search section is sticky
  const [isSticky, setIsSticky] = useState(false);

  const { filters, setFilters, resetFilters } = useFilters();

  const [filteredPathways, setFilteredPathways] =
    useState<PathwayMetadataType[]>(pathwayMetadata);
  const [isFiltering, setIsFiltering] = useState(false);
  /** The series whose editions modal is open, or null. */
  const [openSeries, setOpenSeries] = useState<string | null>(null);

  /*
    Editions are grouped AFTER filtering, so a card stands for the newest
    edition that actually matches: filtering for Predictive shows STEPS 2024,
    because STEPS 2025 is Exploratory.

    The pill and the modal still cover the WHOLE series, which is why the full
    corpus is grouped separately here. The modal is "all editions of this
    pathway", not "all editions that match", and the ones that do not match
    are shown inactive with an explanation rather than hidden.
  */
  const allEditionsBySeries = useMemo(() => {
    const map = new Map<string, readonly PathwayMetadataType[]>();
    for (const group of groupEditions(pathwayMetadata)) {
      if (group.series !== null) map.set(group.series, group.editions);
    }
    return map;
  }, []);

  const editionGroups = useMemo(() => {
    return groupEditions(filteredPathways).map((group) => {
      const all =
        group.series === null
          ? group.editions
          : (allEditionsBySeries.get(group.series) ?? group.editions);
      const matchingIds = new Set(group.editions.map((e) => e.id));
      return {
        key: newestEdition(group).id,
        series: group.series,
        shown: newestEdition(group),
        allEditions: all,
        excludedIds: all
          .filter((edition) => !matchingIds.has(edition.id))
          .map((edition) => edition.id),
      };
    });
  }, [filteredPathways, allEditionsBySeries]);

  // Track previous filter state to detect changes
  const prevFiltersRef = useRef<SearchFilters>(filters);

  useEffect(() => {
    const applyFilters = () => {
      setIsFiltering(true);
      const result = filterPathways(pathwayMetadata, filters);
      setFilteredPathways(result);

      // Check if filters have changed meaningfully
      const hasFilterChanged =
        filters.searchTerm !== prevFiltersRef.current.searchTerm ||
        filters.pathwayType !== prevFiltersRef.current.pathwayType ||
        filters.modelYearNetzero !== prevFiltersRef.current.modelYearNetzero ||
        filters.modelTempIncrease !==
          prevFiltersRef.current.modelTempIncrease ||
        filters.geography !== prevFiltersRef.current.geography ||
        filters.sector !== prevFiltersRef.current.sector ||
        filters.metric !== prevFiltersRef.current.metric;

      // Scroll to top when filters change
      if (hasFilterChanged && topSectionRef.current) {
        window.scrollTo({
          top: topSectionRef.current.offsetTop - 20, // Slight offset for better UX
          behavior: "smooth",
        });
      }

      // Update the previous filters reference
      prevFiltersRef.current = { ...filters };

      return setTimeout(() => setIsFiltering(false), 300);
    };

    const timer = applyFilters();
    // Clear the pending timer on unmount or re-filter, so it can't call
    // setState after the component (or a test's jsdom) is gone.
    return () => clearTimeout(timer);
  }, [filters]);

  // Detect sticky state
  useEffect(() => {
    const handleScroll = () => {
      const scrollPosition = window.scrollY;
      const threshold = topSectionRef.current?.offsetTop || 0;

      // Only update if state actually changes (performance optimization)
      if (scrollPosition > threshold !== isSticky) {
        setIsSticky(scrollPosition > threshold);
      }
    };

    window.addEventListener("scroll", handleScroll);
    // Initialize on mount
    handleScroll();

    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, [isSticky]);

  const handleFilterChange = <T extends string | number>(
    key: keyof SearchFilters,
    value: T | null,
  ) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleSearch = () => {
    // Search is already applied through the useEffect
  };

  const handleClear = resetFilters;

  return (
    <div className="container mx-auto px-4 py-8 bg-gray-50">
      {/* The page's heading, for screen readers and search engines (#1209):
          the search bar below is the visible start of the page. */}
      <h1 className="sr-only">Find pathways</h1>
      <PageMeta
        title="Find pathways"
        description="Search and filter every transition pathway and scenario in the Transition Pathways Repository, and compare them side by side."
      />
      <div
        ref={searchSectionRef}
        className={`sticky rounded-lg top-(--env-banner-height) z-10 bg-gray-50 inset-x-0 transition-shadow duration-200 ${isSticky ? "shadow-md" : ""}`}
        style={{ margin: "0 calc(-50vw + 50%)" }}
      >
        <div className="container mx-auto px-4">
          <SearchSection
            filters={filters}
            pathwaysNumber={filteredPathways.length}
            onFilterChange={handleFilterChange}
            onSearch={handleSearch}
            onClear={handleClear}
          />
          <ComparisonRibbon />
        </div>
      </div>

      <div
        className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 transition-opacity duration-300 bg-gray-50 ${
          isFiltering ? "opacity-50" : "opacity-100"
        }`}
      >
        {editionGroups.map((group) => (
          <PathwayCard
            key={group.key}
            pathway={group.shown}
            searchTerm={filters.searchTerm}
            editions={group.allEditions}
            onOpenEditions={() => setOpenSeries(group.series)}
          />
        ))}
      </div>

      {/* Outside the grid: a dialog placed inside it becomes a grid item and
          leaves an empty cell in the layout. */}
      {editionGroups
        .filter((group) => group.allEditions.length > 1)
        .map((group) => (
          <EditionsModal
            key={`editions-${group.key}`}
            editions={group.allEditions}
            excludedIds={group.excludedIds}
            open={openSeries !== null && openSeries === group.series}
            onClose={() => setOpenSeries(null)}
            searchTerm={filters.searchTerm}
          />
        ))}

      {filteredPathways.length === 0 && (
        <div className="text-center py-12">
          <h3 className="text-lg font-medium text-rmigray-700 mb-2">
            No pathways found for your filter selection
          </h3>
          <p className="text-rmigray-500 mb-4">
            Try selecting more options in the filters, or clear them and start
            again.
          </p>
          <button
            onClick={handleClear}
            className="px-4 py-2 bg-energy text-white rounded-md hover:bg-energy-700 transition-colors duration-200"
          >
            Clear all filters
          </button>
        </div>
      )}
    </div>
  );
};

export default PathwaySearch;
