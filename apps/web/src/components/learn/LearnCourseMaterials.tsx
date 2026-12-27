import type { LearnLibraryCourse, LearnMaterial } from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { learnMaterialLimit, learnTopicCourses } from "@heurel/client-runtime/learn-topic-text";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT } from "gt-react";
import { EllipsisIcon, GlobeIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { pageSite } from "@heurel/shared/pageAddress";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { randomUUID } from "~/lib/utils";
import { LearnMaterialFailure } from "./LearnPageDialog";
import { learnLibraryQuery } from "~/rpc/learn";
import { ThreadDetailsSection } from "../chat/ThreadDetailsSection";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { LearnFileDialog } from "./LearnFileView";
import { LearnMaterialMenu } from "./LearnMaterialMenu";
import { learnMaterialProblem } from "./learnMaterialProblem";
import { MaterialIcon, materialTooltip } from "./LearnTopicReferences";
import type { CourseMaterials, CoursePage } from "./useLearnCourseMaterials";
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

export function LearnCourseMaterials({ state }: { state: CourseMaterials }) {
  const gt = useGT();
  const headingId = useId();
  const locale = useFormattingLocale();
  const { list, refresh, materialClient, changeWork } = state;
  const { pages, progress, error } = state.work;
  const setProgress = (progress: number | null) => changeWork(() => ({ progress }));
  const setPages = (change: (pages: readonly CoursePage[]) => readonly CoursePage[]) =>
    changeWork((work) => ({ pages: change(work.pages) }));
  const [removing, setRemoving] = useState<LearnMaterial | null>(null);
  const [picker, setPicker] = useState<{ replaces?: string } | null>(null);
  const replacement = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  if (!materialClient || (!list && !state.failed)) return null;
  const { actions, owner } = materialClient;
  const items = list?.materials ?? [];
  const change = async (run: () => Promise<string | undefined>) => {
    if (busy) return;
    changeWork(() => ({ progress: 1, error: undefined }));
    const error = await run().catch(() => learnMaterialProblem(gt));
    await refresh();
    changeWork(() => ({ progress: null, error }));
  };
  const dismiss = (id: string) =>
    setPages((current) => current.filter((page) => page.sourceId !== id));
  const addPage = (url: URL) => {
    if (!materialClient.pageReader || busy) return;
    const page = {
      sourceId: randomUUID(),
      url: url.href,
      site: pageSite(url),
      stop: new AbortController(),
    };
    const { sourceId, stop } = page;
    setPages((current) => [...current, page]);
    void change(async () => {
      const limit = learnMaterialLimit(items, { kind: "file" });
      const result = limit
        ? { error: learnMaterialProblem(gt, limit), problem: limit }
        : await addLearnMaterial(
            materialClient,
            gt,
            owner,
            { url: page.url, sourceId },
            setProgress,
            { signal: stop.signal },
          ).catch(() => ({
            error: learnMaterialProblem(gt, "failed", materialClient.pageReader ?? undefined),
            problem: "failed" as const,
          }));
      if (stop.signal.aborted) {
        // The server may have saved the page just before the learner stopped it.
        const failed = await removeLearnMaterial(actions, owner, sourceId);
        if (failed) return learnMaterialProblem(gt, failed.materialProblem);
      } else if (result.error) {
        const failure = { ...page, error: result.error, problem: result.problem };
        setPages((current) =>
          current.map((entry) => (entry.sourceId === sourceId ? failure : entry)),
        );
      } else dismiss(sourceId);
      return undefined;
    });
  };
  const add = (inputs: readonly (File | LearnLibraryCourse)[], replaces?: string) => {
    void change(async () => {
      const kept = items.filter((item) => item.sourceId !== replaces);
      for (const input of inputs) {
        const limit = learnMaterialLimit(
          kept,
          "courseUid" in input ? { kind: "course" } : { kind: "file", sizeBytes: input.size },
        );
        if (limit) return learnMaterialProblem(gt, limit);
        const result = await addLearnMaterial(materialClient, gt, owner, input, setProgress, {
          replaces,
        });
        if (!result.item) return result.error;
        kept.push(result.item);
      }
      return undefined;
    });
  };
  const replace = (item: LearnMaterial) => {
    if (item.kind === "course") setPicker({ replaces: item.sourceId });
    else if (replacement.current) {
      replacement.current.dataset.replaces = item.sourceId;
      replacement.current.click();
    }
  };
  const mutate = (item: LearnMaterial, action: "allowMaterial" | "removeMaterial") => {
    void change(async () => {
      const result = await actions[action]({ owner, sourceId: item.sourceId });
      return result.ok ? undefined : learnMaterialProblem(gt, result.materialProblem);
    });
  };

  return (
    <ThreadDetailsSection
      headingId={headingId}
      title={gt`Your material`}
      actions={
        list && (
          <LearnMaterialMenu
            trigger={
              <Button variant="ghost" size="xs" disabled={busy}>
                <PlusIcon />
                <T>Add</T>
              </Button>
            }
            onFiles={add}
            onPage={materialClient.pageReader ? addPage : undefined}
            onCourses={() => setPicker({})}
          />
        )
      }
    >
      <div className="flex flex-col gap-1 px-2.5 text-xs">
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
        {items.map((item) => (
          <div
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
                : undefined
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
                <MenuPopup align="end">
                  <MenuItem onClick={() => replace(item)}>
                    <RefreshCwIcon />
                    <T>Replace</T>
                  </MenuItem>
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
            {item.missing ? (
              <div className="flex flex-wrap items-center justify-between gap-1 ps-4.5 pb-1 text-destructive">
                <span>
                  <T>File is missing</T>
                </span>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => replace(item)}>
                  <T>Replace</T>
                </Button>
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
          </div>
        ))}
        {pages.map((page, index) =>
          page.error ? (
            <LearnMaterialFailure
              key={page.sourceId}
              first={index === 0}
              announce
              error={page.error}
              page={materialClient.pageReader ? page : undefined}
              problem={page.problem}
              disabled={busy}
              remove={() => dismiss(page.sourceId)}
              replace={(input) => {
                dismiss(page.sourceId);
                if (input instanceof URL) addPage(input);
                else add([input]);
              }}
            />
          ) : (
            <div key={page.sourceId} className="flex items-center gap-1.5">
              <GlobeIcon aria-hidden="true" className="size-3 shrink-0" />
              <span role="status" className="min-w-0 flex-1 wrap-anywhere">
                <bdi dir="ltr">{page.site}</bdi> · <T>Reading…</T>
              </span>
              <Button
                size="xs"
                variant="outline"
                aria-label={gt`Stop reading ${{ site: page.site }}`}
                onClick={() => {
                  page.stop.abort();
                  dismiss(page.sourceId);
                }}
              >
                <T>Stop</T>
              </Button>
            </div>
          ),
        )}
        {busy && !pages.some((page) => !page.error) && (
          <p role="status">
            {progress < 1
              ? gt`Uploading ${{ percent: Math.round(progress * 100) }}%`
              : gt`Reading…`}
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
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
      {picker && (
        <PastCourses
          environmentId={materialClient.environmentId}
          courseUid={owner.courseUid}
          materials={items.filter((item) => item.sourceId !== picker.replaces)}
          close={() => setPicker(null)}
          pick={(course) => {
            setPicker(null);
            add([course], picker.replaces);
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
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Remove ${{ name: removing.name }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {removing.kind === "file"
                  ? gt`Finished lessons stay. They will show "File ${{ number: removing.number }} (removed)" as the source. What your tutor already read stays in its chat.`
                  : gt`Finished lessons stay. What your tutor already read stays in its chat.`}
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

function PastCourses({
  environmentId,
  courseUid,
  materials,
  close,
  pick,
}: {
  environmentId: EnvironmentId;
  courseUid: string;
  materials: readonly LearnMaterial[];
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
          <DialogTitle>
            <T>Past courses</T>
          </DialogTitle>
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
                <bdi className="truncate">{course.title}</bdi>
              </button>
            ))}
            {!courses.length &&
              (AsyncResult.isInitial(query) ? (
                <T>Loading…</T>
              ) : AsyncResult.isFailure(query) ? (
                <T>Your library is unavailable. Check your connection and try again.</T>
              ) : (
                <T>No matching material.</T>
              ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
