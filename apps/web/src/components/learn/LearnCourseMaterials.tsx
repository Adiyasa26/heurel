import type { LearnLibraryCourse, LearnMaterial } from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import {
  learnMaterialLimit,
  learnPageRecoveries,
  learnTopicCourses,
} from "@heurel/client-runtime/learn-topic-text";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  EllipsisIcon,
  FileIcon,
  GlobeIcon,
  PlusIcon,
  RefreshCwIcon,
  FilePenLineIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  findLearnCourseWriting,
  isLearnChapterWritingOpen,
} from "@heurel/client-runtime/state/learn";
import { pageSite } from "@heurel/shared/pageAddress";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn, randomUUID } from "~/lib/utils";
import { LearnMaterialFailure, LearnPageDialog } from "./LearnPageDialog";
import { learnLibraryQuery } from "~/rpc/learn";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "../chat/threadDetailsPanelStyles";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  canCompareMaterial,
  COMPARED_SOURCE_LIMIT,
  LearnCompareSources,
} from "./LearnCompareSources";
import { LearnUpdateCheck } from "./LearnFreshness";
import { LearnFileDialog } from "./LearnFileView";
import { LearnMaterialMenu } from "./LearnMaterialMenu";
import { learnMaterialProblem } from "./learnMaterialProblem";
import { MaterialIcon, materialTooltip } from "./LearnTopicReferences";
import { LearnSourceChangeReviewDialog } from "./LearnSourceChangeReviewDialog";
import type { CourseMaterials, MaterialWork, WorkId } from "./useLearnCourseMaterials";
import { useLearnWritingState } from "./useLearnLibrary";
import { addLearnMaterial, removeLearnMaterial } from "./useLearnTopic";

/** Your material and an open file, for a host with no place beside the lesson for them. */
export function LearnMaterialDialogs({ state }: { state: CourseMaterials }) {
  const preview = state.dialogFile ? (
    <LearnFileDialog file={state.dialogFile} onClose={state.closeDialogFile} />
  ) : null;
  // Keep the opener mounted so the nested preview can return focus to the same file.
  if (!state.dialogOpen) return preview;
  return (
    <Dialog open onOpenChange={state.setDialogOpen}>
      <DialogPopup initialFocus={false}>
        <DialogHeader>
          <DialogTitle>
            <T>Course details</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <LearnCourseMaterials
            key={JSON.stringify([state.environmentId, state.courseUid])}
            state={state}
          />
        </DialogPanel>
      </DialogPopup>
      {preview}
    </Dialog>
  );
}

function restoreFocusAfterRemoval(element: HTMLDivElement | null) {
  if (!element) return;
  return () => {
    if (!element.contains(element.ownerDocument.activeElement)) return;
    const row = element.parentElement?.closest<HTMLElement>("[data-source-id]");
    (row ?? element.closest("section")?.querySelector("button"))?.focus({ preventScroll: true });
  };
}

