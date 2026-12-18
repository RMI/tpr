import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Badge, { BadgeMaybeAbsent } from "./Badge";
import TextWithTooltip from "./TextWithTooltip";

/**
 * Safety margin for the "+N more" chip: it only counts as fitting on the last
 * row when it fits with at least this many pixels to spare.
 */
const FIT_MARGIN_PX = 1;

/** The badge variants, exported so callers can annotate a computed variant list. */
export type BadgeVariant = React.ComponentProps<typeof Badge>["variant"];
type Variant = BadgeVariant;
type Scalar = string | number;

export type BadgeArrayProps<T extends string | number> = Omit<
  React.ComponentProps<typeof BadgeMaybeAbsent>,
  "tooltip" | "children" | "variant" | "toLabel" | "renderLabel"
> & {
  /** Provide an array of scalar-ish values as children: {['A', 'B', null, 42]} */
  children: Array<T | null | undefined>;
  /** Single variant for all badges or an array with the same length as children */
  variant?: Variant | Variant[];
  /** Legacy override: if provided, skips auto-fit and shows exactly this many items. */
  visibleCount?: number;
  /** Provide original item for tooltip content; still receives the raw item. */
  tooltipGetter?: (item: T) => React.ReactNode;
  /**
   * Optionally map each raw item to a display label. Returns a string because
   * the label is handed to BadgeMaybeAbsent, which renders it into a Badge
   * (whose children are scalar) and may pass it through `renderLabel`.
   */
  toLabel?: (item: T | null | undefined) => string;
  /** Optionally post-process a mapped label (e.g., highlight). */
  renderLabel?: (label: React.ReactNode) => React.ReactNode;
  /** Max rows to display before collapsing into “+N more”. Use Infinity for unlimited rows. Default: 1. */
  maxRows?: number;
  /**
   * Show every item, with no “+N more”, while `maxRows` stays the limit the
   * list collapses back to — so `onOverflowChange` keeps measuring against it.
   */
  expanded?: boolean;
  /**
   * Reports whether the full list needs more than `maxRows` rows, i.e. whether
   * collapsing hides anything. Called during layout and only on change, so a
   * control that depends on it never flashes. Not called for unlimited rows.
   */
  onOverflowChange?: (overflows: boolean) => void;
  /**
   * Turns the badges into single-select toggles. Pass `onSelect` to opt in;
   * `selected` marks which item reads as pressed. Without `onSelect` the markup
   * is unchanged, so existing callers are unaffected.
   */
  selected?: T | null;
  /** Receives the clicked item, or null when it was already selected. */
  onSelect?: (next: T | null) => void;
  /**
   * With `onSelect`, which items can be picked. The others render as plain
   * badges, not buttons, with their tooltip intact. Default: all.
   */
  isSelectable?: (item: T) => boolean;
};

