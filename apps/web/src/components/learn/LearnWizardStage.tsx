import type { LearnDraft } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { type ReactNode, use } from "react";
import { LearnShelfPlank } from "./LearnBookSpine";
import { LearnPaperStack, type LearnPaperStackProps } from "./LearnPaperStack";
import { learnDraftDisplayTitle, learnPaperStatus } from "./learnLibrary.logic";
import { useLearnAgent } from "./useLearnAgent";
import { LearnLibraryContext } from "./useLearnLibrary";

export interface BriefRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly index: number;
}

/** The library shelf up close: the new draft in the middle, its neighbours running off the edges. */
export function LearnShelfCloseUp({
  seed,
  title,
  status,
  naming,
  materialCount,
  agent,
}: {
  seed: string;
  title: string | null;
  status: LearnPaperStackProps["status"];
  naming: boolean;
  materialCount: number;
  agent: LearnPaperStackProps["agent"];
}) {
  const studio = use(LearnLibraryContext);
  const agentFor = useLearnAgent(studio!.environmentId);
  const others = (studio?.drafts ?? []).filter((draft) => draft.id !== seed);
  const neighbour = (draft: LearnDraft | undefined, blank: string) => (
    <LearnPaperStack
      seed={draft?.id ?? blank}
      title={learnDraftDisplayTitle(draft, null)}
      status={draft ? learnPaperStatus(draft) : null}
      agent={draft && agentFor(draft.modelSelection)}
      size="desk"
    />
  );
  return (
    <div className="learn-closeup">
      <div aria-hidden="true" className="learn-closeup-shelf">
        <div className="learn-closeup-row">
          {neighbour(others[0], "left-neighbour")}
          <div className="learn-closeup-focus">
            <LearnPaperStack
              seed={seed}
              title={title}
              status={status}
              agent={agent}
              size="desk"
              materialCount={materialCount}
            />
          </div>
          {neighbour(others[1], "right-neighbour")}
        </div>
        <LearnShelfPlank />
      </div>
      <p className="learn-handwriting learn-closeup-caption">
        {title && status === "draft" ? (
          <span dir="auto">{title}</span>
        ) : naming ? (
          <T>Naming your course…</T>
        ) : (
          <T>Your next course starts here</T>
        )}
      </p>
    </div>
  );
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
