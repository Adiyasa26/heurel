import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";
import { useRef, useState } from "react";

import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readProjects,
  readThreadShell,
  useQuietThreadShells,
  waitForThreadShell,
} from "~/state/entities";
import { environmentServerConfigsAtom } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "~/types";

import { selectRecentLearnWorkspaceThreads } from "./learnPane.logic";
import {
  learnTutorWorkspaceKey,
  pickLiveLearnTutorThreadId,
  readLearnTutorThreadId,
  writeLearnTutorThreadId,
} from "./learnTutor.logic";

const RECENT_THREAD_LIMIT = 30;
// Untitled, so the server names the thread after its first message like any new chat.
const UNTITLED_THREAD_TITLE = "New thread";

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
 * The AI Tutor of a T3 Learn workspace: an ordinary thread of the project, remembered per
 * workspace in this browser, that the lesson sends prompts to. Any recent thread of the
 * project can be picked as the tutor instead.
 */
export function useLearnTutor(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly workspaceRoot: string | null;
}) {
  const { environmentId, projectId, workspaceRoot } = input;
  const enabled = environmentId !== null && projectId !== null && workspaceRoot !== null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canUseTutor = enabled && canOperate;
  const threads = useQuietThreadShells(enabled);
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const pendingRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workspaceKey = enabled ? learnTutorWorkspaceKey(environmentId, workspaceRoot) : null;
  const [stored, setStored] = useState(() => ({
    key: workspaceKey,
    threadId: workspaceKey === null ? null : readLearnTutorThreadId(workspaceKey),
  }));
  if (stored.key !== workspaceKey) {
    setStored({
      key: workspaceKey,
      threadId: workspaceKey === null ? null : readLearnTutorThreadId(workspaceKey),
    });
  }

  const activeTutorThreadId =
    enabled && stored.key === workspaceKey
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

  const selectTutorThread = (threadId: ThreadId | null) => {
    if (workspaceKey === null) return;
    setStored({ key: workspaceKey, threadId });
    writeLearnTutorThreadId(workspaceKey, threadId);
  };

  const reportFailure = (
    failure: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
    fallback: string,
  ) => {
    if (isAtomCommandInterrupted(failure)) return;
    setError(thrownErrorMessage(squashAtomCommandFailure(failure), m) ?? fallback);
  };

  const sendTurn = async (threadId: ThreadId, prompt: string, titleSeed: string) => {
    if (environmentId === null) return false;
    const shell = readThreadShell(scopeThreadRef(environmentId, threadId));
    if (shell === null) {
      setError(m(msg("The tutor chat is no longer available.")));
      return false;
    }
    const turn = await startThreadTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", text: prompt, attachments: [] },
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
  }): Promise<ThreadId | null> => {
    if (environmentId === null || projectId === null || workspaceKey === null) return null;
    const { modelSelection, runtimeMode } = readTutorThreadSettings(environmentId, projectId);
    if (modelSelection === null) {
      setError(m(msg("No model is available for a tutor chat in this project.")));
      return null;
    }
    const threadId = newThreadId();
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId,
        title: options.title ?? UNTITLED_THREAD_TITLE,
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
    // A thread whose first message failed is dropped; an empty one asked for stays.
    const discard = () =>
      void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } });
    if (!(await waitForThreadShell(scopeThreadRef(environmentId, threadId)))) {
      setError(m(msg("The tutor chat was created, but it did not reach this client.")));
      discard();
      return null;
    }
    if (options.prompt !== undefined) {
      const sent = await sendTurn(threadId, options.prompt, options.titleSeed ?? options.prompt);
      if (!sent) {
        discard();
        return null;
      }
    }
    setStored({ key: workspaceKey, threadId });
    writeLearnTutorThreadId(workspaceKey, threadId);
    return threadId;
  };

  // One tutor command at a time: a second click while one starts would fork a second thread.
  const exclusive = async <A>(fallback: A, run: () => Promise<A>): Promise<A> => {
    if (!canUseTutor || pendingRef.current) return fallback;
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

  const sendToTutor = (request: {
    readonly prompt: string;
    readonly titleSeed: string;
    readonly forceNewThread?: boolean;
  }) =>
    exclusive(false, async () => {
      const existing = request.forceNewThread === true ? null : activeTutorThreadId;
      if (existing !== null) return sendTurn(existing, request.prompt, request.titleSeed);
      const created = await createTutorThread({
        prompt: request.prompt,
        titleSeed: request.titleSeed,
      });
      return created !== null;
    });

  return {
    canUseTutor,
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
    sendToTutor,
  };
}

export type LearnTutorController = ReturnType<typeof useLearnTutor>;
