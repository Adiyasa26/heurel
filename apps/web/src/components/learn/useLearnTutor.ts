import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ChatAttachment } from "@heurel/contracts/chatAttachment";
import type {
  LearnBriefContextRecord,
  LearnContextRecord,
} from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import { useLearnLibraryPermissions, useLearnLibraryRpcClient } from "~/rpc/learn";
import type { LearnTreeSnapshot, LearnSessionHandoff } from "@heurel/contracts/learn";
import { resolveProjectSettings } from "@heurel/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@heurel/shared/usageLimits";
import { msg, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readProjects,
  readThreadShell,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadShells,
  waitForThreadShell,
} from "~/state/entities";
import { environmentServerConfigsAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { withAmbientContextReference } from "../chat/composerAmbientContext";

import { selectRecentLearnWorkspaceThreads } from "./learnPane.logic";
import {
  buildFreshTutorChatPrompt,
  type LearnTutorRotationReason,
  learnTutorRotationReason,
  learnTutorThreadImages,
  learnTutorCourseKey,
  learnTutorWorkspaceKey,
  pickLiveLearnTutorThreadId,
  prepareLearnTutorTurnForModelCapabilities,
  readLearnTutorThreadId,
  resolveLearnTutorModelImageInput,
  subscribeLearnTutorThreadSelection,
  writeLearnTutorThreadId,
} from "./learnTutor.logic";

const RECENT_THREAD_LIMIT = 30;

/** A project other than the workspace's own that a tutor thread can start in. */
export interface LearnTutorProjectTarget {
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
}
// Untitled, so the server names the thread after its first message like any new chat.
const UNTITLED_THREAD_TITLE = "New thread";
const FRESH_TUTOR_TITLE_SEED = "Fresh tutor chat";

/** The project's configured tutor model selection without applying rate-limit fallback. */
export function readTutorExplicitModelSelection(
  environmentId: EnvironmentId,
  projectId: ProjectId,
) {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = config?.providers ?? [];
  const project = readProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const projectSettings = resolveProjectSettings(settings, projectId, project);
  return (
    projectSettings.settings.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId) ??
    undefined
  );
}

/** The project's new-thread model and permission mode, read when a tutor thread starts. */
function readTutorThreadSettings(environmentId: EnvironmentId, projectId: ProjectId) {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = config?.providers ?? [];
  const project = readProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const projectSettings = resolveProjectSettings(settings, projectId, project);
  const { selection } = resolveNewThreadModelSelection({
    defaultSelection:
      projectSettings.settings.defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: Date.now(),
  });
  return { modelSelection: selection, runtimeMode: projectSettings.settings.defaultRuntimeMode };
}

/**
 * The AI Tutor of a Heurel workspace: an ordinary thread of the project, remembered per
 * workspace in this browser, that the lesson sends prompts to. Any recent thread of the
 * project can be picked as the tutor instead.
 */
