import type { LearnMaterial } from "@heurel/contracts/learn";
import { createContext, use } from "react";
import { FileTextIcon, FolderIcon, CircleAlertIcon } from "lucide-react";
import { part, plural, useGT } from "gt-react";
import { parseLearnTopicReference } from "@heurel/client-runtime/learn-topic-text";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { LearnTopicState } from "./useLearnTopic";

export function MaterialIcon({ file }: { file?: string | undefined }) {
  const { resolvedTheme } = useTheme();
  if (!file)
    return <FolderIcon aria-hidden="true" className="size-[1em] shrink-0 text-learn-course" />;
  return /\.pdf$/i.test(file) ? (
    <FileTextIcon aria-hidden="true" className="size-[1em] shrink-0 text-destructive" />
  ) : (
    <PierreEntryIcon pathValue={file} kind="file" theme={resolvedTheme} className="size-[1em]" />
  );
}

export const TopicReferences = createContext<Pick<LearnTopicState, "items" | "adds"> | null>(null);

export function materialTooltip(
  gt: ReturnType<typeof useGT>,
  item: LearnMaterial | undefined,
  label: string,
  error?: string | null,
) {
  const { pages, textPages, progress } = item ?? {};
  const facts = progress
    ? gt`${{ passed: progress.passed }} of ${{ total: progress.total }} passed`
    : pages && textPages !== undefined && pages !== textPages
      ? gt`${{ textPages }} of ${{ pages }} pages have text`
      : pages
        ? gt`${plural({ pages }, { one: part`${{ pages }} page`, other: part`${{ pages }} pages` })}`
        : null;
  return [
    label,
    error ?? facts,
    item?.cut ? gt`This file is long. Your tutor will only use the first part.` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function LearnTopicReference(props: { kind: string; contextId: string; label: string }) {
  const gt = useGT();
  const state = use(TopicReferences);
  const target = parseLearnTopicReference(props);
  const add = state?.adds.find((row) => row.id === target?.sourceId);
  const item = state?.items.find(
    (row) => row.sourceId === (add?.item?.sourceId ?? target?.sourceId),
  );
  const file = (item ?? add)?.kind === "file";
  const label = target?.lessonSlug ? props.label : (item?.name ?? props.label);
  const error =
    add?.error ?? (!item && !add ? gt`Remove the unavailable reference and add it again.` : null);
  const status = error
    ? null
    : !item
      ? add?.progress !== undefined && add.progress < 1
        ? gt`Uploading ${{ percent: Math.round(add.progress * 100) }}%`
        : gt`Reading…`
      : item.cut
        ? gt`First part only`
        : null;
  const tooltip = materialTooltip(gt, item, label, error);
  return (
    <SharedTooltipTrigger
      label={tooltip}
      render={
        <span
          contentEditable={false}
          role="img"
          aria-label={[tooltip, status].filter(Boolean).join(" · ")}
          className={cn(
            "inline-flex max-w-full items-center gap-1 align-[-0.14em] font-semibold",
            !file && "text-learn-course",
            (error || item?.needsConsent) && "text-destructive",
          )}
        />
      }
    >
      {error || item?.needsConsent ? (
        <CircleAlertIcon className="size-4 shrink-0" />
      ) : (
        <MaterialIcon file={file ? label : undefined} />
      )}
      <bdi dir="auto" className="min-w-0 truncate">
        {label}
      </bdi>
      {status && (
        <span className="shrink-0 text-xs font-normal text-muted-foreground">{status}</span>
      )}
    </SharedTooltipTrigger>
  );
}
