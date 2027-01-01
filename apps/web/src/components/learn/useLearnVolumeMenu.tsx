import type { ContextMenuItem, ContextMenuSource } from "@heurel/contracts/ipc";
import type { LearnDraft, LearnLibraryCourse } from "@heurel/contracts/learn";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import { DEFAULT_HOSTED_APP_URL } from "@heurel/shared/connectAuth";
import { msg, T, useGT } from "gt-react";
import { EllipsisIcon, HourglassIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { isElectron } from "~/env";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { ensureLocalApi } from "~/localApi";
import type { LearnCallResult } from "~/rpc/learn";
import {
  AlertDialog,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from "../ui/alert-dialog";
import { Dialog, DialogPopup, DialogTitle, DialogHeader, DialogFooter } from "../ui/dialog";
import { Checkbox } from "../ui/checkbox";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { discardLearnDraft } from "./discardLearnDraft";
import { LearnResultsQuestion } from "./LearnResultsQuestion";
import { learnPaperStatus, shelfKey } from "./learnLibrary.logic";
import { type useLearnLibrary, learnRequestError } from "./useLearnLibrary";
import { forgetLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";

type Volume = LearnDraft | LearnLibraryCourse;
type Studio = ReturnType<typeof useLearnLibrary>;
type Action =
  | "pin"
  | "rename"
  | "regenerate"
  | "copy"
  | "archive"
  | "delete"
  | "separate"
  | "results"
  | "link";
type Edit = { item: Volume; title: string; kind: "delete" | "rename" };
function volumeLink(env: string, item: Volume) {
  const url = new URL(
    "id" in item ? "/learn/new" : "/learn",
    isElectron ? DEFAULT_HOSTED_APP_URL : window.location.origin,
  );
  url.searchParams.set("env", env);
  if ("id" in item) url.searchParams.set("draft", item.id);
  else {
    url.searchParams.set("course", item.courseUid);
    url.searchParams.set("view", "map");
    if (item.issue === "duplicate") url.searchParams.set("workspace", item.workspaceRoot);
  }
  return url.href;
}

export function useLearnVolumeMenu(
  studio: Studio,
  onDeleted?: (item: Volume) => void,
  onLink?: () => void,
) {
  const gt = useGT();
  const { actions, permissions: p, refresh } = studio;
  const [edit, setEdit] = useState<Edit | null>(null);
  const [regenerating, setRegenerating] = useState<string[]>([]);
  const [busy, setBusy] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [resultsOf, setResultsOf] = useState<LearnLibraryCourse | null>(null);
  const run = async (item: Volume, request: () => Promise<LearnCallResult<unknown>>) => {
    const key = shelfKey(item);
    setBusy((keys) => [...keys, key]);
    setError(null);
    const result = await request().catch(() => null);
    if (!result?.ok) setError(learnRequestError(gt, result ?? { code: "unknown" }));
    else refresh();
    setBusy((keys) => keys.filter((k) => k !== key));
    return !!result?.ok;
  };
  const controls = (item: Volume, title: string, pinned: boolean, row = false) => {
    const key = shelfKey(item);
    const volumeId = "id" in item ? item.id : item.workspaceRoot;
    const draft = "id" in item ? item : null;
    const course = "courseUid" in item ? item : null;
    const duplicate = course?.issue === "duplicate";
    const archived = course ? course.status === "archived" : !!draft?.archivedAt;
    const pending = busy.includes(key);
    const locked = pending || draft?.phase === "generating";
    const unsent = draft && !archived && learnPaperStatus(draft) === "unsent" ? draft : null;
    const discard = async (listed: LearnDraft) => {
      // The open draft is listed as it was on arrival, and another window can have added files.
      const latest = await actions.getDraft({ draftId: listed.id }).catch(() => null);
      if (!latest?.ok) {
        setError(learnRequestError(gt, latest ?? { code: "unknown" }));
        return;
      }
      const target = latest.data ?? listed;
      if (learnDraftMaterials(target).length) {
        setEdit({ item: target, title, kind: "delete" });
        return;
      }
      if (await run(target, () => discardLearnDraft(target, actions))) onDeleted?.(target);
    };
    const archive = (onlySeparate = false) =>
      run(item, async () => {
        if ("id" in item)
          return actions.setDraftArchived({ draftId: item.id, archived: !archived });
        let courseUid = item.courseUid;
        if (duplicate) {
          const copy = await actions.separateDuplicateCourse({
            courseUid,
            workspaceRoot: item.workspaceRoot,
          });
          if (!copy.ok || onlySeparate) return copy;
          refresh();
          courseUid = copy.data.courseUid;
        }
        return actions.setCourseArchived({ courseUid, archived: !archived });
      });
    const menu = async (position: { x: number; y: number }, source: ContextMenuSource) => {
      if (unsent) {
        const picked = await ensureLocalApi()
          .contextMenu.show(
            [
              {
                id: "discard",
                label: gt`Discard draft`,
                destructive: true,
                disabled: pending || !p.canDeleteDraft,
              },
            ],
            position,
            source,
          )
          .catch(() => null);
        if (picked === "discard" && !pending && p.canDeleteDraft) await discard(unsent);
        return;
      }
      const entries: ContextMenuItem<Action>[] = [
        {
          id: "pin",
          label: pinned ? gt`Unpin` : gt`Pin`,
          disabled: pending || !!studio.arranging || !p.canUpdateShelf || duplicate,
        },
        {
          id: "rename",
          label: gt`Rename`,
          disabled: locked || duplicate || !(draft ? p.canUpdateDraft : p.canRenameCourse),
        },
        {
          id: "regenerate",
          label: gt`Regenerate title`,
          disabled: locked || duplicate || !p.canRegenerateTitle,
        },
        { id: "copy", label: gt`Copy link`, icon: "copy" },
      ];
      if (duplicate)
        entries.push({
          id: "separate",
          label: gt`Make separate`,
          disabled: pending || !p.canSeparateDuplicateCourse,
        });
      if (course && !duplicate)
        entries.push({
          id: "results",
          label: gt`Other results…`,
          disabled:
            pending ||
            !p.canChooseResults ||
            course.issue !== undefined ||
            course.resultsIssue === "newer-app",
        });
      if (onLink && course && !archived && (studio.library?.courses.length ?? 0) > 1)
        entries.push({
          id: "link",
          label: gt`Link a lesson to another course`,
          disabled: pending || !p.canChangeIdeas || course.issue !== undefined,
        });
      entries.push({
        id: "archive",
        label: archived
          ? duplicate
            ? gt`Separate and restore`
            : gt`Restore`
          : duplicate
            ? gt`Separate and archive`
            : gt`Archive`,
        separatorBefore: true,
        disabled:
          locked ||
          !(draft ? p.canSetDraftArchived : p.canSetCourseArchived) ||
          (duplicate && !p.canSeparateDuplicateCourse),
      });
      if (draft || (course?.canDelete && !duplicate))
        entries.push({
          id: "delete",
          label: gt`Delete`,
          destructive: true,
          disabled: locked || !(draft ? p.canDeleteDraft : p.canDeleteCourse),
        });
      setOpenMenu(volumeId);
      const action = await ensureLocalApi()
        .contextMenu.show(entries, position, source)
        .catch(() => null);
      setOpenMenu((current) => (current === volumeId ? null : current));
      if (!action || !entries.some((entry) => entry.id === action && !entry.disabled)) return;
      switch (action) {
        case "copy":
          await writeTextToClipboard(volumeLink(studio.environmentId, item), {
            target: "link",
            unavailableMessage: msg("Clipboard API is unavailable while copying link."),
            failureMessage: msg("Failed to copy link to the clipboard."),
          }).then(
            () => toastManager.add({ type: "success", title: gt`Link copied` }),
            () => setError(gt`Could not copy the link`),
          );
          return;
        case "link":
          onLink?.();
          return;
        case "results":
          setResultsOf(course);
          return;
        case "delete":
        case "rename":
          setEdit({ item, title, kind: action });
          return;
        case "pin":
          await run(item, () => actions.updateShelf({ _tag: "Pin", key, pinned: !pinned }));
          return;
        case "regenerate":
          setRegenerating((keys) => [...keys, key]);
          await run(item, () =>
            actions.regenerateTitle(
              "id" in item
                ? { _tag: "Draft", draftId: item.id }
                : { _tag: "Course", courseUid: item.courseUid },
            ),
          );
          setRegenerating((keys) => keys.filter((k) => k !== key));
          return;
        case "separate":
        case "archive":
          await archive(action === "separate");
      }
    };
    const showMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      void menu({ x: rect.left, y: rect.bottom }, event.detail === 0 ? "keyboard" : "mouse");
    };
    const trigger = {
      "aria-label": gt`Options for ${{ title }}`,
      "aria-haspopup": "menu",
      "aria-expanded": openMenu === volumeId,
      "aria-busy": pending,
      onClick: showMenu,
    } as const;
    return {
      menu,
      locked,
      restore: () => archive(),
      chooseResults: () => setResultsOf(course),
      options:
        unsent && !row ? (
          <SharedTooltipTrigger
            label={gt`Discard draft`}
            render={
              <Button
                variant="ghost-muted"
                size="icon-micro"
                aria-label={gt`Discard ${{ title }}`}
                aria-busy={pending}
                disabled={pending || !p.canDeleteDraft}
                onClick={() => void discard(unsent)}
              >
                {pending ? <HourglassIcon /> : <XIcon />}
              </Button>
            }
          />
        ) : row ? (
          <button
            type="button"
            className="size-6 cursor-pointer rounded font-semibold text-muted-foreground hover:bg-foreground/10"
            {...trigger}
          >
            {pending ? <HourglassIcon className="size-3" /> : "…"}
          </button>
        ) : (
          <Button variant="ghost-muted" size="icon-micro" {...trigger}>
            {pending ? <HourglassIcon /> : <EllipsisIcon />}
          </Button>
        ),
    };
  };
  return {
    controls,
    /** Asks first, and offers to remove the folder of a course that was partly made. */
    askDelete: (item: LearnDraft, title: string) => setEdit({ item, title, kind: "delete" }),
    setError,
    feedback: (
      <>
        {regenerating.length > 0 && (
          <p role="status" className="px-2 text-xs text-muted-foreground">
            <T>Updating library…</T>
          </p>
        )}
        {error && (
          <p role="alert" className="px-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {resultsOf && (
          <LearnResultsQuestion
            environmentId={studio.environmentId}
            workspaceRoot={resultsOf.workspaceRoot}
            onClose={() => setResultsOf(null)}
          />
        )}
        {edit && (
          <VolumeDialog
            edit={edit}
            close={() => setEdit(null)}
            onConfirm={(title, removePartialFolder) => {
              const { item, kind } = edit;
              setEdit(null);
              void run(item, async () => {
                if (kind === "delete")
                  return "id" in item
                    ? actions.deleteDraft({
                        draftId: item.id,
                        ...(item.destination && removePartialFolder
                          ? { removePartialFolder: true }
                          : {}),
                      })
                    : actions.deleteCourse({ courseUid: item.courseUid });
                if ("courseUid" in item)
                  return actions.renameCourse({ courseUid: item.courseUid, title });
                const result = await actions.updateDraft({
                  draftId: item.id,
                  expectedRevision: item.revision,
                  title,
                });
                if (result.ok && result.data._tag === "Stale") {
                  refresh();
                  return { ok: false, code: "conflict", message: "" } as const;
                }
                return result;
              }).then((done) => {
                if (done && kind === "delete" && "courseUid" in item) {
                  forgetLearnUnsavedAnswers(
                    studio.environmentId,
                    item,
                    studio.library?.courses ?? [],
                  );
                }
                if (done && kind === "delete") onDeleted?.(item);
              });
            }}
          />
        )}
      </>
    ),
  };
}

function VolumeDialog({
  edit,
  close,
  onConfirm,
}: {
  edit: Edit;
  close: () => void;
  onConfirm: (title: string, remove: boolean) => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState(edit.title.slice(0, 200));
  const [remove, setRemove] = useState(false);
  const { item } = edit;
  const draft = "id" in item;
  const cancel = (
    <Button type="button" variant="outline" onClick={close}>
      <T>Cancel</T>
    </Button>
  );
  if (edit.kind === "rename")
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) onConfirm(title.trim(), false);
            }}
          >
            <DialogHeader>
              <DialogTitle>{draft ? gt`Rename draft` : gt`Rename course`}</DialogTitle>
            </DialogHeader>
            <div className="p-5">
              <Input
                autoFocus
                aria-label={gt`Title`}
                value={title}
                onFocus={(event) => event.currentTarget.select()}
                maxLength={200}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
            </div>
            <DialogFooter>
              {cancel}
              <Button type="submit" disabled={!title.trim()}>
                <T>Save</T>
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    );
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{draft ? gt`Delete draft?` : gt`Delete course?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {draft
              ? gt`This permanently deletes the draft “${{ title }}” and its planning answers.`
              : item.issue === "missing_folder"
                ? gt`This removes “${{ title }}” from your library. Its folder is missing, so its files stay in learn-files.`
                : gt`This permanently deletes “${{ title }}”, its course folder and its own files. Heurel keeps a safety copy of your results.`}
          </AlertDialogDescription>
          {draft && item.destination && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={remove} onCheckedChange={setRemove} />
              <T>Remove partial course folder</T>
            </label>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          {cancel}
          <Button variant="destructive" onClick={() => onConfirm(title, remove)}>
            {draft ? gt`Delete draft` : gt`Delete course`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
