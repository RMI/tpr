import React, { useRef } from "react";
import clsx from "clsx";
import { useUrlParamState } from "../hooks/useUrlParamState";

export interface TabDef {
  /** Stable id used in the URL (`?tab=<id>`) and for aria wiring. */
  id: string;
  /** Human-readable label shown in the tab. */
  label: string;
}

/**
 * Active-tab state, backed by the `?tab=` query param so a tab is deep-linkable
 * and shareable and survives reload/back — matching the repo's existing
 * shareable-state convention (ComparisonPage uses `?ids=`).
 *
 * The URL mechanism itself now lives in `useUrlParamState`, which the comparison
 * page's scope axes share. This stays as the tab-shaped wrapper: the first tab is
 * the default, an absent or unrecognized `?tab=` resolves to it, and selecting it
 * clears the param.
 */
export function useActiveTab(
  tabs: TabDef[],
  paramName = "tab",
): [string, (id: string) => void] {
  const defaultId = tabs[0]?.id ?? "";
  const [value, setValue] = useUrlParamState({
    param: paramName,
    options: tabs.map((t) => t.id),
    defaultValue: defaultId,
  });

  // A tab id is always a string: `defaultValue` is non-null, so the hook can
  // only return null when `tabs` is empty, where "" is the right answer anyway.
  return [value ?? defaultId, setValue];
}

interface TabsProps {
  tabs: TabDef[];
  activeId: string;
  onChange: (id: string) => void;
  /** Accessible name for the tablist. */
  label: string;
  /** Namespace for the generated tab/panel ids; must match the TabPanel's. */
  idBase?: string;
  className?: string;
}

/**
 * An accessible tablist following the WAI-ARIA tabs pattern: roving tabindex
 * (only the active tab is in the tab order) and Left/Right/Home/End move between
 * tabs. Pair with {@link TabPanel} using the same `idBase`.
 */
export const Tabs: React.FC<TabsProps> = ({
  tabs,
  activeId,
  onChange,
  label,
  idBase = "tab",
  className,
}) => {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const focusTab = (id: string): void => {
    onChange(id);
    // Move focus so keyboard arrow-nav follows the selection (roving tabindex).
    tabRefs.current[id]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const idx = tabs.findIndex((t) => t.id === activeId);
    if (idx === -1) return;
    let nextIdx: number | null = null;
    switch (e.key) {
      case "ArrowRight":
        nextIdx = (idx + 1) % tabs.length;
        break;
      case "ArrowLeft":
        nextIdx = (idx - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        nextIdx = 0;
        break;
      case "End":
        nextIdx = tabs.length - 1;
        break;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      focusTab(tabs[nextIdx].id);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={clsx("flex flex-wrap gap-x-micro-2 -mb-px", className)}
    >
      {tabs.map((t) => {
        const selected = t.id === activeId;
        return (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${idBase}-${t.id}`}
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${t.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={clsx(
              "px-step-3 py-step-2 text-body-compact-01 border-b-2 rounded-t-md cursor-pointer transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-energy focus-visible:ring-offset-1",
              selected
                ? "font-medium border-bluespruce text-bluespruce"
                : "border-transparent text-rmigray-600 hover:text-bluespruce hover:border-neutral-300 hover:bg-neutral-50",
            )}
          >
            <span className="inline-flex flex-col">
              {t.label}
              {/* Reserves the selected (medium) width, so selecting a tab doesn't
                  nudge the tabs after it sideways. */}
              <span
                aria-hidden="true"
                className="invisible h-0 overflow-hidden font-medium"
              >
                {t.label}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};

interface TabPanelProps {
  /** Which tab this panel belongs to. */
  id: string;
  /** The currently active tab id. */
  activeId: string;
  /** Must match the Tabs `idBase`. */
  idBase?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * The panel for one tab. Every panel's content stays in the DOM and inactive
 * panels are only `hidden`, so search engines and AI tools that render the page
 * see the text of every tab on first load, not just the active one.
 */
export const TabPanel: React.FC<TabPanelProps> = ({
  id,
  activeId,
  idBase = "tab",
  className,
  children,
}) => {
  const selected = id === activeId;
  // No tabindex on the panel: the WAI-ARIA tabs pattern only makes the panel
  // focusable when it has no focusable children, and these panels always contain
  // focusable content (links, tooltips, selects). A tabindex here would also make
  // the panel the nearest `[tabindex]` ancestor of every badge, which the page
  // tests use to detect a badge's own tooltip trigger.
  return (
    <div
      role="tabpanel"
      id={`${idBase}-panel-${id}`}
      aria-labelledby={`${idBase}-${id}`}
      hidden={!selected}
      className={className}
    >
      {children}
    </div>
  );
};

export default Tabs;
