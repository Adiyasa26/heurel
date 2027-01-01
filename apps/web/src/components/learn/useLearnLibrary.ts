import { useAtomValue } from "@effect/atom-react";
import { useServerConfigs } from "~/state/entities";
import { uploadLearnFile } from "~/lib/learnCheckUpload";
import {
  listLearnDrafts,
  type LearnDraftsState,
  type LearnWritingState,
} from "@heurel/client-runtime/state/learn";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnChapterProblem,
  LearnDraft,
  LearnLibraryCourse,
  LearnShelf,
  LearnLibraryResumeTarget,
} from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  type LearnCallResult,
  type LearnLibraryRpcClient,
  learnLandQuery,
  learnLibraryQuery,
  subscribeLearnDrafts,
  subscribeLearnWriting,
  useLearnLibraryPermissions,
  useLearnLibraryRpcClient,
} from "~/rpc/learn";
import { groupCourses, sortLearnShelf } from "./learnLibrary.logic";
import type { LearnView } from "./learnRouteSearch";
import { useTypedDraft } from "./learnUnsentTopic";

export function refreshLearnLibrary(environmentId: EnvironmentId) {
  appAtomRegistry.refresh(learnLibraryQuery({ environmentId, input: {} }));
  appAtomRegistry.refresh(learnLandQuery({ environmentId, input: { live: false } }));
}

export function resumeSearch(env: EnvironmentId, resume: LearnLibraryResumeTarget) {
  return {
    env,
    course: resume.courseUid,
    workspace: resume.workspaceRoot,
    view: "lesson",
    node: resume.nodeSlug,
  } as const;
}

function useDraftStream(environmentId: EnvironmentId | null) {
  const [live, setLive] = useState<{
    env: EnvironmentId;
    state: LearnDraftsState;
    removed: ReadonlySet<string>;
  } | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- mirror server revisions until this environment leaves the screen
  useEffect(() => {
    if (!environmentId) return;
    let previous: LearnDraftsState | null = null;
    let removed: ReadonlySet<string> = new Set();
    return subscribeLearnDrafts({
      environmentId,
      onChange: (next) => {
        if (
          previous &&
          [...next.values()].some(
            (d) => d.phase === "ready" && previous?.get(d.id)?.phase !== "ready",
          )
        )
          refreshLearnLibrary(environmentId);
        if (previous) {
          const deleted = [...previous.keys()].filter((id) => !next.has(id));
          if (deleted.length) removed = new Set([...removed, ...deleted]);
        }
        previous = next;
        setLive({ env: environmentId, state: next, removed });
      },
    });
  }, [environmentId]);
  return live?.env === environmentId ? live : null;
}

function useWritingStream(environmentId: EnvironmentId | null, refreshLibraryOnFinish = false) {
  const configs = useServerConfigs();
  const capabilities =
    environmentId !== null ? configs.get(environmentId)?.environment.capabilities : undefined;
  const supported = capabilities?.learnChapterWriter === true;
  const includeAutoWrite = capabilities?.learnAutoWriteNextChapter === true;
  const [live, setLive] = useState<{
    env: EnvironmentId;
    state: LearnWritingState;
  } | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- mirror server chapter-writing records until this environment leaves the screen
  useEffect(() => {
    if (!environmentId || !supported) return;
    let previous: LearnWritingState | null = null;
    return subscribeLearnWriting({
      environmentId,
      includeAutoWrite,
      onChange: (next) => {
        if (refreshLibraryOnFinish && previous !== null) {
          for (const key of previous.courses.keys()) {
            if (!next.courses.has(key)) {
              refreshLearnLibrary(environmentId);
              break;
            }
          }
        }
        previous = next;
        setLive({ env: environmentId, state: next });
      },
    });
  }, [environmentId, supported, includeAutoWrite, refreshLibraryOnFinish]);
  return supported && live?.env === environmentId ? live.state : null;
}

/** Reads the environment's live chapter-writing map, sharing Library's stream when inside it. */
export function useLearnWritingState(
  environmentId: EnvironmentId | null,
): LearnWritingState | null {
  const context = use(LearnLibraryContext);
  const shared = context?.environmentId === environmentId && "writing" in context ? context : null;
  const standalone = useWritingStream(shared ? null : environmentId, false);
  return shared ? (shared.writing ?? null) : standalone;
}

