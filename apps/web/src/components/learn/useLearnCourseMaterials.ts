import type {
  LearnConnectedCourse,
  LearnMaterial,
  LearnMaterialList,
  LearnMaterialProblem,
  LearnNodeDocument,
  LearnRefreshMaterialResult,
  LearnSuggestChangesFromSourceResult,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { learnHasMaterial } from "@heurel/client-runtime/learn-topic-text";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type LearnCallResult,
  useLearnLibraryPermissions,
  useLearnLibraryRpcClient,
} from "~/rpc/learn";
import { learnMaterialFile, type LearnOpenFile, liveLearnFiles } from "./learnPane.logic";
import { useLearnMaterialUpload, useLearnPageReader } from "./useLearnLibrary";
import type { LearnFreshnessState } from "./useLearnFreshness";
import type { SourceConflicts } from "./useLearnSourceConflicts";

type CoursePage = { url: string; site: string };

export type MaterialWork =
  | { kind: "checking"; stop: AbortController }
  | { kind: "checked"; result: LearnRefreshMaterialResult }
  | { kind: "unreadable"; problem: LearnMaterialProblem | undefined }
  | { kind: "reading"; page: CoursePage; stop: AbortController }
  | { kind: "saving"; progress: number }
  | { kind: "failed"; error: string; page?: CoursePage; problem?: LearnMaterialProblem | undefined }
  | { kind: "added" }
  | { kind: "asking" }
  | { kind: "suggesting"; stop: AbortController }
  | {
      kind: "suggested";
      result: LearnSuggestChangesFromSourceResult;
      decided: ReadonlyMap<string, SourceChangeDecision>;
    }
  | { kind: "removed"; page: boolean };

/** `unplaced`: accepted, but an earlier change took its place in the lesson away. */
export type SourceChangeDecision =
  | "accepted"
  | "discarded"
  | "reverted"
  | "unplaced"
  /** In the lesson itself or in another window. */
  | "decided-elsewhere";
export type SourceChangeAction = "accept" | "discard" | "revert";

// A replacement belongs to the old row. Each addition gets a separate key until it is saved.
export type WorkId = string | { add: string };
type CourseWork = ReadonlyMap<WorkId, MaterialWork>;
const idle: CourseWork = new Map();

export interface CourseMaterialsConnectedBridge {
  readonly enabled: boolean;
  readonly coursesBySourceId: ReadonlyMap<string, LearnConnectedCourse>;
  readonly updatingSourceIds: ReadonlySet<string>;
  readonly canUpdate: boolean;
  readonly onUpdate: (course: { readonly sourceId: string; readonly title: string }) => void;
  readonly onMutated: () => void;
}

