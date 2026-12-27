import type { LearnDraft } from "@heurel/contracts/learn";
import { useGT } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { learnDraftDisplayTitle, learnPaperStatus } from "./learnLibrary.logic";
import { LearnPaperStack, paperStatusLabel, type LearnPaperStackProps } from "./LearnPaperStack";
import { useVolumeDrag } from "./LearnShelfDrag";

export function LearnDraftFolder({
  draft,
  orientation,
  agent: chosen,
  active,
  onClick,
}: {
  draft: LearnDraft;
  orientation: "shelf" | "compact";
  agent: LearnPaperStackProps["agent"];
  active: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  const drag = useVolumeDrag();
  const title = learnDraftDisplayTitle(draft, gt`Course draft`);
  const status = learnPaperStatus(draft);
  const agent = status === "unsent" ? undefined : chosen;
  const description = paperStatusLabel(status, gt);
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={
        <>
          <span dir="auto" className="wrap-anywhere">
            {title}
          </span>
          <br />
          {description}
          {agent && <> · {agent.label}</>}
        </>
      }
      render={
        <button
          {...drag}
          type="button"
          data-slot="learn-book"
          data-orientation={orientation}
          aria-current={active ? "page" : undefined}
          aria-label={gt`${{ title }}, draft`}
          aria-description={agent ? `${description}. ${agent.label}` : description}
          className="learn-draft-folder"
          disabled={Boolean(draft.archivedAt)}
          onClick={onClick}
        />
      }
    >
      <LearnPaperStack
        seed={draft.id}
        title={title}
        status={status}
        agent={agent}
        size={orientation}
      />
    </SharedTooltipTrigger>
  );
}