export function useLearnShelf(
  environmentId: EnvironmentId,
  saved: LearnShelf | undefined,
  updateShelf: LearnLibraryRpcClient["updateShelf"],
) {
  const [arrangement, setArrangement] = useState<{
    env: EnvironmentId;
    base: LearnShelf | undefined;
    shelf: LearnShelf;
    pending: boolean;
  }>();
  const local =
    arrangement?.env === environmentId && (arrangement.pending || arrangement.base === saved)
      ? arrangement
      : undefined;
  const shelf = local?.shelf ?? saved;
  const arrange = async (keys: readonly string[]) => {
    const included = new Set(keys);
    const order = [...keys, ...(shelf?.order.filter((key) => !included.has(key)) ?? [])];
    setArrangement({
      env: environmentId,
      base: saved,
      shelf: { order, pinned: shelf?.pinned ?? [] },
      pending: true,
    });
    const result = await updateShelf({ _tag: "Arrange", keys }).catch(() => null);
    if (!result?.ok) {
      setArrangement(local);
      return result?.code ?? "unknown";
    }
    setArrangement({
      env: environmentId,
      base: saved,
      shelf: result.data,
      pending: false,
    });
    refreshLearnLibrary(environmentId);
    return null;
  };

  return { shelf, arrange, arranging: local?.pending };
}

export function useLearnMaterialUpload(
  environmentId: EnvironmentId | null,
  canChangeMaterial: boolean,
) {
  const configs = useServerConfigs();
  return environmentId &&
    canChangeMaterial &&
    configs.get(environmentId)?.environment.capabilities.learnMaterials === true
    ? uploadLearnFile
    : null;
}

/** Set where the learner can add a web page: the name of the computer that opens it. */
export function useLearnPageReader(
  environmentId: EnvironmentId | null,
  canChangeMaterial: boolean,
  capability: "learnPages" | "learnPageRefresh" = "learnPages",
) {
  const environment = useServerConfigs().get(environmentId!)?.environment;
  return canChangeMaterial && environment?.capabilities[capability] === true
    ? { computer: environment.label }
    : null;
}

export type LearnPageReader = NonNullable<ReturnType<typeof useLearnPageReader>>;

export function useLearnLibrary(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const client = useLearnLibraryRpcClient(environmentId);
  const permissions = useLearnLibraryPermissions(environmentId);
  const query = useAtomValue(learnLibraryQuery({ environmentId, input: {} }));
  const library = AsyncResult.getOrElse(query, () => null);
  const stream = useDraftStream(environmentId);
  const writing = useWritingStream(environmentId, true);
  const live = stream?.state ?? null;
  const drafts = live
    ? listLearnDrafts(live, { includeArchived: true }).filter((d) => d.phase !== "ready")
    : (library?.drafts ?? []);

  const order = useLearnShelf(environmentId, library?.shelf, client.updateShelf);
  const { shelf } = order;
  const groups = groupCourses(library?.courses ?? []);
  groups.archived = sortLearnShelf(groups.archived, shelf);
  const typed = useTypedDraft();
  const orderedDrafts = sortLearnShelf(drafts, shelf).flatMap((draft) =>
    draft.id !== typed?.id ? [draft] : typed.listedAs ? [typed.listedAs] : [],
  );
  const openCourse = (course: LearnLibraryCourse, view?: LearnView) =>
    navigate({
      to: "/learn",
      search: {
        env: environmentId,
        course: course.courseUid,
        view: view ?? "map",
        ...(course.issue === "duplicate" ? { workspace: course.workspaceRoot } : {}),
      },
    });
  const plan = (draft?: LearnDraft) =>
    navigate({
      to: "/learn/new",
      search: {
        env: environmentId,
        ...(draft ? { draft: draft.id } : {}),
      },
    });
  const home = () => navigate({ to: "/learn", search: { env: environmentId } });
  return {
    environmentId,
    actions: client,
    materialUpload: useLearnMaterialUpload(environmentId, permissions.canChangeMaterial),
    pageReader: useLearnPageReader(environmentId, permissions.canChangeMaterial),
    permissions,
    library,
    live,
    writing,
    removed: stream?.removed,
    groups,
    ...order,
    drafts: orderedDrafts.filter((d) => !d.archivedAt),
    archivedDrafts: orderedDrafts.filter((d) => d.archivedAt),
    failed: AsyncResult.isFailure(query),
    refresh: () => refreshLearnLibrary(environmentId),
    openCourse,
    plan,
    home,
  };
}
export const LearnLibraryContext = createContext<ReturnType<typeof useLearnLibrary> | null>(null);