/** Set for a course with written lessons, on a server that can suggest changes from a source. */
export interface CourseSourceReviewBridge {
  readonly workspaceRoot: string;
  readonly modelLabel: string | undefined;
  readonly canResolve: boolean;
  readonly lessonTitle: (nodeSlug: string) => string;
  readonly suggest: (
    sourceId: string,
    signal: AbortSignal,
  ) => Promise<LearnCallResult<LearnSuggestChangesFromSourceResult>>;
  readonly resolve: (
    patchId: string,
    action: SourceChangeAction,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  /** Reads the course again after its proposals changed. */
  readonly settle: () => Promise<void>;
}

export function useLearnCourseMaterials(
  environmentId: EnvironmentId | null,
  tree: LearnTreeSnapshot | null,
  details?: {
    open: boolean;
    show: () => void;
    /** Unset while there is no sidebar to show a file in, which then opens in a dialog. */
    openFile: ((file: LearnOpenFile) => void) | undefined;
    onList: (courseUid: string, list: LearnMaterialList) => void;
    connectedCourses?: CourseMaterialsConnectedBridge | undefined;
    sourceReview?: CourseSourceReviewBridge | undefined;
  },
) {
  const actions = useLearnLibraryRpcClient(environmentId);
  const { canChangeMaterial } = useLearnLibraryPermissions(environmentId);
  const upload = useLearnMaterialUpload(environmentId, canChangeMaterial);
  const pageReader = useLearnPageReader(environmentId, canChangeMaterial);
  const refreshReader = useLearnPageReader(environmentId, canChangeMaterial, "learnPageRefresh");
  const courseUid = tree?.courseUid;
  const client =
    environmentId && courseUid && upload
      ? {
          environmentId,
          upload,
          pageReader,
          refreshReader,
          actions,
          owner: { _tag: "Course", courseUid } as const,
        }
      : null;
  const [result, setResult] = useState<{
    environmentId: EnvironmentId;
    courseUid: string;
    list?: LearnMaterialList;
  }>();
  const [works, setWorks] = useState<ReadonlyMap<string, CourseWork>>(new Map());
  const [focus, setFocus] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogFile, setDialogFile] = useState<LearnOpenFile | null>(null);
  const open = details?.open ?? dialogOpen;
  const request = useRef<Promise<void> | null>(null);
  const loaded = useRef<string | null>(null);
  const key = client ? JSON.stringify([environmentId, courseUid]) : null;
  const [dialogKey, setDialogKey] = useState(key);
  if (key !== null && key !== dialogKey) {
    setDialogKey(key);
    setDialogOpen(false);
    setDialogFile(null);
  }
  const refresh = () => {
    if (!client || loaded.current !== key) return;
    const update: Promise<void> = actions
      .listMaterials({ owner: client.owner })
      .then((response) => {
        if (loaded.current !== key) return;
        // A newer request owns the list. Wait for it before offering to open a new source.
        if (request.current !== update) return request.current ?? undefined;
        setResult({
          environmentId: client.environmentId,
          courseUid: client.owner.courseUid,
          ...(response.ok ? { list: response.data } : {}),
        });
        if (response.ok) {
          details?.onList(client.owner.courseUid, response.data);
          if (!key || !response.data.removed.length) return;
          setWorks((current) => {
            const work = current.get(key);
            if (!work) return current;
            const removed = new Set(response.data.removed.map((item) => item.sourceId));
            const kept = new Map(work);
            for (const [id, task] of work) {
              if (typeof id !== "string" || task.kind === "removed") continue;
              if (removed.has(id)) kept.delete(id);
              if (task.kind !== "checked") continue;
              const result = task.result;
              if (result.result === "changed" && removed.has(result.material.sourceId))
                kept.delete(id);
              if (result.result === "already-newest" && removed.has(result.existing.sourceId))
                kept.delete(id);
            }
            return kept.size === work.size ? current : new Map(current).set(key, kept);
          });
        }
      });
    request.current = update;
    return update;
  };
  const read = useEffectEvent(refresh);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- refresh the server's private list on arrival and each time details open
  useEffect(() => {
    const changed = loaded.current !== key;
    loaded.current = key;
    if (open || changed) void read();
  }, [key, open]);

  const current =
    client && result?.environmentId === environmentId && result?.courseUid === courseUid
      ? result
      : undefined;
  const list = current?.list;
  return {
    materialClient: client,
    work: (key && works.get(key)) || idle,
    changeWork: (id: WorkId, next: MaterialWork | undefined) => {
      if (!key) return;
      setWorks((current) => {
        const work = new Map(current.get(key));
        if (next) work.set(id, next);
        else work.delete(id);
        const updated = new Map(current);
        if (work.size) updated.set(key, work);
        else updated.delete(key);
        return updated;
      });
    },
    environmentId,
    courseUid,
    list,
    planned: tree?.nodes.some((node) => node.readiness === "planned") ?? false,
    failed: current !== undefined && !list,
    refresh,
    connectedCourses: details?.connectedCourses,
    sourceReview: details?.sourceReview,
    hasMaterial: learnHasMaterial(list, tree),
    focus,
    clearFocus: () => setFocus(null),
    dialogOpen,
    setDialogOpen,
    openFile: (item: LearnMaterial, page?: number) => {
      if (!client) return;
      const { environmentId, owner } = client;
      const live = list?.materials.find((entry) => entry.sourceId === item.sourceId) ?? item;
      const file = learnMaterialFile(environmentId, owner, live, page);
      if (details?.openFile) details.openFile(file);
      else setDialogFile(file);
    },
    dialogFile:
      dialogFile && (liveLearnFiles([dialogFile], environmentId, courseUid, list)[0] ?? null),
    closeDialogFile: () => setDialogFile(null),
    show: (sourceId: string) => {
      setDialogFile(null);
      setFocus(sourceId);
      if (details) details.show();
      else setDialogOpen(true);
    },
  };
}

export type CourseMaterials = ReturnType<typeof useLearnCourseMaterials> & {
  readonly sourceConflicts?: SourceConflicts | undefined;
  readonly freshness?: LearnFreshnessState | undefined;
};
