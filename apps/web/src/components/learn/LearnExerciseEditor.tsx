import {
  VirtualizedFile,
  type File as FileInstance,
  type FileContents,
  type PostRenderPhase,
} from "@pierre/diffs";
import { Editor, type EditorChangeEvent, type EditorFactory } from "@pierre/diffs/edit";
import { EditProvider, File, Virtualizer } from "@pierre/diffs/react";
import { AuthFilesystemWriteScope } from "@heurel/contracts/auth";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { FileCode2Icon, PlayIcon, SaveIcon, Undo2Icon, WrapTextIcon, XIcon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { DiffWorkerPoolProvider } from "~/components/DiffWorkerPoolProvider";
import { projectFileCacheKey } from "~/components/files/fileContentRevision";
import { resolveCenteredFileLineScrollTop } from "~/components/files/fileLineReveal";
import {
  changeFileSaveSession,
  dropFileDraft,
  flushFileSaveSession,
  saveOverChangedFile,
  useFileSaveSession,
} from "~/components/files/fileSaveSessions";
import {
  FILE_LINK_REVEAL_ATTRIBUTE,
  FILE_LINK_REVEAL_UNSAFE_CSS,
  FileSurfaceAction,
  FileSurfaceFailure,
  FileSurfaceLoading,
} from "~/components/files/fileSurfaceChrome";
import {
  getProjectFileContents,
  setProjectFileQueryData,
  useProjectFileQuery,
} from "~/components/files/projectFilesQueryState";
import SourceFilePreview from "~/components/files/ReadOnlySourcePreview";
import { useEditableAfterHighlight } from "~/components/files/useEditableAfterHighlight";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { useClientSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { resolveDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { isMacPlatform } from "~/lib/utils";
import { useEnvironmentScope } from "~/state/session";

import { isLearnSaveShortcut } from "./learnPane.logic";

export interface LearnExerciseEditorProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  /** The active node's exercise file, offered as a way back after opening another file. */
  readonly exercisePath?: string | undefined;
  readonly revealLine?: number | undefined;
  readonly revealRequestId?: number | undefined;
  readonly hasCheck: boolean;
  readonly canRunCheck: boolean;
  readonly runningCheck: boolean;
  readonly onSaveAndCheck?: (() => void) | undefined;
  readonly onOpenExerciseFile?: (() => void) | undefined;
  readonly onClose: () => void;
}

const REVEAL_MAX_ATTEMPTS = 30;
const SCROLLER_ATTRIBUTE = "data-learn-exercise-scroller";

const createExerciseEditor: EditorFactory<undefined, undefined> = (
  editorType,
  options,
  editStateKey,
) => new Editor(editorType, options, editStateKey);

function exerciseFileContents(
  environmentId: EnvironmentId,
  cwd: string,
  relativePath: string,
  contents: string,
): FileContents {
  return {
    name: relativePath,
    contents,
    cacheKey: `learn-editor:${environmentId}:${projectFileCacheKey(cwd, relativePath, contents)}`,
  };
}

function lineCount(contents: string): number {
  return contents.split(/\r\n|\r|\n/).length;
}

/** Centers a requested line once per request after the virtualizer has measured the file. */
function useExerciseLineReveal(
  revealLine: number | undefined,
  revealRequestId: number | undefined,
) {
  const state = useRef<{ handledRequestId: number | null; frameId: number | null }>({
    handledRequestId: null,
    frameId: null,
  });
  return (
    container: HTMLElement,
    instance: FileInstance<undefined, undefined>,
    phase: PostRenderPhase,
  ) => {
    const reveal = state.current;
    if (phase === "unmount") {
      if (reveal.frameId !== null) cancelAnimationFrame(reveal.frameId);
      reveal.frameId = null;
      return;
    }
    if (
      revealLine === undefined ||
      revealRequestId === undefined ||
      reveal.handledRequestId === revealRequestId ||
      reveal.frameId !== null ||
      !(instance instanceof VirtualizedFile)
    ) {
      return;
    }
    const attempt = (remaining: number) => {
      reveal.frameId = requestAnimationFrame(() => {
        reveal.frameId = null;
        const scroller = container.closest<HTMLElement>(`[${SCROLLER_ATTRIBUTE}]`);
        const contents = instance.file?.contents;
        const line =
          contents === undefined ? null : Math.min(Math.max(1, revealLine), lineCount(contents));
        const estimatedLine = line === null ? undefined : instance.getLinePosition(line);
        if (!scroller || line === null || !estimatedLine) {
          if (remaining > 0 && container.isConnected) attempt(remaining - 1);
          return;
        }
        const root = container.shadowRoot ?? container;
        const rendered = root.querySelector<HTMLElement>(`[data-line="${line}"]`);
        const renderedRect = rendered?.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        scroller.scrollTop = resolveCenteredFileLineScrollTop({
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          viewportTop: viewport.top,
          viewportHeight: scroller.clientHeight,
          fileTop: scroller.scrollTop + container.getBoundingClientRect().top - viewport.top,
          estimatedLine,
          ...(renderedRect && renderedRect.height > 0
            ? { renderedLine: { top: renderedRect.top, height: renderedRect.height } }
            : {}),
        });
        for (const marked of root.querySelectorAll(`[${FILE_LINK_REVEAL_ATTRIBUTE}]`)) {
          marked.removeAttribute(FILE_LINK_REVEAL_ATTRIBUTE);
        }
        rendered?.setAttribute(FILE_LINK_REVEAL_ATTRIBUTE, "");
        reveal.handledRequestId = revealRequestId;
      });
    };
    attempt(REVEAL_MAX_ATTEMPTS);
  };
}

interface EditableExerciseSurfaceProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly contents: string;
  readonly resolvedTheme: "light" | "dark";
  readonly wordWrap: boolean;
  readonly revealLine: number | undefined;
  readonly revealRequestId: number | undefined;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
}

function EditableExerciseSurface({
  environmentId,
  cwd,
  relativePath,
  contents,
  resolvedTheme,
  wordWrap,
  revealLine,
  revealRequestId,
  onPendingChange,
}: EditableExerciseSurfaceProps) {
  const saveTarget = { environmentId, cwd, relativePath };
  useFileSaveSession(saveTarget, onPendingChange);
  // Echoed editor changes keep the file identity; only changes from elsewhere replace the draft.
  const [externalFile, setExternalFile] = useState(() =>
    exerciseFileContents(environmentId, cwd, relativePath, contents),
  );
  const [editedContents, setEditedContents] = useState<string | null>(null);
  if (contents !== (editedContents ?? externalFile.contents)) {
    setExternalFile(exerciseFileContents(environmentId, cwd, relativePath, contents));
    setEditedContents(null);
  }
  const { ready, onPostRender: onEditablePostRender } = useEditableAfterHighlight(externalFile);
  const revealLineOnRender = useExerciseLineReveal(revealLine, revealRequestId);

  const handleEditChange = ({ file }: EditorChangeEvent<"file", undefined, undefined>) => {
    const shown = getProjectFileContents(environmentId, cwd, relativePath) ?? contents;
    if (file.contents === shown) return;
    setEditedContents(file.contents);
    setProjectFileQueryData(environmentId, cwd, relativePath, file.contents, shown);
    changeFileSaveSession(saveTarget, file.contents);
  };

  return (
    <EditProvider createEditor={createExerciseEditor}>
      <Virtualizer
        {...{ [SCROLLER_ATTRIBUTE]: "" }}
        className="min-h-0 flex-1 overflow-auto"
        config={{ overscrollSize: 600, intersectionObserverMargin: 1200 }}
      >
        <File
          file={externalFile}
          edit={ready}
          onEditChange={handleEditChange}
          options={{
            disableFileHeader: true,
            overflow: wordWrap ? "wrap" : "scroll",
            theme: resolveDiffThemeName(resolvedTheme),
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            themeType: resolvedTheme,
            unsafeCSS: FILE_LINK_REVEAL_UNSAFE_CSS,
            onPostRender: (container, instance, phase) => {
              onEditablePostRender(instance.file, phase);
              revealLineOnRender(container, instance, phase);
            },
          }}
          className="min-h-full"
        />
      </Virtualizer>
    </EditProvider>
  );
}

export function LearnExerciseEditor({
  environmentId,
  cwd,
  relativePath,
  exercisePath,
  revealLine,
  revealRequestId,
  hasCheck,
  canRunCheck,
  runningCheck,
  onSaveAndCheck,
  onOpenExerciseFile,
  onClose,
}: LearnExerciseEditorProps) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const defaultWordWrap = useClientSettings((settings) => settings.wordWrap);
  const [wordWrapOverride, setWordWrapOverride] = useState<boolean | null>(null);
  const wordWrap = wordWrapOverride ?? defaultWordWrap;
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const file = useProjectFileQuery(environmentId, cwd, relativePath);
  const [pendingPaths, setPendingPaths] = useState<ReadonlyArray<string>>([]);
  const pendingSave = pendingPaths.includes(relativePath);
  const handlePendingChange = (path: string, pending: boolean) => {
    setPendingPaths((current) =>
      pending
        ? current.includes(path)
          ? current
          : [...current, path]
        : current.filter((candidate) => candidate !== path),
    );
  };

  const data = file.data;
  const isBinary = file.readError?.failure === "binary_file";
  const editable =
    canWriteFiles && data !== null && !data.truncated && data.readOnly !== true && !isBinary;
  const runsCheck = hasCheck && canRunCheck && onSaveAndCheck !== undefined;
  const showsBackToExercise =
    exercisePath !== undefined && relativePath !== exercisePath && onOpenExerciseFile !== undefined;
  const shortcutLabel =
    typeof navigator !== "undefined" && isMacPlatform(navigator.platform) ? "⌘S" : "Ctrl+S";

  const saveAndMaybeCheck = async () => {
    const saved = await flushFileSaveSession({ environmentId, cwd, relativePath });
    if (saved && runsCheck) onSaveAndCheck();
  };

  // Capture runs before the editor, whose keys reach here retargeted from its shadow root.
  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isLearnSaveShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    void saveAndMaybeCheck();
  };

  return (
    <section
      aria-label={gt`Exercise editor`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      onKeyDownCapture={handleKeyDownCapture}
    >
      <div className="flex h-9 min-h-9 shrink-0 items-center gap-1.5 border-b border-border/60 px-2">
        <FileCode2Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <SharedTooltipTrigger
          label={relativePath}
          variant="code"
          render={
            <span className="min-w-0 truncate font-mono text-xs text-foreground">
              {relativePath}
            </span>
          }
        />
        {editable ? (
          pendingSave ? (
            <span
              role="status"
              aria-label={gt`Unsaved changes`}
              className="size-1.5 shrink-0 rounded-full bg-warning"
            />
          ) : (
            <span className="shrink-0 text-2xs text-muted-foreground">
              <T context="status, the file has no unsaved changes">Saved</T>
            </span>
          )
        ) : data !== null ? (
          <Badge size="sm" variant="secondary">
            {gt`Read-only`}
          </Badge>
        ) : null}

        <div className="ms-auto flex shrink-0 items-center gap-1">
          {showsBackToExercise ? (
            <Button size="micro" variant="outline" onClick={onOpenExerciseFile}>
              <Undo2Icon />
              <T>Back to exercise</T>
            </Button>
          ) : null}
          <FileSurfaceAction
            label={wordWrap ? gt`Disable word wrap` : gt`Enable word wrap`}
            pressed={wordWrap}
            onPress={() => setWordWrapOverride(!wordWrap)}
          >
            <WrapTextIcon className="size-3.5" />
          </FileSurfaceAction>
          {editable ? (
            <SharedTooltipTrigger
              label={
                runsCheck
                  ? gt`Save and run the check (${{ shortcut: shortcutLabel }})`
                  : gt`Save (${{ shortcut: shortcutLabel }})`
              }
              render={
                <Button
                  size="micro"
                  variant={runsCheck ? "default" : "outline"}
                  disabled={runsCheck && runningCheck}
                  onClick={() => void saveAndMaybeCheck()}
                >
                  {runsCheck && runningCheck ? (
                    <Spinner size="xs" />
                  ) : runsCheck ? (
                    <PlayIcon />
                  ) : (
                    <SaveIcon />
                  )}
                  {runsCheck ? <T>Save & Check</T> : <T context="verb, saves the file">Save</T>}
                </Button>
              }
            />
          ) : null}
          <FileSurfaceAction
            label={gt({ context: "button, closes the exercise editor" })`Close`}
            onPress={onClose}
          >
            <XIcon className="size-3.5" />
          </FileSurfaceAction>
        </div>
      </div>

      {file.changedOnDisk ? (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs"
        >
          <span className="min-w-48 flex-1 text-muted-foreground">
            <T>The file changed on disk while you were editing. Saving replaces that change.</T>
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={!canWriteFiles || file.isOverwriting}
            onClick={() =>
              saveOverChangedFile({ environmentId, cwd, relativePath }, handlePendingChange)
            }
          >
            <T>Save</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={file.isOverwriting}
            onClick={() => {
              dropFileDraft({ environmentId, cwd, relativePath });
              handlePendingChange(relativePath, false);
              file.refresh();
            }}
          >
            <T>Load the file and drop my changes</T>
          </Button>
        </div>
      ) : null}

      {file.isPending && data === null ? (
        <FileSurfaceLoading />
      ) : isBinary ? (
        <FileSurfaceFailure message={gt`This file is binary and cannot be edited here.`} />
      ) : data === null ? (
        <FileSurfaceFailure
          message={file.error ?? gt`Unable to read this file.`}
          onRetry={file.refresh}
        />
      ) : editable ? (
        <DiffWorkerPoolProvider>
          <EditableExerciseSurface
            key={`${environmentId}:${cwd}:${relativePath}:${resolvedTheme}`}
            environmentId={environmentId}
            cwd={cwd}
            relativePath={relativePath}
            contents={data.contents}
            resolvedTheme={resolvedTheme}
            wordWrap={wordWrap}
            revealLine={revealLine}
            revealRequestId={revealRequestId}
            onPendingChange={handlePendingChange}
          />
        </DiffWorkerPoolProvider>
      ) : (
        <SourceFilePreview
          key={`${environmentId}:${cwd}:${relativePath}`}
          name={relativePath}
          text={data.contents}
          cacheKey={projectFileCacheKey(cwd, relativePath, data.contents)}
          wordWrap={wordWrap}
        />
      )}
    </section>
  );
}