export function learnChapterError(
  gt: ReturnType<typeof useGT>,
  failure: Pick<Extract<LearnCallResult<unknown>, { ok: false }>, "code" | "chapterProblem">,
) {
  switch (failure.chapterProblem as LearnChapterProblem | undefined) {
    case "archived":
      return gt`Restore this course from the archive before writing the next chapter.`;
    case "duplicate":
      return gt`Separate this copy from the original course before writing the next chapter.`;
    case "tutor-busy":
      return gt`Your tutor is working in this course. Try again once it is free.`;
    case "tutor-stopping":
      return gt`Your previous tutor is still stopping. Try again in a moment.`;
    case "no-tutor":
      return gt`No tutor is connected to write this chapter. Check your tutor connection and try again.`;
    case "missing-folder":
      return gt`This course folder is missing. Reconnect the folder and try again.`;
  }
  return learnRequestError(gt, failure);
}

export function learnRequestError(
  gt: ReturnType<typeof useGT>,
  failure: Pick<Extract<LearnCallResult<unknown>, { ok: false }>, "code" | "draftProblem">,
) {
  switch (failure.draftProblem) {
    case "tutor-stopping":
      return gt`Your old tutor is still stopping. Try again in a moment.`;
    case "no-tutor":
      return gt`No tutor is connected. Check your tutor connection and try again.`;
  }
  switch (failure.code) {
    case "conflict":
      return gt`This item has changed. Review the latest version and try again.`;
    case "not_found":
      return gt`This item is no longer in your library.`;
    case "unavailable":
      return gt`Your library is unavailable. Check your connection and try again.`;
    case "invalid_request":
      return gt`Check your course details and try again.`;
    default:
      return gt`Something went wrong. Please try again.`;
  }
}

export function useLearnDraft(
  environmentId: EnvironmentId,
  target: { draftId: string } | { planningThreadId: ThreadId },
  enabled = true,
) {
  const gt = useGT();
  const context = use(LearnLibraryContext);
  const library = context?.environmentId === environmentId ? context : null;
  const standaloneClient = useLearnLibraryRpcClient(environmentId);
  const client = library?.actions ?? standaloneClient;
  const [lookup, setLookup] = useState<{
    key: string;
    result: LearnCallResult<LearnDraft | null>;
  }>();
  const draftId = "draftId" in target ? target.draftId : undefined;
  const planningThreadId = "planningThreadId" in target ? target.planningThreadId : undefined;
  const key = JSON.stringify([environmentId, draftId, planningThreadId]);
  const result = lookup?.key === key ? lookup.result : undefined;
  const saved = result?.ok ? result.data : undefined;
  const load = useEffectEvent(
    (env: EnvironmentId, id: string | undefined, threadId: ThreadId | undefined) =>
      env === environmentId
        ? client.getDraft(id ? { draftId: id } : { planningThreadId: threadId! })
        : null,
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- fetch the bound draft even when its course has left the library draft list
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void load(environmentId, draftId, planningThreadId)?.then((result) => {
      if (controller.signal.aborted) return;
      setLookup({ key, result });
    });
    return () => controller.abort();
  }, [environmentId, draftId, planningThreadId, key, enabled]);
  const standalone = useDraftStream(!library && saved ? environmentId : null);
  const live = library?.live ?? standalone?.state;
  const id = draftId ?? saved?.id;
  const current = id
    ? live?.get(id)
    : live
      ? Array.from(live.values()).find((d) => d.planningThreadId === planningThreadId)
      : undefined;
  const removed = id && (library?.removed ?? standalone?.removed)?.has(id);
  const draft =
    current && (!saved || current.revision >= saved.revision)
      ? current
      : !current && removed
        ? null
        : saved;
  return {
    draft: enabled ? draft : undefined,
    error: !draft && result && !result.ok ? learnRequestError(gt, result) : null,
  };
}
