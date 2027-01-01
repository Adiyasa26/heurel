import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

export interface BriefRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly index: number;
}

/** The answers so far, written on a sheet of paper with a few notes stuck to it. */
export function LearnBriefSheet({
  title,
  rows,
  current,
  notes,
  onMaterial,
}: {
  title: string | null;
  rows: readonly BriefRow[];
  current: number;
  notes: readonly ReactNode[];
  onMaterial: () => void;
}) {
  const gt = useGT();
  return (
    <div className="learn-brief">
      <div className="learn-brief-sheet">
        <span aria-hidden="true" className="learn-brief-tape" />
        <h2>
          <T>Learning brief</T>
        </h2>
        <p dir="auto" className="learn-brief-title">
          {title ?? gt`Your course`}
        </p>
        <dl>
          {rows.map((row) => (
            <div key={row.key} data-current={row.index === current}>
              <dt>{row.label}</dt>
              <dd dir="auto">
                {row.index === 0 ? (
                  <button
                    type="button"
                    className="block max-w-full truncate text-start underline decoration-dotted underline-offset-2"
                    onClick={onMaterial}
                  >
                    {row.value}
                  </button>
                ) : (
                  <span>{row.value}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="learn-brief-notes">
        {notes.map((note, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- notes hold fixed places on the sheet
          <span key={i} className="learn-note learn-handwriting">
            {note}
          </span>
        ))}
      </div>
    </div>
  );
}
