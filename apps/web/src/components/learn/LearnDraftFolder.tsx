import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft } from "@heurel/contracts/learn";
import { useGT } from "gt-react";
import { useChildThreadInputs, useQuietThreadShell } from "~/state/entities";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  isLearnDraftInProgress,
  learnDraftDisplayTitle,
  learnPaperStatus,
} from "./learnLibrary.logic";
import { LearnShelfMark } from "./LearnBookSpine";
import { LearnPaperStack, paperStatusLabel, type LearnPaperStackProps } from "./LearnPaperStack";
import { useVolumeDrag } from "./LearnShelfDrag";

export function LearnDraftFolder({
  environmentId,
  draft,
  orientation,
  agent: chosen,
  active,
  onClick,
}: {
  environmentId: EnvironmentId;
  draft: LearnDraft;
  orientation: "shelf" | "compact";
  agent: LearnPaperStackProps["agent"];
  active: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  const drag = useVolumeDrag();
  const title = learnDraftDisplayTitle(draft, gt`Course draft`);
  const threadRef =
    draft.lastAttempt && isLearnDraftInProgress(draft)
      ? scopeThreadRef(environmentId, draft.lastAttempt.threadId)
      : null;
  const shell = useQuietThreadShell(threadRef);
  const childInputs = useChildThreadInputs(threadRef);
  const attention = resolvePendingThreadAttention(shell, childInputs);
  const status = learnPaperStatus(draft, attention?.kind ?? null);
  const agent = status === "unsent" ? undefined : chosen;
  const description = paperStatusLabel(status, gt);
  return (
    <SharedTooltipTrigger
      side="bottom"
      sideOffset={orientation === "shelf" ? 18 : 4}
      className={orientation === "shelf" ? "data-[side=top]:-translate-y-6" : undefined}
      disabled={orientation === "shelf" ? false : undefined}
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
      {attention && <LearnShelfMark kind="waiting" />}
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
