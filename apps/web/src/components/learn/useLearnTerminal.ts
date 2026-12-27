import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@heurel/contracts/auth";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { focusActiveDrawerTerminal } from "~/lib/terminalFocus";
import { useEnvironmentScope } from "~/state/session";
import { useKnownTerminalSessions, useThreadRunningTerminalIds } from "~/state/terminalSessions";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import { closingTerminalIds } from "../terminal/closingTerminals";
import { useThreadTerminalActions } from "../terminal/useThreadTerminalActions";
import type { LearnTutorController } from "./useLearnTutor";

/**
 * The Learn workspace's terminal drawer. It is the tutor thread's own drawer, so its shells open
 * in the course's project and follow the learner into that thread's chat. Opening it without a
 * tutor thread starts one, as a window snap does.
 */
export function useLearnTerminal(input: {
  readonly environmentId: EnvironmentId | null;
  readonly tutor: LearnTutorController;
  /** The tutor thread could not start; the threads panel shows why. */
  readonly onTutorUnavailable: () => void;
}) {
  const { environmentId, tutor } = input;
  const threadRef =
    environmentId !== null && tutor.activeTutorThreadId !== null
      ? scopeThreadRef(environmentId, tutor.activeTutorThreadId)
      : null;
  const canRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const open = useTerminalUiStateStore(
    (state) =>
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef).terminalOpen,
  );
  const sessionsTarget = {
    environmentId: threadRef?.environmentId ?? null,
    threadId: threadRef?.threadId ?? null,
  };
  const knownSessions = useKnownTerminalSessions(sessionsTarget);
  const runningTerminalIds = useThreadRunningTerminalIds(sessionsTarget);
  const terminalActions = useThreadTerminalActions(threadRef);
  const available = threadRef !== null ? canRead || canOperate : tutor.canUseTutor && canOperate;

  const toggle = async () => {
    if (!available) return;
    const store = useTerminalUiStateStore.getState();
    if (threadRef === null) {
      if (environmentId === null || tutor.busy) return;
      const threadId = await tutor.startNewTutorThread();
      if (threadId === null) {
        input.onTutorUnavailable();
        return;
      }
      // A new thread has no sessions to reuse or collide with.
      const created = scopeThreadRef(environmentId, threadId);
      store.setTerminalOpen(created, true);
      focusActiveDrawerTerminal(created);
      return;
    }
    const { terminalIds } = selectThreadTerminalUiState(
      store.terminalUiStateByThreadKey,
      threadRef,
    );
    if (!open && canOperate && terminalIds.length === 0) {
      // As the chat's toggle: a shell the server already runs for this thread comes first.
      const panelTerminalIds = new Set(
        selectThreadRightPanelState(
          useRightPanelStore.getState().byThreadKey,
          threadRef,
        ).surfaces.flatMap((surface) => (surface.kind === "terminal" ? surface.terminalIds : [])),
      );
      const closingIds = new Set(closingTerminalIds(threadRef));
      const isReusable = (id: string) => !panelTerminalIds.has(id) && !closingIds.has(id);
      const serverTerminalIds = (knownSessions ?? [])
        .filter((session) => session.target.threadId === threadRef.threadId)
        .map((session) => session.target.terminalId);
      const existing = runningTerminalIds.find(isReusable) ?? serverTerminalIds.find(isReusable);
      if (existing !== undefined) {
        store.ensureTerminal(threadRef, existing, { open: true, active: true });
      } else {
        void terminalActions.launchTerminal({
          place: (terminalId) => store.ensureTerminal(threadRef, terminalId, { open: true }),
        })?.result;
      }
    } else {
      store.setTerminalOpen(threadRef, !open);
    }
    focusActiveDrawerTerminal(threadRef);
  };

  return { threadRef, open: threadRef !== null && open, available, toggle };
}
