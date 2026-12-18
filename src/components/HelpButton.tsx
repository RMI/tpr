import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ArrowLeft, ChevronRight, CircleHelp, X } from "lucide-react";
import { useDropdown } from "../hooks/useDropdown";
import {
  GENERAL_HELP_LINKS,
  getHelpGroups,
  type HelpGroup,
} from "../content/helpContent";

const ICON_BUTTON_CLASS =
  "p-step-1 rounded-md text-rmigray-500 hover:bg-neutral-100 hover:text-rmigray-800 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bluespruce";

const LINK_CLASS =
  "text-energy-700 underline underline-offset-2 hover:text-energy-800";

/**
 * Set once the reader first opens help. Kept in localStorage, not
 * sessionStorage, so a returning reader isn't nudged again.
 */
const HELP_SEEN_KEY = "help-seen";

function readHelpSeen(): boolean {
  try {
    return localStorage.getItem(HELP_SEEN_KEY) === "true";
  } catch {
    // Storage unavailable: count help as seen. Otherwise the button would
    // pulse on every page, since we could never remember it was opened.
    return true;
  }
}

function markHelpSeen() {
  try {
    localStorage.setItem(HELP_SEEN_KEY, "true");
  } catch {
    /* non-critical: localStorage unavailable */
  }
}

const HelpPanel: React.FC<{
  groups: HelpGroup[];
  /** Whether the reader has opened help before; if not, the button pulses. */
  seen: boolean;
  onFirstOpen: () => void;
}> = ({ groups, seen, onFirstOpen }) => {
  const { open, triggerRef, menuRef, toggle, close } =
    useDropdown<HTMLButtonElement>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const selected = selectedId
    ? groups.flatMap((g) => g.topics).find((t) => t.id === selectedId)
    : undefined;

  // Move focus to the heading whenever the panel opens or switches screens,
  // so a keyboard or screen reader user lands on the new content rather than
  // on a button that no longer exists (the question they picked, or Back).
  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open, selectedId]);

  const onTriggerClick = () => {
    // Every open starts on the list of questions.
    setSelectedId(null);
    toggle();
    if (!seen) onFirstOpen();
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-step-1">
      {open && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label="Help"
          className="flex max-h-[70vh] w-[min(22rem,calc(100vw-2rem))] flex-col rounded-md border border-gray-200 bg-white shadow-lg"
        >
          <div className="flex items-start gap-micro-2 border-b border-gray-200 px-step-2 py-step-1">
            {selected && (
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Back to questions"
                className={ICON_BUTTON_CLASS}
              >
                <ArrowLeft
                  size={18}
                  aria-hidden="true"
                />
              </button>
            )}
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="flex-1 self-center py-micro-2 text-base font-semibold text-rmigray-800 focus:outline-none"
            >
              {selected ? selected.question : "How can we help?"}
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Close help"
              className={ICON_BUTTON_CLASS}
            >
              <X
                size={18}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-step-2 py-step-2">
            {selected ? (
              <>
                <p className="text-sm leading-6 text-rmigray-700">
                  {selected.answer}
                </p>
                {selected.readMore && (
                  <p className="mt-step-2 text-sm font-semibold">
                    <Link
                      to={selected.readMore.to}
                      onClick={close}
                      className={LINK_CLASS}
                    >
                      Read more: {selected.readMore.label}
                    </Link>
                  </p>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-step-3">
                {groups.map((group) => (
                  <section key={group.label}>
                    <h3 className="px-step-1 text-xs font-semibold uppercase tracking-wide text-rmigray-500">
                      {group.label}
                    </h3>
                    <ul className="mt-micro-2">
                      {group.topics.map((topic) => (
                        <li key={topic.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(topic.id)}
                            className="flex w-full items-center justify-between gap-step-1 rounded-md px-step-1 py-step-1 text-left text-sm text-rmigray-800 hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bluespruce"
                          >
                            <span>{topic.question}</span>
                            <ChevronRight
                              size={16}
                              aria-hidden="true"
                              className="flex-shrink-0 text-rmigray-500"
                            />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>

          <nav
            aria-label="Documentation"
            className="border-t border-gray-200 px-step-2 py-step-1 text-xs text-rmigray-600"
          >
            <span className="mr-step-1">More help:</span>
            <ul className="inline">
              {GENERAL_HELP_LINKS.map((link, i) => (
                <li
                  key={link.to}
                  className="inline"
                >
                  {i > 0 && <span aria-hidden="true"> · </span>}
                  <Link
                    to={link.to}
                    onClick={close}
                    className={LINK_CLASS}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}

      <button
        ref={triggerRef}
        type="button"
        onClick={onTriggerClick}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative inline-flex items-center gap-step-1 rounded-full bg-bluespruce px-step-4 py-step-2 text-base font-semibold text-white shadow-lg ring-2 ring-white hover:bg-energy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-energy-400 focus-visible:ring-offset-2"
      >
        {/* Until the reader first opens help, a halo pulses a few times on
            each page to draw the eye. See .help-pulse in index.css. */}
        {!seen && (
          <span
            data-testid="help-pulse"
            aria-hidden="true"
            className="help-pulse pointer-events-none absolute inset-0 rounded-full"
          />
        )}
        <CircleHelp
          size={20}
          aria-hidden="true"
        />
        Help
      </button>
    </div>
  );
};

/**
 * A floating Help button on the Card, Detail and Comparison views (#906). It
 * opens a small panel of questions that fit the current view (and, on the
 * Detail view, the active tab), each with a short answer and a link to the
 * docs. Renders nothing on other pages.
 */
const HelpButton: React.FC = () => {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const tab = searchParams.get("tab");
  const groups = getHelpGroups(pathname, tab);
  // Held here rather than in HelpPanel, which remounts on every page change:
  // if storage rejects the write, help still counts as seen for the rest of
  // the visit instead of pulsing again on the next page.
  const [seen, setSeen] = useState(readHelpSeen);
  const onFirstOpen = () => {
    markHelpSeen();
    setSeen(true);
  };

  if (!groups) return null;

  // Keyed on the view and tab so moving to another page or tab starts fresh:
  // closed, and on the list of questions for the new context.
  return (
    <HelpPanel
      key={`${pathname}?tab=${tab ?? ""}`}
      groups={groups}
      seen={seen}
      onFirstOpen={onFirstOpen}
    />
  );
};

export default HelpButton;