export default function BadgeArray<T extends Scalar = Scalar>({
  children,
  variant,
  visibleCount,
  tooltipGetter,
  toLabel,
  renderLabel,
  maxRows = 1,
  expanded = false,
  onOverflowChange,
  selected,
  onSelect,
  isSelectable,
  className,
  ...rest
}: BadgeArrayProps<T>) {
  // Memoize to keep stable reference across renders and satisfy hooks deps.
  const arr: ReadonlyArray<T | null | undefined> = useMemo(
    () => (Array.isArray(children) ? children : [children]),
    [children],
  );

  // Runtime guard: only scalars/nullish are allowed
  const badIdx = arr.findIndex(
    (v) => v != null && typeof v !== "string" && typeof v !== "number",
  );
  if (badIdx !== -1 && !toLabel) {
    throw new Error(
      "BadgeArray: children must be string | number | null | undefined",
    );
  }

  let variants: Variant[];
  if (Array.isArray(variant)) {
    if (variant.length !== arr.length) {
      throw new Error(
        "BadgeArray: when 'variant' is an array, its length must match children length",
      );
    }
    variants = variant;
  } else {
    variants = arr.map(() => variant);
  }

  // --- Measurement refs/state
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const moreMeasureRef = useRef<HTMLSpanElement | null>(null);
  const [autoVisible, setAutoVisible] = useState<number | null>(null);
  // New items invalidate the measured count: a longer list would otherwise be
  // squeezed into the count that suited the old one, its extra items left
  // behind "+N more" with no overflow reported (#1026). Resetting during render
  // makes the next pass render — and measure — the full list.
  const itemsKey = arr.map(String).join("\u0000");
  const [measuredItemsKey, setMeasuredItemsKey] = useState(itemsKey);
  if (measuredItemsKey !== itemsKey) {
    setMeasuredItemsKey(itemsKey);
    setAutoVisible(null);
  }
  // When true, render all badges for one frame to measure expansion capacity
  const [renderAllOnce, setRenderAllOnce] = useState(false);
  // bump this to force recomputation on resize/font load
  const [measureSeq, setMeasureSeq] = useState(0);

  // Overflow reporting goes through refs so the layout effect can call the
  // latest callback without re-running whenever a caller passes a new one.
  const onOverflowChangeRef = useRef(onOverflowChange);
  onOverflowChangeRef.current = onOverflowChange;
  const reportedOverflowRef = useRef<boolean | null>(null);
  const reportOverflowRef = useRef((overflows: boolean) => {
    if (reportedOverflowRef.current === overflows) return;
    reportedOverflowRef.current = overflows;
    onOverflowChangeRef.current?.(overflows);
  });

  // keep refs array in sync with children length
  itemRefs.current = useMemo(
    () => new Array<HTMLSpanElement | null>(arr.length).fill(null),
    [arr.length],
  );

  // Helper: group elements into rows using their offsetTop
  function groupIntoRows(els: HTMLElement[]): HTMLElement[][] {
    const rows: HTMLElement[][] = [];
    const tops: number[] = [];
    for (const el of els) {
      const top = el.offsetTop;
      let rowIdx = tops.findIndex((t) => t === top);
      if (rowIdx === -1) {
        tops.push(top);
        tops.sort((a, b) => a - b);
        rowIdx = tops.findIndex((t) => t === top);
      }
      (rows[rowIdx] ||= []).push(el);
    }
    return rows;
  }

  // Compute how many badges to keep using natural wrapping, and make the token fit on the last allowed row
  useLayoutEffect(() => {
    // Legacy path: visibleCount explicitly provided
    if (typeof visibleCount === "number") {
      setAutoVisible(null);
      return;
    }
    const container = containerRef.current;
    if (!container || arr.length === 0) {
      setAutoVisible(0);
      reportOverflowRef.current(false);
      return;
    }
    // Unlimited rows → show all, no token
    if (!Number.isFinite(maxRows)) {
      setAutoVisible(arr.length);
      return;
    }

    const wrappers = itemRefs.current.filter(Boolean) as HTMLElement[];
    if (wrappers.length === 0) return;

    // Let the browser lay everything out; then read rows.
    const rows = groupIntoRows(wrappers);
    const allowed = Math.max(1, Math.floor(maxRows));
    const cRect = container.getBoundingClientRect();
    const containerWidth = cRect.width || container.clientWidth || 0;

    // Expanded: everything is rendered, so the rows say whether collapsing
    // would hide anything.
    if (expanded) {
      reportOverflowRef.current(rows.length > allowed);
      setAutoVisible(arr.length);
      if (renderAllOnce) setRenderAllOnce(false);
      return;
    }

    // If everything is within allowed rows:
    if (rows.length <= allowed) {
      // Expand to all only if we measured the full list OR we explicitly rendered all for this pass.
      if (wrappers.length === arr.length || renderAllOnce) {
        setAutoVisible(arr.length);
        reportOverflowRef.current(false);
      }
      // Clear the one-shot flag if it was set.
      if (renderAllOnce) setRenderAllOnce(false);
      return;
    }

    // Keep all items in rows before the last allowed row
    const keptBeforeLast = rows.slice(0, allowed - 1).flat().length;

    // Work within the last allowed row: trim from the end until "+N more" fits.
    let keep = keptBeforeLast + rows[allowed - 1].length;
    let overflow = arr.length - keep;

    const measureMore = (n: number) => {
      if (!moreMeasureRef.current) return 0;
      moreMeasureRef.current.textContent = `+${n} more`;
      // The fractional width, not offsetWidth: offsetWidth rounds to whole
      // pixels, and label-01's letter spacing gives the chip fractional
      // widths, so a rounded-down width could pass a chip that then wraps
      // onto an extra row and makes the card taller.
      return moreMeasureRef.current.getBoundingClientRect().width || 0;
    };

    while (keep > keptBeforeLast) {
      const lastEl = wrappers[keep - 1];
      if (!lastEl) break; // type-safe guard instead of non-null assertion
      const r = lastEl.getBoundingClientRect();
      // measure against container's left to stay in same coord space
      const rightEdge = r.right - cRect.left;
      const tokenWidth = measureMore(overflow);
      // keep token on same row; no extra margins; prevent wrapping. The chip
      // only counts as fitting with at least FIT_MARGIN_PX to spare, so
      // sub-pixel rounding in layout can't wrap it.
      if (rightEdge + tokenWidth + FIT_MARGIN_PX <= containerWidth) break;
      keep -= 1;
      overflow += 1;
    }

    setAutoVisible(Math.max(1, keep));
    reportOverflowRef.current(true);
    if (renderAllOnce) setRenderAllOnce(false);
  }, [arr, visibleCount, maxRows, expanded, measureSeq, renderAllOnce]);

  // Recompute on container resize and when fonts finish loading (labels can change width)
  useEffect(() => {
    if (typeof visibleCount === "number") return;
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      // On any size change, render all items for one frame so we can expand if needed.
      requestAnimationFrame(() => {
        setRenderAllOnce(true);
        setMeasureSeq((n) => n + 1);
      });
    });
    ro.observe(el);
    let cancelled = false;
    const fontsReady: Promise<void> | undefined = document.fonts?.ready;
    if (fontsReady) {
      void fontsReady.then(() => {
        if (!cancelled) {
          requestAnimationFrame(() => {
            setRenderAllOnce(true);
            setMeasureSeq((n) => n + 1);
          });
        }
      });
    }
    // Also handle window resizes affecting ancestor width (optional but helpful)
    const onWin = () => {
      setRenderAllOnce(true);
      setMeasureSeq((n) => n + 1);
    };
    window.addEventListener("resize", onWin);
    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener("resize", onWin);
    };
  }, [visibleCount]);

  const finalVisible =
    typeof visibleCount === "number"
      ? visibleCount
      : expanded || renderAllOnce
        ? arr.length // expanded, or temporarily all to measure expansion capacity
        : (autoVisible ?? arr.length);
  const showMore =
    finalVisible < arr.length && Number.isFinite(maxRows) && finalVisible >= 0;

  return (
    <div
      ref={containerRef}
      className="flex flex-wrap"
    >
      {/* Hidden, dynamic measurer for the "+N more" token */}
      <span
        ref={moreMeasureRef}
        aria-hidden="true"
        className="invisible absolute whitespace-nowrap text-label-01"
      >
        +0 more
      </span>
      {arr.slice(0, finalVisible).map((value, idx) => {
        const isSelected =
          onSelect != null && value != null && value === selected;
        const selectable =
          onSelect != null &&
          (value == null || (isSelectable?.(value) ?? true));
        // Ring and weight, never colour: colour already encodes the badge's
        // variant (a geography's kind, say), so reusing it for selection would
        // overload one channel with two meanings.
        const itemClassName = [
          className,
          isSelected
            ? "ring-2 ring-bluespruce ring-offset-1 ring-offset-white font-medium"
            : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <span
            // Keyed by value, not index: the caller may reorder (the scope
            // ribbon pins the selected token first), and index keys would make
            // React rewrite existing nodes in place, silently moving focus to a
            // different token.
            key={value == null ? `__empty-${idx}` : String(value)}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            className="inline-block"
          >
            <BadgeMaybeAbsent
              variant={variants[idx]}
              tooltip={tooltipGetter?.(value as T)}
              toLabel={toLabel}
              renderLabel={renderLabel}
              className={itemClassName || undefined}
              buttonProps={
                selectable && onSelect
                  ? {
                      "aria-pressed": isSelected,
                      "onClick": () =>
                        onSelect(isSelected ? null : (value as T)),
                    }
                  : undefined
              }
              {...rest}
            >
              {value}
            </BadgeMaybeAbsent>
          </span>
        );
      })}
      {showMore && (
        <TextWithTooltip
          text={
            <span className="text-label-01 text-rmigray-500 self-center whitespace-nowrap">
              +{arr.length - finalVisible} more
            </span>
          }
          tooltip={
            <span>
              {arr.slice(finalVisible).map((value, idx) => (
                <React.Fragment key={idx}>
                  {idx > 0 && ", "}
                  {/* The same label the visible badges show: a country
                      code reads as its name here too. */}
                  <span className="whitespace-nowrap">
                    {toLabel ? toLabel(value) : value}
                  </span>
                </React.Fragment>
              ))}
            </span>
          }
        />
      )}
    </div>
  );
}