export function LearnCourseMaterials({
  state,
  collapsible = false,
}: {
  state: CourseMaterials;
  /** Whether the list folds behind its heading, and starts that way. */
  collapsible?: boolean;
}) {
  const gt = useGT();
  const [opened, setOpened] = useState(false);
  const headingId = useId();
  const locale = useFormattingLocale();
  const { list, refresh, materialClient, work, changeWork } = state;
  // A source link and a new source both lead to a row, which has to be there.
  const leadsToRow = list?.materials.some((item) => item.sourceId === state.focus) === true;
  if (collapsible && !opened && leadsToRow) setOpened(true);
  const [removing, setRemoving] = useState<LearnMaterial | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [address, setAddress] = useState<string>();
  const [reviewing, setReviewing] = useState<string>();
  /** The sources whose suggestions should come with a comparison. */
  const [alsoCompare, setAlsoCompare] = useState<ReadonlySet<string>>(new Set());
  const { sourceConflicts, sourceReview } = state;
  const writingState = useLearnWritingState(sourceReview ? state.environmentId : null);
  const replacement = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);

  if (!materialClient || (!list && !state.failed)) return null;
  const { actions, owner, pageReader } = materialClient;
  const items = list?.materials.filter((item) => work.get(item.sourceId)?.kind !== "removed") ?? [];
  const isWriting =
    sourceReview !== undefined &&
    isLearnChapterWritingOpen(
      findLearnCourseWriting(writingState, {
        courseUid: owner.courseUid,
        workspaceRoot: sourceReview.workspaceRoot,
      }),
    );
  const offerChanges = (added: Pick<LearnMaterial, "sourceId" | "kind">[]) => {
    if (!sourceReview) return;
    for (const item of added) {
      if (item.kind === "file") changeWork(item.sourceId, { kind: "added" });
    }
  };
  const focusRow = (id: WorkId) => {
    const root = section.current;
    const row =
      typeof id === "string"
        ? root?.querySelector<HTMLElement>(`[data-source-id="${CSS.escape(id)}"]`)
        : null;
    (row ?? root?.querySelector("button"))?.focus({ preventScroll: true });
  };
  const change = async (
    id: WorkId,
    pending: MaterialWork,
    run: () => Promise<MaterialWork | undefined>,
  ) => {
    if (typeof id === "string") focusRow(id);
    changeWork(id, pending);
    const result = await run().catch((): MaterialWork =>
      pending.kind === "checking"
        ? { kind: "unreadable", problem: "failed" }
        : {
            kind: "failed",
            error: learnMaterialProblem(gt),
          },
    );
    if ("stop" in pending && pending.stop.signal.aborted) {
      if (pending.kind === "reading" && result) changeWork({ add: randomUUID() }, result);
    } else if (result?.kind === "checked") {
      await refresh();
      state.connectedCourses?.onMutated();
      if (pending.kind === "checking" && !pending.stop.signal.aborted) changeWork(id, result);
      return;
    } else if (result) {
      changeWork(id, result);
    } else {
      changeWork(id, { kind: "saving", progress: 1 });
      await refresh();
      state.connectedCourses?.onMutated();
      changeWork(id, undefined);
      return;
    }
    void refresh();
    state.connectedCourses?.onMutated();
  };
  const removed = (id: string): MaterialWork => ({
    kind: "removed",
    page: !!items.find((item) => item.sourceId === id)?.page,
  });
  const readAgain = (item: LearnMaterial, replace = false) => {
    if (!materialClient.refreshReader) return;
    const stop = new AbortController();
    const { sourceId } = item;
    void change(sourceId, { kind: "checking", stop }, async () => {
      const response = await actions.refreshMaterial(
        { courseUid: owner.courseUid, sourceId, ...(replace ? { replace: true } : {}) },
        stop.signal,
      );
      if (!response.ok) {
        if (response.code === "not_found") return removed(sourceId);
        return { kind: "unreadable", problem: response.materialProblem };
      }
      if (replace && response.data.result === "changed") return undefined;
      if (replace && response.data.result === "no-room") {
        return { kind: "unreadable", problem: response.data.problem };
      }
      return { kind: "checked", result: response.data };
    });
  };
  /** The other sources that this one can be compared with, newest first. */
  const comparableWith = (item: LearnMaterial) =>
    sourceConflicts?.canCompare && sourceConflicts.comparison?.kind !== "comparing"
      ? items
          .filter((other) => other.sourceId !== item.sourceId && canCompareMaterial(other))
          .slice(1 - COMPARED_SOURCE_LIMIT)
      : [];
  const suggestChanges = (item: LearnMaterial) => {
    if (!sourceReview) return;
    const { sourceId } = item;
    const others = comparableWith(item);
    if (alsoCompare.has(sourceId) && others.length > 0) {
      void sourceConflicts?.compare({
        sourceIds: [sourceId, ...others.map((other) => other.sourceId)],
      });
    }
    const stop = new AbortController();
    void change(sourceId, { kind: "suggesting", stop }, async () => {
      const response = await sourceReview.suggest(sourceId, stop.signal);
      if (response.ok) {
        if (!stop.signal.aborted && response.data.proposedPatches.length) setReviewing(sourceId);
        return { kind: "suggested", result: response.data, decided: new Map() };
      }
      switch (response.requestProblem) {
        case "course-writing":
          return {
            kind: "failed",
            error: gt`The tutor is writing in this course. Try again when it finishes.`,
          };
        case "material-needs-consent":
          return {
            kind: "failed",
            error: gt`This file may contain a password or key. Your tutor does not get it.`,
          };
        case "material-missing":
          return { kind: "failed", error: gt`File is missing` };
        case undefined:
          return { kind: "failed", error: response.message };
      }
    });
  };
  const addPage = (url: URL, replaces?: string) => {
    if (!pageReader) return;
    setOpened(true);
    const added: LearnMaterial[] = [];
    const page = { url: url.href, site: pageSite(url) };
    const sourceId = randomUUID();
    const stop = new AbortController();
    const id = replaces ?? { add: randomUUID() };
    void change(id, { kind: "reading", page, stop }, async () => {
      const kept = items.filter((item) => item.sourceId !== replaces);
      const limit = learnMaterialLimit(kept, { kind: "file" });
      if (limit)
        return { kind: "failed", error: learnMaterialProblem(gt, limit), page, problem: limit };
      const result = await addLearnMaterial(
        materialClient,
        gt,
        owner,
        { url: page.url, sourceId },
        () => {},
        { replaces, signal: stop.signal },
      ).catch(() => ({
        error: learnMaterialProblem(gt, "failed", pageReader),
        problem: "failed" as const,
      }));
      if (stop.signal.aborted) {
        // The server may have saved the page just before the learner stopped it.
        const failed = await removeLearnMaterial(actions, owner, sourceId);
        if (failed)
          return { kind: "failed", error: learnMaterialProblem(gt, failed.materialProblem) };
      } else if (replaces && "code" in result && result.code === "not_found") {
        return removed(replaces);
      } else if (result.error) {
        return { kind: "failed", page, error: result.error, problem: result.problem };
      } else if ("item" in result && result.item) {
        added.push(result.item);
      }
      return undefined;
    }).then(() => offerChanges(added));
  };
  const add = (inputs: readonly (File | LearnLibraryCourse)[], replaces?: string) => {
    if (!inputs.length) return;
    setOpened(true);
    const id = replaces ?? { add: randomUUID() };
    const added: LearnMaterial[] = [];
    void change(id, { kind: "saving", progress: 1 }, async () => {
      const kept = items.filter((item) => item.sourceId !== replaces);
      for (const input of inputs) {
        const limit = learnMaterialLimit(
          kept,
          "courseUid" in input ? { kind: "course" } : { kind: "file", sizeBytes: input.size },
        );
        if (limit) return { kind: "failed", error: learnMaterialProblem(gt, limit) };
        const result = await addLearnMaterial(
          materialClient,
          gt,
          owner,
          input,
          (progress) => changeWork(id, { kind: "saving", progress }),
          { replaces },
        );
        if (replaces && result.code === "not_found") return removed(replaces);
        if (!result.item) return { kind: "failed", error: result.error };
        kept.push(result.item);
        added.push(result.item);
      }
      return undefined;
    }).then(() => offerChanges(added));
  };
  const replace = (item: LearnMaterial) => {
    if (item.kind === "file" && replacement.current) {
      replacement.current.dataset.replaces = item.sourceId;
      replacement.current.click();
    }
  };
  const replaceChoices = (item: LearnMaterial) => (
    <>
      <MenuItem onClick={() => replace(item)}>
        <FileIcon />
        <T>File…</T>
      </MenuItem>
      <MenuItem onClick={() => setAddress(item.sourceId)}>
        <GlobeIcon />
        <T>Web page…</T>
      </MenuItem>
    </>
  );
  const mutate = (item: LearnMaterial, action: "allowMaterial" | "removeMaterial") => {
    const allowed: LearnMaterial[] = [];
    void change(item.sourceId, { kind: "saving", progress: 1 }, async () => {
      const result = await actions[action]({ owner, sourceId: item.sourceId });
      if (result.ok) {
        if (action === "allowMaterial") allowed.push(item);
        return undefined;
      }
      if (result.code === "not_found") return removed(item.sourceId);
      return { kind: "failed", error: learnMaterialProblem(gt, result.materialProblem) };
    }).then(() => offerChanges(allowed));
  };

  const reviewed = items.find((item) => item.sourceId === reviewing);
  const reviewedWork = reviewed && work.get(reviewed.sourceId);
  const notice = (id: WorkId, task: MaterialWork, item?: LearnMaterial) => {
    const dismiss = () => {
      focusRow(id);
      changeWork(id, undefined);
    };
    switch (task.kind) {
      case "checking":
      case "reading": {
        const page = task.kind === "reading" ? task.page : null;
        return (
          <div ref={restoreFocusAfterRemoval} className="flex items-center gap-1.5">
            {page && <GlobeIcon aria-hidden="true" className="size-3 shrink-0" />}
            <span role="status" className="min-w-0 flex-1 wrap-anywhere">
              {page ? (
                <>
                  <bdi dir="ltr">{page.site}</bdi> · <T>Reading…</T>
                </>
              ) : (
                <T>Checking for changes…</T>
              )}
            </span>
            <Button
              size="xs"
              variant="outline"
              aria-label={page ? gt`Stop reading ${{ site: page.site }}` : undefined}
              onClick={() => {
                task.stop.abort();
                dismiss();
              }}
            >
              <T>Stop</T>
            </Button>
          </div>
        );
      }
      case "checked":
      case "unreadable":
        if (!item || !materialClient.refreshReader) return null;
        return (
          <PageCheck
            task={task}
            reader={materialClient.refreshReader}
            dismiss={dismiss}
            view={state.openFile}
            remove={() => setRemoving(item)}
            check={(replace) => readAgain(item, replace)}
          />
        );
      case "added":
        if (!item || item.needsConsent || !sourceReview) return null;
        return (
          <div role="status" className="flex flex-col items-start gap-1.5">
            <p className="text-foreground">
              <T>Your finished lessons don't use this yet.</T>
            </p>
            <div className="flex flex-wrap gap-1">
              <Button size="xs-multiline" variant="outline" onClick={dismiss}>
                <T>Keep as reference</T>
              </Button>
              <Button
                size="xs-multiline"
                variant="outline"
                disabled={isWriting}
                onClick={() => {
                  focusRow(id);
                  changeWork(id, { kind: "asking" });
                }}
              >
                <FilePenLineIcon />
                <T>Suggest changes</T>
              </Button>
            </div>
          </div>
        );
      case "asking":
        if (!item || !sourceReview) return null;
        return (
          <div role="status" className="flex flex-col items-start gap-1.5">
            <p className="text-muted-foreground">
              {sourceReview.modelLabel
                ? gt`Sends this source and parts of your lessons to ${{ model: sourceReview.modelLabel }}. You approve each change. Your lessons, checks, and progress never change on their own.`
                : gt`Sends this source and parts of your lessons to your AI provider. You approve each change. Your lessons, checks, and progress never change on their own.`}
            </p>
            <p className="text-muted-foreground">
              <T>From a long source, only the first part is read.</T>
            </p>
            {comparableWith(item).length > 0 && (
              <label className="flex items-start gap-1.5">
                <Checkbox
                  checked={alsoCompare.has(item.sourceId)}
                  onCheckedChange={(checked) => {
                    const next = new Set(alsoCompare);
                    if (checked) next.add(item.sourceId);
                    else next.delete(item.sourceId);
                    setAlsoCompare(next);
                  }}
                />
                <T>Also check for disagreements with other sources</T>
              </label>
            )}
            <div className="flex flex-wrap gap-1">
              <Button size="xs" variant="ghost-muted" onClick={dismiss}>
                <T>Cancel</T>
              </Button>
              <Button
                size="xs-multiline"
                disabled={isWriting || item.needsConsent || item.missing}
                onClick={() => suggestChanges(item)}
              >
                <FilePenLineIcon />
                <T>Suggest changes</T>
              </Button>
            </div>
          </div>
        );
      case "suggesting":
        return (
          <div className="flex items-center gap-1.5">
            <span role="status" className="min-w-0 flex-1">
              <T>Comparing with your lessons…</T>
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                task.stop.abort();
                dismiss();
              }}
            >
              <T>Stop</T>
            </Button>
          </div>
        );
      case "suggested": {
        const total = task.result.proposedPatches.length;
        const left = total - task.decided.size;
        return (
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span role="status" className="min-w-0 flex-1">
              {total === 0 ? (
                <T>This source adds nothing new to your lessons.</T>
              ) : left === 0 ? (
                <T>You reviewed all the changes.</T>
              ) : (
                gt`Changes to review: ${{ count: left }}`
              )}
            </span>
            {total > 0 && item && sourceReview && (
              <Button size="xs" variant="outline" onClick={() => setReviewing(item.sourceId)}>
                <T>Review</T>
              </Button>
            )}
            <Button size="xs" variant="ghost-muted" onClick={dismiss}>
              <T>Dismiss</T>
            </Button>
          </div>
        );
      }
      case "saving":
        return (
          <p role="status">
            {task.progress < 1
              ? gt`Uploading ${{ percent: Math.round(task.progress * 100) }}%`
              : gt`Reading…`}
          </p>
        );
      case "failed":
        if (task.page)
          return (
            <LearnMaterialFailure
              first
              announce
              dismiss={!!item}
              error={task.error}
              page={pageReader ? task.page : undefined}
              problem={task.problem}
              remove={dismiss}
              replace={(input) => {
                dismiss();
                if (input instanceof URL) addPage(input, item?.sourceId);
                else add([input], item?.sourceId);
              }}
            />
          );
        break;
      case "removed":
        break;
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span role="alert" className="text-destructive">
          {task.kind === "failed"
            ? task.error
            : task.page
              ? gt`This page was removed.`
              : gt`This item was removed.`}
        </span>
        <Button size="xs" variant="ghost-muted" onClick={dismiss}>
          <T>Dismiss</T>
        </Button>
      </div>
    );
  };

  const addMenu = list ? (
    <LearnMaterialMenu
      trigger={
        <Button variant="ghost" size="compact">
          <PlusIcon />
          <span className="text-xs">
            <T>Add</T>
          </span>
        </Button>
      }
      onFiles={add}
      onPage={pageReader ? addPage : undefined}
      onCourses={() => setPickerOpen(true)}
    />
  ) : null;
  const expanded = !collapsible || opened || state.failed;
  const needsAttention =
    Array.from(work.values()).some(workNeedsAttention) ||
    (sourceConflicts?.open.length ?? 0) > 0 ||
    sourceConflicts?.comparison?.kind === "failed" ||
    (state.freshness?.lessons.length ?? 0) > 0 ||
    state.freshness?.check?.kind === "failed" ||
    items.some(
      (item) =>
        item.missing ||
        item.needsConsent ||
        state.connectedCourses?.coursesBySourceId.get(item.sourceId)?.newer === true,
    );

  return (
    <ThreadDetailsSection
      ref={section}
      headingId={headingId}
      title={gt`Your material`}
      showHeading={!collapsible}
      actions={collapsible ? null : addMenu}
    >
      {collapsible ? (
        <div className="flex items-center gap-1 pe-2.5">
          <ThreadDetailsControl
            aria-expanded={expanded}
            data-testid="learn-details-material-toggle"
            className="shrink"
            disabled={state.failed}
            onClick={() => setOpened(!expanded)}
          >
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                "transition-transform",
                !expanded && "-rotate-90",
              )}
            />
            <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Your material</T>
            </span>
            {items.length > 0 ? (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {items.length}
              </span>
            ) : null}
            {!expanded && needsAttention ? (
              <TriangleAlertIcon
                role="img"
                aria-label={gt`Needs attention`}
                className="size-3.5 shrink-0 text-warning-foreground"
              />
            ) : null}
          </ThreadDetailsControl>
          {addMenu}
        </div>
      ) : null}
      <div className="flex flex-col gap-1 px-2.5 text-xs" hidden={!expanded}>
        <input
          type="file"
          hidden
          ref={replacement}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (file && input.dataset.replaces) add([file], input.dataset.replaces);
            input.value = "";
          }}
        />
        {items.map((item) => {
          const connectedBridge = state.connectedCourses;
          const connectedCourse =
            item.kind === "course"
              ? connectedBridge?.coursesBySourceId.get(item.sourceId)
              : undefined;
          const courseUpdating =
            item.kind === "course" &&
            (connectedBridge?.updatingSourceIds.has(item.sourceId) ?? false);
          const courseWriting = connectedCourse?.isWriting === true;
          const canUpdateCourse =
            item.kind === "course" &&
            connectedBridge?.enabled === true &&
            connectedBridge.canUpdate &&
            connectedCourse !== undefined &&
            (connectedCourse.newer || item.missing) &&
            connectedCourse.source !== "missing" &&
            connectedCourse.source !== "unchecked" &&
            connectedCourse.source !== "unreadable";
          const task = work.get(item.sourceId);
          const busy =
            courseUpdating ||
            task?.kind === "saving" ||
            task?.kind === "reading" ||
            task?.kind === "checking" ||
            task?.kind === "suggesting";
          return (
            <div
              data-source-id={item.sourceId}
              key={item.sourceId}
              tabIndex={-1}
              ref={
                state.focus === item.sourceId
                  ? (row) => {
                      if (!row) return;
                      row.focus({ preventScroll: true });
                      row.scrollIntoView({ block: "nearest" });
                      state.clearFocus();
                    }
                  : restoreFocusAfterRemoval
              }
              className="-mx-1 flex scroll-my-2 flex-col gap-1 rounded-md px-1 outline-none focus:ring-2 focus:ring-inset focus:ring-ring"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <SharedTooltipTrigger
                  label={materialTooltip(gt, item, item.name)}
                  render={
                    item.kind === "file" && !item.missing ? (
                      <button
                        type="button"
                        onClick={() => state.openFile(item)}
                        className="group/file -mx-1 flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1 text-start outline-none hover:bg-control-hover focus-visible:bg-control-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      />
                    ) : (
                      <span
                        tabIndex={0}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      />
                    )
                  }
                >
                  <MaterialIcon
                    file={item.kind === "file" ? item.name : undefined}
                    page={item.page}
                  />
                  <span className="shrink-0 text-muted-foreground">
                    {item.kind === "file"
                      ? gt`File ${{ number: item.number }}`
                      : gt`Course ${{ number: item.number }}`}{" "}
                    ·
                  </span>
                  <bdi
                    dir="auto"
                    className="truncate underline-offset-2 group-hover/file:underline group-focus-visible/file:underline"
                  >
                    {item.name}
                  </bdi>
                </SharedTooltipTrigger>
                <Menu>
                  <MenuTrigger
                    disabled={busy}
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Actions for ${{ name: item.name }}`}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end" width="content">
                    {item.page && materialClient.refreshReader && (
                      <MenuItem onClick={() => readAgain(item)}>
                        <GlobeIcon />
                        <T>Read again</T>
                      </MenuItem>
                    )}
                    {item.kind === "file" && sourceReview && (
                      <MenuItem
                        disabled={isWriting || item.needsConsent || item.missing}
                        onClick={() => changeWork(item.sourceId, { kind: "asking" })}
                      >
                        <FilePenLineIcon />
                        <T>Suggest course changes…</T>
                      </MenuItem>
                    )}
                    {item.kind === "file" ? (
                      pageReader ? (
                        <MenuSub>
                          <MenuSubTrigger>
                            <RefreshCwIcon />
                            <T>Replace</T>
                          </MenuSubTrigger>
                          <MenuSubPopup>{replaceChoices(item)}</MenuSubPopup>
                        </MenuSub>
                      ) : (
                        <MenuItem onClick={() => replace(item)}>
                          <RefreshCwIcon />
                          <T>Replace</T>
                        </MenuItem>
                      )
                    ) : canUpdateCourse ? (
                      <MenuItem
                        disabled={courseWriting || courseUpdating}
                        onClick={() =>
                          connectedBridge.onUpdate({
                            sourceId: item.sourceId,
                            title: item.name,
                          })
                        }
                      >
                        <RefreshCwIcon />
                        {courseUpdating ? <T>Updating…</T> : <T>Update</T>}
                      </MenuItem>
                    ) : null}
                    <MenuItem variant="destructive" onClick={() => setRemoving(item)}>
                      <Trash2Icon />
                      <T>Remove</T>
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>
              {item.page && (
                <div className="ps-4.5 pb-1 wrap-anywhere text-muted-foreground">
                  <bdi dir="ltr">{item.page.site}</bdi> ·{" "}
                  {gt`Read ${{ date: new Date(item.page.readAt).toLocaleDateString(locale, { dateStyle: "medium" }) }}`}
                </div>
              )}
              {item.missing && item.kind === "course" ? (
                <div className="flex flex-col items-start gap-1 ps-4.5 pb-1">
                  <div className="flex w-full flex-wrap items-center justify-between gap-1">
                    <span className="text-muted-foreground">
                      <T>Map unavailable</T>
                    </span>
                    {canUpdateCourse ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || courseWriting}
                        onClick={() =>
                          connectedBridge.onUpdate({
                            sourceId: item.sourceId,
                            title: item.name,
                          })
                        }
                      >
                        {courseUpdating ? <T>Updating…</T> : <T>Update</T>}
                      </Button>
                    ) : null}
                  </div>
                  {connectedCourse?.source === "missing" ? (
                    <p className="text-muted-foreground">
                      <T>We couldn't find the course or its saved map.</T>
                    </p>
                  ) : canUpdateCourse ? (
                    <p className="text-muted-foreground">
                      {courseWriting ? (
                        gt`The tutor is writing in ${{ course: item.name }}. Try again when it finishes.`
                      ) : (
                        <T>Update to load the course map.</T>
                      )}
                    </p>
                  ) : null}
                </div>
              ) : item.missing ? (
                <div className="flex flex-wrap items-center justify-between gap-1 ps-4.5 pb-1 text-destructive">
                  <span>
                    <T>File is missing</T>
                  </span>
                  {pageReader && item.kind === "file" ? (
                    <Menu>
                      <MenuTrigger disabled={busy} render={<Button size="xs" variant="outline" />}>
                        <T>Replace</T>
                      </MenuTrigger>
                      <MenuPopup align="end">{replaceChoices(item)}</MenuPopup>
                    </Menu>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => replace(item)}
                    >
                      <T>Replace</T>
                    </Button>
                  )}
                </div>
              ) : item.kind === "course" && connectedCourse?.newer ? (
                <div className="flex flex-col items-start gap-1 ps-4.5 pb-1">
                  <div className="flex w-full flex-wrap items-center justify-between gap-1">
                    <span className="text-foreground">
                      <T>A newer version is available.</T>
                    </span>
                    {canUpdateCourse ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || courseWriting}
                        onClick={() =>
                          connectedBridge.onUpdate({
                            sourceId: item.sourceId,
                            title: item.name,
                          })
                        }
                      >
                        {courseUpdating ? <T>Updating…</T> : <T>Update</T>}
                      </Button>
                    ) : null}
                  </div>
                  {canUpdateCourse ? (
                    <p className="text-muted-foreground">
                      {courseWriting ? (
                        gt`The tutor is writing in ${{ course: item.name }}. Try again when it finishes.`
                      ) : (
                        <T>
                          Updates the map and your tutor's material. Finished lessons stay the same.
                        </T>
                      )}
                    </p>
                  ) : null}
                </div>
              ) : item.needsConsent ? (
                <div role="alert" className="flex flex-col items-start gap-1.5 ps-4.5 pb-1">
                  <p className="text-warning-foreground">
                    <T>This file may contain a password or key. Your tutor does not get it.</T>
                  </p>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => mutate(item, "allowMaterial")}
                  >
                    <T>Use it anyway</T>
                  </Button>
                </div>
              ) : null}
              {item.cut && (
                <span className="ps-4.5 pb-1 text-muted-foreground">
                  <T>First part only</T>
                </span>
              )}
              {task && (
                <div className="ps-4.5 pb-1 wrap-anywhere">{notice(item.sourceId, task, item)}</div>
              )}
            </div>
          );
        })}
        {Array.from(work, ([id, task]) =>
          typeof id === "string" && task.kind !== "removed" ? null : (
            <div key={typeof id === "string" ? id : id.add} className="wrap-anywhere">
              {notice(id, task)}
            </div>
          ),
        )}
        {sourceConflicts && !state.failed && (
          <LearnCompareSources conflicts={sourceConflicts} materials={items} />
        )}
        {state.freshness && !state.failed && (
          <LearnUpdateCheck
            freshness={state.freshness}
            hasPages={items.some((item) => item.page && canCompareMaterial(item))}
          />
        )}
        {state.failed ? (
          <div className="flex flex-wrap items-center justify-between gap-1">
            <T>Could not load your material.</T>
            <Button size="xs" variant="outline" onClick={() => void refresh()}>
              <T>Try again</T>
            </Button>
          </div>
        ) : (
          <p className="pt-0.5 text-muted-foreground">
            {!state.planned ? (
              <T>Your tutor can use it when you ask a question.</T>
            ) : items.length ? (
              <T>
                New material is used in chapters that are not written yet. Finished lessons stay as
                they are.
              </T>
            ) : (
              <T>Add material for upcoming chapters.</T>
            )}
          </p>
        )}
      </div>
      {address && pageReader && (
        <LearnPageDialog
          add={(url) => addPage(url, address)}
          close={() => {
            setAddress(undefined);
            focusRow(address);
          }}
        />
      )}
      {pickerOpen && (
        <LearnPastCoursesDialog
          environmentId={materialClient.environmentId}
          courseUid={owner.courseUid}
          materials={items}
          close={() => setPickerOpen(false)}
          pick={(course) => {
            setPickerOpen(false);
            add([course]);
          }}
        />
      )}
      {reviewed && reviewedWork?.kind === "suggested" && sourceReview && (
        <LearnSourceChangeReviewDialog
          source={reviewed.name}
          result={reviewedWork.result}
          decided={reviewedWork.decided}
          onDecided={(decided) => changeWork(reviewed.sourceId, { ...reviewedWork, decided })}
          bridge={sourceReview}
          close={() => {
            setReviewing(undefined);
            focusRow(reviewed.sourceId);
          }}
        />
      )}
      {removing && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(null);
          }}
        >
          <AlertDialogPopup
            finalFocus={() => {
              focusRow(removing.sourceId);
              return false;
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Remove ${{ name: removing.name }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {removing.kind === "file"
                  ? gt`Finished lessons stay. They will show "File ${{ number: removing.number }} (removed)" as the source. What your tutor already read stays in its chat.`
                  : gt`This removes ${{ course: removing.name }} from this map and your tutor's material. The course and your progress stay.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" onClick={() => setRemoving(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setRemoving(null);
                  mutate(removing, "removeMaterial");
                }}
              >
                <T>Remove</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </ThreadDetailsSection>
  );
}

