// src/components/AdditionalInfoBox.tsx
import React from "react";
import clsx from "clsx";

type Props = {
  title?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
};

/** Shared visual container for PublicationBlock and DownloadDataset */
export default function AdditionalInfoBox({
  title,
  children,
  actions,
  className,
}: Props) {
  return (
    <section className="mt-step-5">
      {title && (
        <h3 className="text-heading-compact-01 text-neutral-600 mb-step-2">
          {title}
        </h3>
      )}
      <div
        className={clsx(
          "w-full bg-white border border-neutral-200 rounded-lg p-step-3 shadow-sm",
          className,
        )}
      >
        <div className="flex justify-between gap-step-3">
          <div className="min-w-0 flex-1">{children}</div>
          {actions && (
            <div className="flex flex-col items-end gap-step-1 shrink-0">
              {actions}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
