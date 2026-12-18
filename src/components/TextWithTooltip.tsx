import React, { useId, useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface TextWithTooltipProps {
  text: React.ReactNode;
  tooltip: React.ReactNode;
  ariaLabel?: string;
  className?: string;
  position?: "right" | "top" | "bottom" | "left";
  /**
   * What the trigger element is. Defaults to a `span` with `tabIndex={0}`.
   *
   * Use `"button"` when the tooltipped thing is also a control. Wrapping this
   * component in a `<button>` instead is not an option: a button may contain no
   * descendant with `tabindex`, so the markup would be invalid, it would offer
   * two tab stops, and the blur-on-click below would fight the click handler.
   */
  as?: "span" | "button";
  /** Forwarded to the trigger when `as="button"` (e.g. `aria-pressed`, `onClick`). */
  buttonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  /**
   * A ref the caller also needs on the trigger, merged with this component's
   * own. A dropdown whose trigger carries a tooltip needs this: `useDropdown`
   * reads its `triggerRef` to ignore clicks on the trigger and to return focus
   * there on close, and the trigger is this component's element.
   */
  triggerRef?: React.Ref<HTMLElement>;
  /**
   * Keep the tooltip hidden. Hides it immediately if it is showing, and it only
   * returns on a fresh hover or focus after this goes back to false, rather
   * than popping back the moment the flag clears. Used while a dropdown's list
   * is open, so the tooltip does not cover the list it describes.
   */
  suppressed?: boolean;
}

// Arrow component that uses Tailwind classes
const TooltipArrow = ({
  position,
}: {
  position: "right" | "top" | "bottom" | "left";
}) => {
  let positionClasses = "";
  let borderClasses = "";

  switch (position) {
    case "right":
      positionClasses = "top-1/2 -left-2 transform -translate-y-1/2";
      borderClasses = "border-r-rmigray-100";
      break;
    case "left":
      positionClasses = "top-1/2 -right-2 transform -translate-y-1/2";
      borderClasses = "border-l-rmigray-100";
      break;
    case "top":
      positionClasses = "-bottom-2 left-1/2 transform -translate-x-1/2";
      borderClasses = "border-t-rmigray-100";
      break;
    case "bottom":
      positionClasses = "-top-2 left-1/2 transform -translate-x-1/2";
      borderClasses = "border-b-rmigray-100";
      break;
  }

  return (
    <div
      className={`absolute border-4 opacity-95 border-transparent ${positionClasses} ${borderClasses}`}
      aria-hidden="true"
    />
  );
};

const TextWithTooltip: React.FC<TextWithTooltipProps> = ({
  text,
  tooltip,
  ariaLabel,
  className = "",
  position = "right",
  as = "span",
  buttonProps,
  triggerRef: externalRef,
  suppressed = false,
}) => {
  // Generate a unique ID for this tooltip instance
  const tooltipId = useId();
  // HTMLElement, not HTMLSpanElement: the trigger may be a button. Every
  // listener below is attached imperatively to this node, so they are agnostic.
  const triggerRef = useRef<HTMLElement | null>(null);
  const setTriggerRef = (el: HTMLElement | null): void => {
    triggerRef.current = el;
    if (typeof externalRef === "function") externalRef(el);
    else if (externalRef) externalRef.current = el;
  };
  const [tooltipPosition, setTooltipPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [isVisible, setIsVisible] = useState(false);

  // Suppressing clears the visible state rather than masking it, so the
  // tooltip waits for a new hover or focus instead of reappearing when the
  // flag drops.
  useEffect(() => {
    if (suppressed) setIsVisible(false);
  }, [suppressed]);
  const showing = isVisible && !suppressed;

  // Handle click to blur (remove focus) from tooltip trigger
  const handleClick = (e: React.MouseEvent<HTMLElement>) => {
    e.currentTarget.blur();
  };

  const { onKeyDown: callerOnKeyDown, ...buttonPropsRest } = buttonProps ?? {};

  // Handle keydown to allow dismissing tooltip with Escape key
  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.currentTarget.blur();
      setIsVisible(false);
    }
  };

  // Update tooltip position based on trigger position
  const updatePosition = React.useCallback(() => {
    if (!triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const scrollY =
      window.scrollY ||
      window.pageYOffset ||
      document.documentElement.scrollTop;
    const scrollX =
      window.scrollX ||
      window.pageXOffset ||
      document.documentElement.scrollLeft;

    // Calculate position based on trigger element and desired position
    let top = 0;
    let left = 0;

    switch (position) {
      case "right":
        top = rect.top + scrollY + rect.height / 2;
        left = rect.right + scrollX;
        break;
      case "left":
        top = rect.top + scrollY + rect.height / 2;
        left = rect.left + scrollX;
        break;
      case "top":
        top = rect.top + scrollY;
        left = rect.left + scrollX + rect.width / 2;
        break;
      case "bottom":
        top = rect.bottom + scrollY;
        left = rect.left + scrollX + rect.width / 2;
        break;
      default:
        top = rect.top + scrollY + rect.height / 2;
        left = rect.right + scrollX;
    }
    setTooltipPosition({ top, left });
  }, [position]);

  // Add an effect to calculate initial position after mount
  useEffect(() => {
    if (triggerRef.current) {
      updatePosition();
    }
  }, [updatePosition]);

  // Add event handlers
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const handleMouseEnter = () => {
      updatePosition();
      setIsVisible(true);
    };

    const handleMouseLeave = () => {
      setIsVisible(false);
    };

    const handleFocus = () => {
      updatePosition();
      setIsVisible(true);
    };

    const handleBlur = () => {
      setIsVisible(false);
    };

    trigger.addEventListener("mouseenter", handleMouseEnter);
    trigger.addEventListener("mouseleave", handleMouseLeave);
    trigger.addEventListener("focus", handleFocus);
    trigger.addEventListener("blur", handleBlur);

    // Update position on window resize
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition);

    // Cleanup event listeners on unmount
    return () => {
      trigger.removeEventListener("mouseenter", handleMouseEnter);
      trigger.removeEventListener("mouseleave", handleMouseLeave);
      trigger.removeEventListener("focus", handleFocus);
      trigger.removeEventListener("blur", handleBlur);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition);
    };
  }, [updatePosition]);

  // Get tooltip CSS classes based on position
  const getTooltipTransformClass = () => {
    switch (position) {
      case "right":
        return "transform -translate-y-1/2";
      case "left":
        return "transform -translate-y-1/2 -translate-x-full";
      case "top":
        return "transform -translate-y-full -translate-x-1/2";
      case "bottom":
        return "transform -translate-x-1/2";
      default:
        return "transform -translate-y-1/2";
    }
  };

  // Calculate tooltip container styles
  const getTooltipStyles = () => {
    // Default position if tooltipPosition is null
    if (!tooltipPosition) {
      return {
        position: "absolute",
        top: 0,
        left: 0,
        opacity: 0,
        visibility: "hidden",
      } as React.CSSProperties;
    }

    return {
      position: "absolute",
      top: tooltipPosition.top,
      left: tooltipPosition.left,
      zIndex: 9999,
      opacity: showing ? 1 : 0,
      visibility: showing ? "visible" : "hidden",
      transition: "opacity 200ms ease-in-out, visibility 200ms ease-in-out",
      pointerEvents: "none",
    } as React.CSSProperties;
  };

  return (
    <>
      {as === "button" ? (
        <button
          type="button"
          ref={setTriggerRef}
          className={`relative inline-block cursor-pointer ${className}`}
          aria-label={ariaLabel}
          // No blur-on-click here: the click is the control's actual action, and
          // blurring would also dismiss the tooltip the reader just opened.
          aria-describedby={showing ? tooltipId : undefined}
          {...buttonPropsRest}
          // After the spread, and composed rather than replaced: a caller's own
          // onKeyDown used to override this one and take Escape-to-dismiss with
          // it.
          onKeyDown={(e) => {
            handleKeyDown(e);
            callerOnKeyDown?.(e);
          }}
        >
          {text}
        </button>
      ) : (
        <span
          ref={setTriggerRef}
          className={`relative inline-block cursor-help ${className}`}
          tabIndex={0}
          aria-label={ariaLabel}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          aria-describedby={showing ? tooltipId : undefined}
        >
          {text}
        </span>
      )}

      {showing &&
        tooltipPosition &&
        createPortal(
          <div
            style={getTooltipStyles()}
            className={getTooltipTransformClass()}
          >
            <div
              className="bg-white text-rmigray-500 text-helper-text-01 rounded shadow-lg max-w-xs border border-rmigray-100 px-step-2 py-step-1 relative opacity-95"
              id={tooltipId}
              role="tooltip"
            >
              {tooltip}
              <TooltipArrow position={position} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

export default TextWithTooltip;
