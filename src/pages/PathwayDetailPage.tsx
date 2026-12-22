import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link } from "react-router";
import Markdown from "../components/Markdown";
import { pathwayMetadata } from "../data/pathwayMetadata";
import { RETIRED_PATHWAYS } from "../data/retiredPathways";
import PageMeta from "../components/PageMeta";
import { pathwayPageDescription, pathwayPageName } from "../utils/seoMeta";
import { PathwayMetadataType, PathwayScopeSelection } from "../types";
import BadgeArray, { BadgeVariant } from "../components/BadgeArray";
import { Tabs, TabPanel, useActiveTab, TabDef } from "../components/Tabs";
import DataAvailabilityTable from "../components/DataAvailabilityTable";
import DependenciesTable from "../components/DependenciesTable";
import PathwayContextRibbon from "../components/PathwayContextRibbon";
import { useFilters } from "../context/FilterContext";
import { resolveInitialScope } from "../utils/scopeSeed";
import {
  flattenGeography,
  geographyKind,
  geographyLabel,
  geographyVariant,
  hasMemberList,
  normalizeGeography,
  REGION_MAPPING_DISCLAIMER,
  sortGeographiesForDetails,
} from "../utils/geographyUtils";
import { ArrowLeft, Info } from "lucide-react";
import {
  getPathwayTypeTooltip,
  getSectorTooltip,
  getMetricTooltip,
} from "../utils/tooltipUtils";
import KeyFeatures from "../components/KeyFeatures";
import SectionIntro from "../components/SectionIntro";
import DownloadDataset from "../components/DownloadDataset";
import {
  fetchTimeseriesIndex,
  datasetsForPathway,
  getTimeseriesIndex,
  summarizeSummary,
} from "../utils/timeseriesIndex";
import { ALL_AVAILABLE, scopeAvailability } from "../utils/scopeAvailability";
import PublicationBlock from "../components/PublicationBlock";
import type { TimeSeries } from "../components/PlotSelector";
import PlotGrid from "../components/PlotGrid";
import { PLOT_ORDER } from "../components/PlotPanel";
import getTemperatureColor from "../utils/getTemperatureColor";
import { extendsPastPlotYears } from "../utils/plotYears";
import TextWithTooltip from "../components/TextWithTooltip";
import RegionMembersTooltip from "../components/RegionMembersTooltip";
import {
  pathwayToolAvailability,
  sortByAvailability,
  GEOGRAPHY_AVAILABILITY_TOOLTIP,
  SECTOR_AVAILABILITY_TOOLTIP,
  METRIC_AVAILABILITY_TOOLTIP,
} from "../utils/timeseriesAvailability";

// The four tabs from Jacob's wireframe. The first is the default (see useActiveTab).
export const DETAIL_TABS: TabDef[] = [
  { id: "at-a-glance", label: "At a glance" },
  { id: "assumptions", label: "Assumptions & Dependencies" },
  { id: "timeseries", label: "Timeseries" },
  { id: "scope", label: "Scope & Granularity" },
];

const PathwayDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [pathway, setPathway] = useState<PathwayMetadataType | null>(null);
  const [loading, setLoading] = useState(true);
  const [timeseriesdata, setTimeseriesdata] = useState<TimeSeries | null>(null);
  const [activeTab, setActiveTab] = useActiveTab(DETAIL_TABS);

  /*
    The scope ribbon's selection (#872). Seeded per axis from the search filters
    the reader arrived with, and from `defaultScopeFor` for whichever axis the
    search left unset — so the page always opens on a definite scope rather than
    on an unfiltered view the ribbon does not describe.

    Held locally: browsing a pathway must never disturb the search they came
    from, so this deliberately does not write back to the shared filter state.
  */
  const { filters } = useFilters();
  const [scope, setScope] = useState<PathwayScopeSelection>({
    sector: null,
    geography: null,
  });
  const seededFor = useRef<string | null>(null);

  // Which ribbon tokens have something to show (#1017). Read synchronously
  // from the bundled index, so the ribbon and the seed agree from the first
  // render and nothing restyles once the async dataset load below finishes.
  // Key features count here because this page resolves them for the scope.
  const scopeAvail = useMemo(
    () =>
      pathway
        ? scopeAvailability(
            pathway,
            datasetsForPathway(getTimeseriesIndex(), pathway.id),
            { keyFeatures: true },
          )
        : ALL_AVAILABLE,
    [pathway],
  );

  useEffect(() => {
    // The pathway arrives after a load delay, and the legal token set does not
    // exist until it does — so seed on arrival, once per pathway.
    if (!pathway || seededFor.current === pathway.id) return;
    seededFor.current = pathway.id;
    setScope(resolveInitialScope(filters, pathway, scopeAvail));
  }, [pathway, filters, scopeAvail]);

  useEffect(() => {
    setLoading(true);
    // Simulate API call with timeout
    const timer = setTimeout(() => {
      const foundPathway = pathwayMetadata.find((s) => s.id === id) || null;
      setPathway(foundPathway);
      setLoading(false);
    }, 300);

    return () => clearTimeout(timer);
  }, [id]);

  // Timeseries index state
  const [tsIndexLoaded, setTsIndexLoaded] = useState(false);
  const [datasets, setDatasets] = useState<
    Array<{
      datasetId: string;
      label?: string;
      path: string;
      summary?: unknown;
    }>
  >([]);

  const formatTemp = (t: number | undefined | null) =>
    t == null ? null : `${t}°C`;

  useEffect(() => {
    let isMounted = true;

    const loadDatasets = async (): Promise<void> => {
      try {
        const idx = await fetchTimeseriesIndex();
        if (!isMounted) return;

        const pathwayId: string = pathway?.id ?? "";

        if (idx && pathwayId) {
          setDatasets(datasetsForPathway(idx, pathwayId));
        } else {
          setDatasets([]);
        }
        setTsIndexLoaded(true);
      } catch (err) {
        console.error("Failed to load timeseries index:", err);
      }
    };

    void loadDatasets(); // explicitly mark ignored promise to satisfy no-floating-promises
    return () => {
      isMounted = false;
    };
  }, [pathway]); // depend on the full object to avoid eslint warning

  useEffect(() => {
    if (datasets.length > 0) {
      fetch(datasets[0].path.replace(/\.csv$/, ".json"))
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
          }
          return response.json();
        })
        .then((data: TimeSeries) => setTimeseriesdata(data))
        .catch((error) => console.error("Error fetching JSON:", error));
    }
  }, [datasets]);

  const availability = useMemo(
    () => pathwayToolAvailability(datasets),
    [datasets],
  );

  const sortedGeos = useMemo(
    () =>
      sortByAvailability(
        sortGeographiesForDetails(flattenGeography(pathway?.geography)),
        (geo) => availability.hasGeography(geo),
      ),
    [pathway, availability],
  );

  const sortedSectors = useMemo(
    () =>
      sortByAvailability(pathway?.sectors ?? [], (s) =>
        availability.hasSector(s.name),
      ),
    [pathway, availability],
  );

  const sortedMetrics = useMemo(
    () =>
      sortByAvailability(pathway?.metric ?? [], (m) =>
        availability.hasMetric(m),
      ),
    [pathway, availability],
  );

  if (loading) {
    return (
      <div className="container mx-auto px-4 py-8 flex justify-center items-center min-h-[60vh]">
        {/* Keeps a title in the tab while the pathway loads. */}
        <PageMeta />
        {/* The page's heading while it loads; the pathway's own replaces it (#1209). */}
        <h1 className="sr-only">Loading pathway</h1>
        <div className="animate-pulse">
          <div className="h-8 bg-neutral-100 rounded w-96 mb-4"></div>
          <div className="h-4 bg-neutral-100 rounded w-64 mb-8"></div>
          <div className="h-32 bg-neutral-100 rounded w-full mb-4"></div>
          <div className="h-32 bg-neutral-100 rounded w-full"></div>
        </div>
      </div>
    );
  }

  if (!pathway) {
    // A removed pathway that people may still reach from old links (#1202):
    // say what happened and offer the pathways that replace it. Only offer
    // replacements this build shows; with none left, fall back to the plain
    // not-found message.
    const retired = id === undefined ? undefined : RETIRED_PATHWAYS.get(id);
    const replacements = (retired?.replacements ?? []).flatMap((rid) => {
      const p = pathwayMetadata.find((s) => s.id === rid);
      return p ? [p] : [];
    });
    const notice = replacements.length > 0 ? retired : undefined;

    return (
      <div className="container mx-auto px-4 py-8 text-center">
        {/* The host answers with status 200, so keep this out of search
            results. React hoists the tag into <head>. */}
        <meta
          name="robots"
          content="noindex"
        />
        <PageMeta
          title={notice ? notice.heading : "Pathway not found"}
          canonical={false}
        />
        {notice ? (
          <>
            <h1 className="text-2xl font-bold text-rmigray-800 mb-4">
              {notice.heading}
            </h1>
            <p className="text-rmigray-600 mb-4 max-w-2xl mx-auto">
              {notice.explanation}
            </p>
            <ul className="mb-6 space-y-2">
              {replacements.map((p) => (
                <li key={p.id}>
                  <Link
                    to={`/pathway/${encodeURIComponent(p.id)}`}
                    className="text-energy-700 underline underline-offset-2 hover:text-energy-800"
                  >
                    {p.name.full}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold text-rmigray-800 mb-4">
              Pathway Not Found
            </h1>
            <p className="text-rmigray-600 mb-6">
              The pathway you're looking for doesn't exist or has been removed.
            </p>
          </>
        )}
        <Link
          to="/pathway"
          className="inline-flex items-center px-4 py-2 bg-energy text-white rounded-md hover:bg-energy-700 transition-colors duration-200"
        >
          <ArrowLeft
            size={16}
            className="mr-2"
          />
          Back to Pathways
        </Link>
      </div>
    );
  }

  // The availability-aware Geographies / Sectors / Benchmark-Metrics panels,
  // shown on the Scope & Granularity tab beneath the Data Availability table.
  // Each is a labelled landmark so tests (and screen-reader users) can address
  // one panel rather than matching a geography label that also appears in the
  // sticky context ribbon.
  const coveragePanels = (
    <>
      <section
        aria-label="Geographies"
        className="bg-neutral-50 border border-neutral-200 rounded-lg p-4 h-full"
      >
        <h3 className="text-lg font-medium text-rmigray-800 mb-3 flex items-center gap-1.5">
          Geographies
          <TextWithTooltip
            text={
              <Info
                size={14}
                className="text-rmigray-400 cursor-help"
              />
            }
            tooltip={
              <>
                <span className="block">{GEOGRAPHY_AVAILABILITY_TOOLTIP}</span>
                <span className="mt-2 block italic">
                  {REGION_MAPPING_DISCLAIMER}
                </span>
              </>
            }
            ariaLabel="Geography availability information"
            position="right"
          />
        </h3>
        <BadgeArray
          variant={sortedGeos.map((geo): BadgeVariant => {
            const base = geographyVariant(geographyKind(geo));
            return availability.hasGeography(geo) ? base : `${base}-pub`;
          })}
          toLabel={(geo) => geographyLabel(normalizeGeography(geo))}
          tooltipGetter={(geo) =>
            hasMemberList(pathway.geography, geo) ? (
              <RegionMembersTooltip
                geography={pathway.geography}
                label={geo}
              />
            ) : undefined
          }
          visibleCount={Infinity}
        >
          {sortedGeos}
        </BadgeArray>
      </section>

      <section
        aria-label="Sectors"
        className="bg-neutral-50 border border-neutral-200 rounded-lg p-4 h-full"
      >
        <h3 className="text-lg font-medium text-rmigray-800 mb-3 flex items-center gap-1.5">
          Sectors
          <TextWithTooltip
            text={
              <Info
                size={14}
                className="text-rmigray-400 cursor-help"
              />
            }
            tooltip={SECTOR_AVAILABILITY_TOOLTIP}
            ariaLabel="Sector availability information"
            position="right"
          />
        </h3>
        <BadgeArray
          variant={sortedSectors.map((s) =>
            availability.hasSector(s.name) ? "sector" : "sector-pub",
          )}
          tooltipGetter={getSectorTooltip}
          visibleCount={Infinity}
        >
          {sortedSectors.map((s) => s.name)}
        </BadgeArray>
      </section>

      <section
        aria-label="Benchmark Metrics"
        className="bg-neutral-50 border border-neutral-200 rounded-lg p-4 h-full"
      >
        <h3 className="text-lg font-medium text-rmigray-800 mb-3 flex items-center gap-1.5">
          Benchmark Metrics
          <TextWithTooltip
            text={
              <Info
                size={14}
                className="text-rmigray-400 cursor-help"
              />
            }
            tooltip={METRIC_AVAILABILITY_TOOLTIP}
            ariaLabel="Benchmark metric availability information"
            position="right"
          />
        </h3>
        <BadgeArray
          variant={sortedMetrics.map((m) =>
            availability.hasMetric(m) ? "metric" : "metric-pub",
          )}
          tooltipGetter={getMetricTooltip}
          visibleCount={Infinity}
        >
          {sortedMetrics}
        </BadgeArray>
      </section>
    </>
  );

  /*
    v2 replaced v1's single `expertOverview` blob with `pathwayDescription` (the
    surviving prose; core drivers moved to the structured `coreDrivers` object),
    and the heading now names the field it renders — settling the open question
    #859 left about what to call it. null means no description is available.
    Lives on At a glance only; the Assumptions & Dependencies tab leads with the
    drivers instead.
  */
  const pathwayDescription = (
    <section>
      <h2 className="text-xl font-semibold text-rmigray-800 mb-3">
        Pathway Description
      </h2>
      {/*
        `max-w-none` overrides the 65ch line-length cap `prose` applies by
        default, which otherwise left most of the tab width empty and pushed
        the plots below the fold.
      */}
      <div className="prose max-w-none text-rmigray-700">
        <Markdown>{pathway.pathwayDescription ?? ""}</Markdown>
      </div>
    </section>
  );

  /*
    The same component and config render both the full driver/feature grid and
    the At-a-glance subset, so the two cannot drift apart. Both resolve each key
    feature for the ribbon's scope (#869), like the plots and tables below; an
    empty axis needs no guard, because the resolver reads it as the widest.
  */
  const assumptionsPanel = (
    <KeyFeatures
      pathway={pathway}
      scope={scope}
      coreDrivers={pathway.coreDrivers}
      title="Assumptions & Trends"
      description="The key assumptions the pathway makes to drive changes over time, and the resulting trends in the output variables. Parameters which are ‘assumptions’ in one pathway may be ‘trends’ in another, depending on the design of the pathway."
    />
  );

  const assumptionsSummary = (
    <KeyFeatures
      pathway={pathway}
      scope={scope}
      coreDrivers={pathway.coreDrivers}
      groups={["policies", "emissions", "technology"]}
      title="Assumptions & Trends Preview"
      description="A subset of the pathway assumptions, trends, and drivers. Navigate to the “Assumptions & Dependencies” tab for more details."
    />
  );

  /*
    The benchmark plots as small multiples rather than one plot behind a
    dropdown, scoped by the ribbon's selection: a null axis means no preference,
    which resolves geography to the broadest series available.
  */
  const plotsOverview = (
    <PlotGrid
      timeseriesdata={timeseriesdata}
      datasetId={datasets[0]?.datasetId}
      pathwayGeography={pathway.geography}
      requestedGeography={scope.geography}
      requestedSector={scope.sector}
      plotTypes={PLOT_ORDER.slice(0, 3)}
      title="Timeseries Preview"
      description="A subset of the key metrics for the chosen sector under this pathway. Navigate to the “Timeseries” tab for more metrics and details."
    />
  );

  const benchmarkPlots = (
    <PlotGrid
      timeseriesdata={timeseriesdata}
      datasetId={datasets[0]?.datasetId}
      pathwayGeography={pathway.geography}
      requestedGeography={scope.geography}
      requestedSector={scope.sector}
      title="Benchmark Plots"
      description="Sector-specific overview of how key metrics develop over time according to the pathway. These are the quantitative outputs of the pathway which can be used to inform corporate transition planning and assessments."
    />
  );

  const supplementalInfo = (
    <section>
      {/*
        An h2 outside the prose wrapper, matching the other tab section
        headings. It was an unstyled h4 inside the prose, which skipped two
        levels below the page's h1 and took its size from prose's defaults.
      */}
      <h2 className="text-xl font-semibold text-rmigray-800 mb-1">
        Supplemental Information
      </h2>
      <SectionIntro>
        Citations, license information, and links to original sources used to
        develop this summary. A standardized download of benchmark data can also
        be found here when data is available.
      </SectionIntro>
      <div className="prose text-rmigray-700">
        <PublicationBlock publication={pathway.publication} />

        {tsIndexLoaded && datasets.length > 0
          ? datasets.map((d, i) => {
              const label = d.label ?? d.datasetId;
              const summary = summarizeSummary(d.summary);
              return (
                <DownloadDataset
                  key={d.datasetId}
                  label={label}
                  href={d.path}
                  summary={summary}
                  // The plots draw the first dataset, so only it is known to
                  // run past them.
                  extendsPastPlots={
                    i === 0 && extendsPastPlotYears(timeseriesdata)
                  }
                />
              );
            })
          : null}
      </div>
    </section>
  );

  return (
    <div className="container mx-auto px-4 py-8">
      <PageMeta
        title={pathwayPageName(pathway)}
        description={pathwayPageDescription(pathway)}
      />
      <Link
        to="/pathway"
        className="inline-flex items-center text-rmigray-600 hover:text-energy-700 mb-6 transition-colors duration-200"
      >
        <ArrowLeft
          size={16}
          className="mr-1"
        />
        Back to pathways
      </Link>

      <div className="bg-white rounded-lg shadow-md">
        <div className="bg-bluespruce p-6 text-white rounded-t-lg">
          <h1 className="text-2xl md:text-3xl font-bold mb-2">
            {pathway.name.full +
              (pathway.name.short ? ` (${pathway.name.short})` : "")}
          </h1>

          <div className="mt-2 space-y-4">
            <p className="text-white">{pathway.description}</p>

            {/*
              Columns are 120px wide but shrink together on narrow phones
              (max-w-full + min-w-0), so labels stay above their values and the
              page doesn't scroll sideways (#1132).
            */}
            <div className="space-y-1 inline-block max-w-full">
              <div className="flex text-[10px] font-semibold text-white tracking-wider uppercase">
                <span className="w-30 min-w-0 text-center">Type</span>

                {pathway.modelYearNetzero && (
                  <span className="w-30 min-w-0 text-center">Net zero by</span>
                )}

                {typeof pathway.modelTempIncrease === "number" && (
                  <span className="w-30 min-w-0 text-center">
                    Warming by 2100
                  </span>
                )}
              </div>

              <div className="flex overflow-hidden rounded-full bg-neutral-100/90 text-sm font-medium text-rmigray-800 shadow-sm">
                <span
                  className="w-30 min-w-0 px-2 sm:px-3 py-1 text-center"
                  title={getPathwayTypeTooltip(pathway.pathwayType)}
                >
                  {pathway.pathwayType}
                </span>

                {pathway.modelYearNetzero && (
                  <span className="w-30 min-w-0 px-2 sm:px-3 py-1 border-l bg-rmiblue-100 border-white/60 text-center">
                    {pathway.modelYearNetzero}
                  </span>
                )}

                {typeof pathway.modelTempIncrease === "number" && (
                  <span
                    className={
                      "w-30 min-w-0 px-2 sm:px-3 py-1 border-l border-white/60 text-center " +
                      getTemperatureColor(pathway.modelTempIncrease)
                    }
                  >
                    {formatTemp(pathway.modelTempIncrease)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between text-xs sm:text-sm text-white gap-1">
              <p className="sm:max-w-[60%]">
                <span className="font-semibold">Publisher:</span>{" "}
                {pathway.publication.publisher.full}
              </p>
              <p className="sm:text-right">
                <span className="font-semibold">Published:</span>{" "}
                {pathway.publication.year}
              </p>
            </div>
          </div>
        </div>

        {/*
          The sector/geography context and the tab list stay in view as the page
          scrolls, and the title header collapses into a slim bar behind them.
          The card above deliberately has no `overflow-hidden`, which is what
          lets this stick at all.
        */}
        <PathwayContextRibbon
          pathway={pathway}
          scope={scope}
          onScopeChange={setScope}
          availability={scopeAvail}
        >
          <Tabs
            tabs={DETAIL_TABS}
            activeId={activeTab}
            onChange={setActiveTab}
            label="Pathway detail sections"
            idBase="pathway"
            className="px-6 pt-2"
          />
        </PathwayContextRibbon>

        <div className="p-6">
          <TabPanel
            id="at-a-glance"
            activeId={activeTab}
            idBase="pathway"
          >
            <div className="space-y-8">
              {pathwayDescription}
              {plotsOverview}
              {assumptionsSummary}
            </div>
          </TabPanel>

          <TabPanel
            id="assumptions"
            activeId={activeTab}
            idBase="pathway"
          >
            <div className="space-y-6">
              {assumptionsPanel}
              <section>
                <h2 className="text-xl font-semibold text-rmigray-800 mb-1">
                  Dependencies
                </h2>
                <SectionIntro>
                  Dependencies are factors in the broader environment necessary
                  for a pathway to become a reality. These can be bottlenecks
                  that prevent technologies scaling or enabling factors that
                  facilitate technological change. These may be explicitly
                  modeled in a pathway, or implicit based on related
                  assumptions.
                </SectionIntro>
                <DependenciesTable
                  dependencies={pathway.dependencies}
                  sector={scope.sector}
                />
              </section>
            </div>
          </TabPanel>

          <TabPanel
            id="timeseries"
            activeId={activeTab}
            idBase="pathway"
          >
            <div className="space-y-8">{benchmarkPlots}</div>
          </TabPanel>

          <TabPanel
            id="scope"
            activeId={activeTab}
            idBase="pathway"
          >
            <div className="space-y-8">
              <section>
                <h2 className="text-xl font-semibold text-rmigray-800 mb-1">
                  Data Availability
                </h2>
                <SectionIntro>
                  Overview of availability, coverage, granularity, format, and
                  limitations of timeseries and related data in the underlying
                  resources for the pathway.
                </SectionIntro>
                <DataAvailabilityTable
                  dataAvailability={pathway.dataAvailability}
                  scope={scope}
                  pathwayGeography={pathway.geography}
                />
              </section>
              <section>
                <h2 className="text-xl font-semibold text-rmigray-800 mb-1">
                  Coverage
                </h2>
                <SectionIntro>
                  Pathway level coverage of geographies, sectors, and metrics.
                </SectionIntro>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {coveragePanels}
                </div>
              </section>
            </div>
          </TabPanel>

          {/*
            Outside the panels, so the citation and source links sit under
            whichever tab is open and are in the page once, on first load.
          */}
          <div className="mt-8">{supplementalInfo}</div>
        </div>
      </div>
    </div>
  );
};

export default PathwayDetailPage;