/** Whether a source's task waits for the learner, rather than runs or went well. */
function workNeedsAttention(task: MaterialWork) {
  switch (task.kind) {
    case "added":
    case "asking":
    case "failed":
    case "removed":
    case "unreadable":
      return true;
    case "checked":
      return task.result.result === "changed" || task.result.result === "no-room";
    case "suggested":
      return task.decided.size < task.result.proposedPatches.length;
    case "checking":
    case "reading":
    case "saving":
    case "suggesting":
      return false;
  }
}

function PageCheck({
  task,
  reader,
  dismiss,
  view,
  remove,
  check,
}: {
  task: Extract<MaterialWork, { kind: "checked" | "unreadable" }>;
  reader: { computer: string };
  dismiss: () => void;
  view: (material: LearnMaterial) => void;
  remove: () => void;
  check: (replace: boolean) => void;
}) {
  const gt = useGT();
  const result = task.kind === "checked" ? task.result : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <p role="status">
        {task.kind === "unreadable" ? (
          <>
            <span className="text-destructive">
              {learnMaterialProblem(gt, task.problem, reader)}
            </span>{" "}
            <T>Your saved copy is still here</T>
          </>
        ) : result?.result === "same" ? (
          <T>The page hasn't changed</T>
        ) : result?.result === "changed" ? (
          <T>This page has changed. You now have both texts.</T>
        ) : result?.result === "already-newest" ? (
          gt`You already have the newest text (File ${{ number: result.existing.number }}).`
        ) : (
          <T>This page has changed, but your list is full.</T>
        )}
      </p>
      {result?.result === "no-room" && (
        <p className="text-muted-foreground">
          <T>If you replace it, finished lessons will no longer open the old text.</T>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {task.kind === "unreadable" && learnPageRecoveries(task.problem).includes("retry") && (
          <Button variant="outline" size="xs" onClick={() => check(false)}>
            <T>Try again</T>
          </Button>
        )}
        {result?.result === "changed" && (
          <>
            <Button variant="outline" size="xs-multiline" onClick={() => view(result.material)}>
              <T>View new text</T>
            </Button>
            <Button variant="ghost-muted" size="xs-multiline" onClick={remove}>
              <T>Remove the old text</T>
            </Button>
          </>
        )}
        {result?.result === "already-newest" && (
          <Button variant="outline" size="xs" onClick={() => view(result.existing)}>
            <T>View it</T>
          </Button>
        )}
        {result?.result === "no-room" && (
          <Button variant="outline" size="xs-multiline" onClick={() => check(true)}>
            <T>Replace the old text</T>
          </Button>
        )}
        <Button variant="ghost-muted" size="xs" onClick={dismiss}>
          <T>Dismiss</T>
        </Button>
      </div>
    </div>
  );
}

export function LearnPastCoursesDialog({
  environmentId,
  courseUid,
  materials,
  title,
  description,
  emptyMessage,
  close,
  pick,
}: {
  environmentId: EnvironmentId;
  courseUid: string;
  materials: readonly LearnMaterial[];
  title?: string | undefined;
  description?: string | undefined;
  emptyMessage?: string | undefined;
  close: () => void;
  pick: (course: LearnLibraryCourse) => void;
}) {
  const query = useAtomValue(learnLibraryQuery({ environmentId, input: {} }));
  const courses = AsyncResult.isSuccess(query)
    ? learnTopicCourses(query.value.courses, query.value.drafts, { courseUid, materials })
    : [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title ?? <T>Past courses</T>}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col text-sm">
            {courses.map((course) => (
              <button
                key={course.courseUid}
                type="button"
                onClick={() => pick(course)}
                className="flex items-center gap-2 rounded-md p-2 text-start hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <MaterialIcon />
                <bdi dir="auto" className="truncate">
                  {course.title}
                </bdi>
              </button>
            ))}
            {!courses.length &&
              (AsyncResult.isInitial(query) ? (
                <T>Loading…</T>
              ) : AsyncResult.isFailure(query) ? (
                <T>Your library is unavailable. Check your connection and try again.</T>
              ) : (
                (emptyMessage ?? <T>No matching material.</T>)
              ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