export function useLearnTutor(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly workspaceRoot: string | null;
  /** The open course's stable id; a tutor remembered under it survives a moved workspace. */
  readonly courseId?: string | null | undefined;
  readonly tree?: LearnTreeSnapshot | null;
}) {
  const { environmentId, projectId, workspaceRoot } = input;
  const m = useMessages();
  const enabled = environmentId !== null && projectId !== null && workspaceRoot !== null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canUseTutor = enabled && canOperate;
  const { tree } = input;
  const library = useLearnLibraryRpcClient(environmentId);
  const { canRecordCourseOpened } = useLearnLibraryPermissions(environmentId);
  const excluded = (id: ThreadId) =>
    tree?.authoringThreadIds?.includes(id) || tree?.planningThreadId === id;
  const allThreads = useQuietThreadShells(false, enabled);
  const threads =
    tree?.authoringThreadIds?.length || tree?.planningThreadId
      ? allThreads.filter((thread) => !excluded(thread.id))
      : allThreads;
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const pendingRef = useRef(false);
  const taggedTutorThreadsRef = useRef(new Set<string>());
  const taggingTutorThreadsRef = useRef(
    new Map<string, Promise<AtomCommandResult<unknown, unknown>>>(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workspaceKey = enabled ? learnTutorWorkspaceKey(environmentId, workspaceRoot) : null;
  const courseKey =
    enabled && input.courseId ? learnTutorCourseKey(environmentId, input.courseId) : null;
  // A new server selection supersedes the previous local fallback, including after a move.
  const storeKey =
    workspaceKey === null
      ? null
      : `${workspaceKey}\u0001${courseKey ?? ""}\u0001${tree?.tutorThreadId ?? ""}`;
  const readStored = () =>
    workspaceKey === null
      ? null
      : (tree?.tutorThreadId ??
        readLearnTutorThreadId(workspaceKey) ??
        (courseKey === null ? null : readLearnTutorThreadId(courseKey)));
  const [stored, setStored] = useState(() => ({ key: storeKey, threadId: readStored() }));
  if (stored.key !== storeKey) {
    setStored({ key: storeKey, threadId: readStored() });
  }

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- syncs tutor thread selections written outside this workspace view (command palette or route redirects)
  useEffect(() => {
    if (workspaceKey === null) return;
    return subscribeLearnTutorThreadSelection((changedKey, threadId) => {
      if (changedKey === workspaceKey) {
        setStored({ key: storeKey, threadId });
      }
    });
  }, [workspaceKey, storeKey]);

  const ensureTutorThreadTagged = (
    threadId: ThreadId,
  ): Promise<AtomCommandResult<unknown, unknown>> | null => {
    if (environmentId === null) return null;
    const key = `${environmentId}\u0001${threadId}`;
    if (taggedTutorThreadsRef.current.has(key)) return null;
    const inFlight = taggingTutorThreadsRef.current.get(key);
    if (inFlight) return inFlight;
    const request = updateThreadMetadata({
      environmentId,
      input: { threadId, learnTutor: true },
    }).then((result) => {
      taggingTutorThreadsRef.current.delete(key);
      if (result._tag === "Success") {
        taggedTutorThreadsRef.current.add(key);
      }
      return result;
    });
    taggingTutorThreadsRef.current.set(key, request);
    return request;
  };

  const rememberTutorThread = (threadId: ThreadId | null) => {
    if (workspaceKey === null || (threadId && excluded(threadId))) return;
    if (threadId) {
      void ensureTutorThreadTagged(threadId);
    }
    if (
      threadId &&
      tree &&
      workspaceRoot &&
      canRecordCourseOpened &&
      stored.threadId !== threadId
    ) {
      void library
        .recordCourseOpened({
          workspaceRoot,
          ...(tree.courseUid ? { courseUid: tree.courseUid } : {}),
          tutorThreadId: threadId,
        })
        .then((result) => {
          if (!result.ok) setError(result.message);
        });
    }
    setStored({ key: storeKey, threadId });
    writeLearnTutorThreadId(workspaceKey, threadId);
    if (courseKey !== null) writeLearnTutorThreadId(courseKey, threadId);
  };

  const serverTutor =
    enabled && tree?.tutorThreadId && !excluded(tree.tutorThreadId)
      ? scopeThreadRef(environmentId, tree.tutorThreadId)
      : null;
  useOpenThreadFamily(
    serverTutor,
    serverTutor !== null &&
      !threads.some((t) => t.environmentId === environmentId && t.id === serverTutor.threadId),
  );
  const activeTutorThreadId =
    enabled && tree !== null && stored.key === storeKey
      ? pickLiveLearnTutorThreadId({
          storedThreadId: stored.threadId,
          threads,
          environmentId,
          projectId,
        })
      : null;
  const recentProjectThreads = enabled
    ? selectRecentLearnWorkspaceThreads(
        threads.filter((thread) => thread.deletedAt === null),
        { environmentId, id: projectId },
        RECENT_THREAD_LIMIT,
      )
    : [];

  const selectTutorThread = rememberTutorThread;

  const reportFailure = (
    failure: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
    fallback: string,
  ) => {
    if (isAtomCommandInterrupted(failure)) return;
    setError(thrownErrorMessage(squashAtomCommandFailure(failure), m) ?? fallback);
  };

  // The learn record rides on the turn as a referenced context chip, as the embedded composer sends it.
  const sendTurn = async (
    threadId: ThreadId,
    prompt: string,
    titleSeed: string,
    learnContext: LearnTurnContext | null = null,
    attachments: ReadonlyArray<ChatAttachment> = [],
  ) => {
    if (environmentId === null) return false;
    const shell = readThreadShell(scopeThreadRef(environmentId, threadId));
    if (shell === null) {
      setError(m(msg("The tutor chat is no longer available.")));
      return false;
    }
    const tagging = ensureTutorThreadTagged(threadId);
    if (tagging !== null) {
      const tagged = await tagging;
      if (tagged._tag === "Failure") {
        reportFailure(tagged, m(msg("Could not send the message to the tutor.")));
        return false;
      }
    }
    const providers =
      appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.providers ?? [];
    const prepared = prepareLearnTutorTurnForModelCapabilities({
      prompt,
      attachments,
      imageInput: resolveLearnTutorModelImageInput({
        modelSelection: shell.modelSelection,
        providers,
      }),
    });
    const turn = await startThreadTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: [...prepared.attachments],
          text: withAmbientContextReference(prepared.prompt, learnContext),
          ...(learnContext === null ? {} : { context: { version: 1, records: [learnContext] } }),
        },
        titleSeed,
        runtimeMode: shell.runtimeMode,
        interactionMode: shell.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    if (turn._tag === "Failure") {
      reportFailure(turn, m(msg("Could not send the message to the tutor.")));
      return false;
    }
    return true;
  };

  const createTutorThread = async (options: {
    readonly title?: string | undefined;
    readonly prompt?: string | undefined;
    readonly titleSeed?: string | undefined;
    readonly learnContext?: LearnTurnContext | null | undefined;
    readonly modelSelection?: ModelSelection | undefined;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    readonly target?: LearnTutorProjectTarget | undefined;
  }): Promise<ThreadId | null> => {
    if (environmentId === null) return null;
    const targetProjectId = options.target?.projectId ?? projectId;
    const targetKey =
      options.target === undefined
        ? workspaceKey
        : learnTutorWorkspaceKey(environmentId, options.target.workspaceRoot);
    if (targetProjectId === null || targetKey === null) return null;
    const { modelSelection: defaultSelection, runtimeMode } = readTutorThreadSettings(
      environmentId,
      targetProjectId,
    );
    const modelSelection = options.modelSelection ?? defaultSelection;
    if (modelSelection === null) {
      setError(m(msg("No tutor is available for this course. Check your tutor connections.")));
      return null;
    }
    const threadId = newThreadId();
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: targetProjectId,
        title: options.title ?? UNTITLED_THREAD_TITLE,
        learnTutor: true,
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
        createdAt: new Date().toISOString(),
      },
    });
    if (created._tag === "Failure") {
      reportFailure(created, m(msg("Could not start a tutor chat.")));
      return null;
    }
    taggedTutorThreadsRef.current.add(`${environmentId}\u0001${threadId}`);
    // A thread whose first message failed is dropped; an empty one asked for stays.
    const discard = () =>
      void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } });
    if (!(await waitForThreadShell(scopeThreadRef(environmentId, threadId)))) {
      setError(m(msg("The tutor chat was created, but it did not reach this client.")));
      discard();
      return null;
    }
    if (options.prompt !== undefined) {
      const sent = await sendTurn(
        threadId,
        options.prompt,
        options.titleSeed ?? options.prompt,
        options.learnContext ?? null,
        options.attachments ?? [],
      );
      if (!sent) {
        discard();
        return null;
      }
    }
    if (options.learnContext?.kind === "learn-brief") return threadId;
    if (targetKey === workspaceKey) rememberTutorThread(threadId);
    else writeLearnTutorThreadId(targetKey, threadId);
    return threadId;
  };

  // One tutor command at a time: a second click while one starts would fork a second thread.
  const exclusive = async <A>(
    fallback: A,
    run: () => Promise<A>,
    allowed: boolean = canUseTutor,
  ): Promise<A> => {
    if (!allowed || pendingRef.current) return fallback;
    pendingRef.current = true;
    setBusy(true);
    setError(null);
    const result = await run().catch((cause: unknown) => {
      setError(thrownErrorMessage(cause, m) ?? m(msg("The tutor request failed.")));
      return fallback;
    });
    pendingRef.current = false;
    setBusy(false);
    return result;
  };

  const startNewTutorThread = (options?: {
    readonly title?: string;
    readonly prompt?: string;
    readonly titleSeed?: string;
  }) => exclusive<ThreadId | null>(null, () => createTutorThread(options ?? {}));

  /** "Fresh tutor chat, same progress": a new tutor thread opened from the last session handoff. */
  const startFreshTutorThread = (seed: {
    readonly handoff: LearnSessionHandoff | null;
    readonly learnContext: LearnContextRecord | null;
  }) =>
    exclusive<ThreadId | null>(null, () =>
      createTutorThread({
        prompt: buildFreshTutorChatPrompt(seed.handoff),
        titleSeed: seed.handoff?.summary.trim() || FRESH_TUTOR_TITLE_SEED,
        learnContext: seed.learnContext,
      }),
    );

  const sendToTutor = (request: {
    readonly prompt: string;
    readonly titleSeed: string;
    readonly forceNewThread?: boolean;
    readonly learnContext?: LearnTurnContext | null;
    readonly modelSelection?: ModelSelection | undefined;
    readonly attachments?: ReadonlyArray<ChatAttachment>;
  }) =>
    exclusive<ThreadId | null>(null, async () => {
      const existing = request.forceNewThread === true ? null : activeTutorThreadId;
      const learnContext = request.learnContext ?? null;
      const attachments = request.attachments ?? [];
      if (existing !== null) {
        const sent = await sendTurn(
          existing,
          request.prompt,
          request.titleSeed,
          learnContext,
          attachments,
        );
        return sent ? existing : null;
      }
      return createTutorThread({
        prompt: request.prompt,
        titleSeed: request.titleSeed,
        learnContext,
        modelSelection: request.modelSelection,
        attachments,
      });
    });

  /** Starts a tutor thread in another project of this environment, such as a new course folder. */
  const startTutorThreadIn = (
    target: LearnTutorProjectTarget,
    request: {
      readonly prompt: string;
      readonly titleSeed: string;
      readonly learnContext?: LearnTurnContext | null | undefined;
      readonly modelSelection?: ModelSelection | undefined;
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    },
  ) =>
    exclusive<ThreadId | null>(
      null,
      () =>
        createTutorThread({
          prompt: request.prompt,
          titleSeed: request.titleSeed,
          learnContext: request.learnContext,
          modelSelection: request.modelSelection,
          attachments: request.attachments,
          target,
        }),
      environmentId !== null && canOperate,
    );

  return {
    canUseTutor,
    canStartTutorElsewhere: environmentId !== null && canOperate,
    activeTutorThreadId,
    recentProjectThreads,
    busy,
    error,
    clearError: () => setError(null),
    isLiveThread: (threadId: ThreadId) =>
      enabled &&
      pickLiveLearnTutorThreadId({
        storedThreadId: threadId,
        threads,
        environmentId,
        projectId,
      }) !== null,
    selectTutorThread,
    startNewTutorThread,
    startFreshTutorThread,
    sendToTutor,
    startTutorThreadIn,
  };
}

/** A record a tutor turn carries: the step it is about, or the brief behind a course request. */
type LearnTurnContext = LearnContextRecord | LearnBriefContextRecord;

export type LearnTutorController = ReturnType<typeof useLearnTutor>;

/**
 * Why the shown tutor chat should rotate to a fresh one: it holds enough snaps, or its last
 * turn failed on the context limit. Mount only where the chat itself already streams the thread.
 */
export function useLearnTutorRotationReason(
  threadRef: ScopedThreadRef | null,
): LearnTutorRotationReason | null {
  const shell = useQuietThreadShell(threadRef);
  const projection = useQuietThreadProjection(threadRef);
  if (threadRef === null) return null;
  return learnTutorRotationReason({
    imageCount: projection === null ? 0 : learnTutorThreadImages(projection.projection).size,
    lastError: shell?.runtime?.lastError,
    lastErrorCode: shell?.runtime?.lastErrorCode,
  });
}
