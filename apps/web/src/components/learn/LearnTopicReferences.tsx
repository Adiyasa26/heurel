import type { LearnMaterial } from "@heurel/contracts/learn";
import { createContext, type MouseEvent, use } from "react";
import { FileTextIcon, FolderIcon, CircleAlertIcon, GlobeIcon, XIcon } from "lucide-react";
import { part, plural, useGT } from "gt-react";
import { parseLearnTopicReference } from "@heurel/client-runtime/learn-topic-text";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { LearnTopicState } from "./useLearnTopic";

export function MaterialIcon({
  file,
  page,
}: {
  file?: string | undefined;
  page?: LearnMaterial["page"];
}) {
  const { resolvedTheme } = useTheme();
  if (page && (page.type === "html" || !file?.toLowerCase().endsWith(".pdf")))
    return <GlobeIcon aria-hidden="true" className="size-[1em] shrink-0" />;
  if (!file)
    return <FolderIcon aria-hidden="true" className="size-[1em] shrink-0 text-learn-course" />;
  return /\.pdf$/i.test(file) ? (
    <FileTextIcon aria-hidden="true" className="size-[1em] shrink-0 text-destructive" />
  ) : (
    <PierreEntryIcon pathValue={file} kind="file" theme={resolvedTheme} className="size-[1em]" />
  );
}

export const TopicReferences = createContext<
  | (Pick<LearnTopicState, "items" | "adds"> & {
      openFile: ((item: LearnMaterial) => void) | undefined;
      stop: ((id: string) => void) | undefined;
      focus: () => void;
    })
  | null
>(null);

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
    item?.page?.site,
    error ?? facts,
    item?.cut ? gt`This file is long. Your tutor will only use the first part.` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const keepsCursor = (event: MouseEvent) => event.preventDefault();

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
    add?.error ??
    (!item && (!add || add.item) ? gt`Remove the unavailable reference and add it again.` : null);
  const site = item?.page?.site ?? add?.page?.site;
  const status = error
    ? site
      ? gt`Couldn't read`
      : null
    : !item
      ? add?.progress !== undefined && add.progress < 1
        ? gt`Uploading ${{ percent: Math.round(add.progress * 100) }}%`
        : gt`Reading…`
      : item.cut
        ? gt`First part only`
        : null;
  const tooltip = materialTooltip(gt, item, label, error);
  const open = state?.openFile && item && file && !item.missing && !error;
  const actionClass =
    "cursor-pointer rounded-sm outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return (
    <span
      contentEditable={false}
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1 align-[-0.14em] font-semibold",
        !file && "text-learn-course",
        (error || item?.needsConsent) && "text-destructive",
      )}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (
          event.key === "Tab" &&
          !event.shiftKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey
        ) {
          event.preventDefault();
          state?.focus();
        }
      }}
    >
      <SharedTooltipTrigger
        label={tooltip}
        render={
          open ? (
            <button
              type="button"
              data-reference-action=""
              aria-label={site ? gt`Open saved text from ${{ site }}` : gt`Open ${{ name: label }}`}
              onMouseDown={keepsCursor}
              onClick={() => state.openFile?.(item)}
              className={cn(
                "inline-flex min-w-0 max-w-full items-center gap-1 text-start hover:underline [&>*]:pointer-events-none",
                actionClass,
              )}
            />
          ) : (
            <span
              role="img"
              aria-label={[tooltip, status].filter(Boolean).join(" · ")}
              className="inline-flex min-w-0 items-center gap-1"
            />
          )
        }
      >
        {error || item?.needsConsent ? (
          <CircleAlertIcon className="size-4 shrink-0" />
        ) : site && !item ? (
          <GlobeIcon className="size-4 shrink-0" />
        ) : (
          <MaterialIcon file={file ? label : undefined} page={item?.page} />
        )}
        {(!site || (item && label !== site)) && (
          <bdi dir="auto" className="min-w-0 truncate">
            {label}
          </bdi>
        )}
        {site && (
          <>
            {item && label !== site && <span aria-hidden="true">·</span>}
            <bdi
              dir="ltr"
              className={cn(
                "min-w-0 text-sm font-medium whitespace-normal wrap-anywhere",
                item && "max-w-[calc(100%-3rem)] shrink-0",
              )}
            >
              {site}
            </bdi>
          </>
        )}
        {status && (
          <span className="shrink-0 text-xs font-normal whitespace-normal text-muted-foreground">
            {site && "· "}
            {status}
          </span>
        )}
      </SharedTooltipTrigger>
      {!item && add?.page && state?.stop && (
        <button
          type="button"
          data-reference-action=""
          className={cn("inline-flex size-5 shrink-0 items-center justify-center", actionClass)}
          aria-label={
            error
              ? gt`Remove ${{ site: add.page.site }}`
              : gt`Stop reading ${{ site: add.page.site }}`
          }
          onMouseDown={keepsCursor}
          onClick={() => {
            state.stop?.(add.id);
            state.focus();
          }}
        >
          <XIcon className="pointer-events-none size-3.5" />
        </button>
      )}
    </span>
  );
}
