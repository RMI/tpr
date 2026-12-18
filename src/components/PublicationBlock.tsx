import { ExternalLink } from "lucide-react";
import { PublicationType } from "../types";
import AdditionalInfoBox from "./AdditionalInfoBox";

type labelObj = PublicationType["publisher"];

/** Prefer short when present, otherwise full name */
function preferShortName(n: labelObj): string {
  return n.short?.trim() || n.full;
}

/** Title with optional short in parentheses: "Long Title (SHORT)" */
function formatTitleWithShort(title: labelObj, subtitle?: string): string {
  const base = subtitle ? `${title.full} (${subtitle})` : title.full;
  return title.short ? `${base} (${title.short})` : base;
}

function formatAuthors(authors?: string[]): string | undefined {
  if (!authors || authors.length === 0) return undefined;
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]} & ${authors[1]}`;
  const head = authors.slice(0, -1).join(", ");
  const tail = authors[authors.length - 1];
  return `${head}, & ${tail}`;
}

/** YYYY or YYYY-MM or YYYY-MM-DD if month/day available */
function formatDate(year: number, month?: number, day?: number): string {
  if (!month) return `${year}`;
  const mm = String(month).padStart(2, "0");
  if (!day) return `${year}-${mm}`;
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/** Label for link button */
function linkLabel(url: string, description?: string): string {
  if (description && description.trim()) return description;
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "Open link";
  }
}

export function formatCitation(pub: PublicationType): string {
  const lead = preferShortName(pub.publisher); // ACE
  const date = formatDate(pub.year, pub.month, pub.day); // "2024" or "2024-10"
  const title = formatTitleWithShort(pub.title, pub.subtitle); // "8th ASEAN Energy Outlook (AEO8)"
  const pubTail = pub.publisher.short
    ? `${pub.publisher.full} (${pub.publisher.short})`
    : pub.publisher.full;
  const city = pub.city ? `, ${pub.city}` : "";
  // Optional authors before title if you ever want them:
  // const authors = formatAuthors(pub.author);
  // const leadSegment = authors ? `${authors} (${date}).` : `${lead} (${date}).`;
  // return `${leadSegment} ${title}. ${pubTail}${city}.`;
  return `${lead} (${date}). ${title}. ${pubTail}${city}.`;
}

export default function PublicationBlock({
  publication,
}: {
  publication: PublicationType;
}) {
  const links = publication.links ?? [];
  const authors = formatAuthors(publication.author);

  return (
    <AdditionalInfoBox
      title="Data Source"
      actions={
        links.length > 0 ? (
          <div className="flex flex-col gap-step-1">
            {links.map((l, i) => (
              <a
                key={`${l.url}-${i}`}
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-step-3 py-step-1 bg-energy text-white rounded-md hover:bg-energy-700 transition-colors duration-200"
              >
                <ExternalLink
                  size={16}
                  className="mr-step-1"
                />
                {linkLabel(l.url, l.description)}
              </a>
            ))}
          </div>
        ) : undefined
      }
    >
      <div className="text-body-01 text-rmigray-700 mb-step-2">
        <p>{formatCitation(publication)}</p>

        <div className="mt-step-1 flex flex-wrap gap-step-1 text-body-compact-01 text-rmigray-700">
          {authors && (
            <span className="inline-block rounded bg-neutral-100 px-step-1 py-micro-2 border border-neutral-200">
              {authors}
            </span>
          )}
          {publication.doi && (
            <span className="inline-block rounded bg-neutral-100 px-step-1 py-micro-2 border border-neutral-200">
              DOI: {publication.doi}
            </span>
          )}
          {publication.isbn && (
            <span className="inline-block rounded bg-neutral-100 px-step-1 py-micro-2 border border-neutral-200">
              ISBN: {publication.isbn}
            </span>
          )}
          {publication.issn && (
            <span className="inline-block rounded bg-neutral-100 px-step-1 py-micro-2 border border-neutral-200">
              ISSN: {publication.issn}
            </span>
          )}
          {publication.license && (
            <span className="inline-block rounded bg-neutral-100 px-step-1 py-micro-2 border border-neutral-200">
              License: {publication.license}
            </span>
          )}
        </div>
      </div>
    </AdditionalInfoBox>
  );
}
