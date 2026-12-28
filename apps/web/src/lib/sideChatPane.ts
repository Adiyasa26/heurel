import { scopeThreadRef } from "@heurel/client-runtime/environment";
import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
} from "@heurel/client-runtime/side-thread";
import type { ThreadId, EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@heurel/contracts/orchestrationV2";
import type { SideThreadOpenTarget } from "@heurel/contracts/settings";

import type { DraftId } from "../composerDraftStore";
import type { ChatFileAttachment } from "../types";

import type { ToolCallDiffTarget } from "../diffPanelStore";
import type { LinkedThreadTarget } from "@heurel/client-runtime/linked-thread";

import { getClientSettings } from "../hooks/useSettings";
import { isElementOfAnyWindow } from "./ownerWindow";
import { openPanelInPlace, rightPanelHostRef, useRightPanelStore } from "../rightPanelStore";
import { isThreadPoppedOut } from "../threadPopoutStore";

/** Whether an event started in the side chat pane (`data-side-chat-pane`), which the main chat ignores. */
export function isInSideChatPane(target: EventTarget | null): boolean {
  return isElementOfAnyWindow(target) && target.closest("[data-side-chat-pane]") !== null;
}

/**
 * Opens an embedded thread's tool diffs and shell commands in its host's diff panel and terminal
 * drawer, since the embedded view hides its own; other panel actions go through `hostRightPanel`.
 * A host outside any thread (the Learn tutor) has a null `hostRef`; a missing handler drops it.
 */
export interface SideChatParentPanel {
  /** The thread whose panel shows the embedded one, or null when no thread hosts it. */
  readonly hostRef: ScopedThreadRef | null;
  readonly openToolDiff?: ((target: ToolCallDiffTarget) => void) | undefined;
  readonly runShellCommand?: ((command: string) => void) | undefined;
  /** Opens a draft or thread the embedded chat starts inside the host instead of on a route. */
  readonly onOpenDraft?:
    | ((opened: { readonly draftId: DraftId; readonly threadId: ThreadId }) => void)
    | undefined;
  /** Opens a thread started by the composer. Return false to use the usual route. */
  readonly onOpenThread?: ((threadRef: ScopedThreadRef) => boolean) | undefined;
  /** Opt in to opening related links in place without changing the host's tutor selection. */
  readonly onOpenRelatedThread?: ((threadRef: ScopedThreadRef) => boolean) | undefined;
  /** Shows a sent file where the host has no right panel of its own for it. */
  readonly onOpenAttachment?:
    | ((environmentId: EnvironmentId, attachment: ChatFileAttachment) => void)
    | undefined;
}

/**
 * Where opening `threadRef` should route. A side chat opens as a tab of its parent and returns the
 * parent; any other thread returns `threadRef`. So does the side chat of a parent in a thread
 * pop-out, which shows no such tab, and for a click in a pop-out (`fromPopout`) a side chat in
 * its own window, which the pop-out's router raises. The main window keeps the parent.
 */
export function resolveThreadOpenRoute(
  threadRef: ScopedThreadRef,
  thread: Pick<OrchestrationV2ThreadShell, "lineage"> | null,
  fromPopout: boolean,
): ScopedThreadRef {
  const parentThreadId = thread?.lineage.sideChat === true ? thread.lineage.parentThreadId : null;
  if (parentThreadId === null) return threadRef;
  const parentRef = scopeThreadRef(threadRef.environmentId, parentThreadId);
  if (isThreadPoppedOut(parentRef) || (fromPopout && isThreadPoppedOut(threadRef))) {
    return threadRef;
  }
  // The caller goes to the parent itself.
  openPanelInPlace(() => useRightPanelStore.getState().openThread(parentRef, threadRef.threadId));
  return parentRef;
}

/**
 * Whether `panelRef`'s right panel can show `threadRef` as a tab: a thread of the same environment
 * that is not the one the panel belongs to. A thread pop-out shows one conversation, so its panel
 * takes none.
 */
function canOpenThreadInPanel(
  threadRef: ScopedThreadRef,
  panelRef: ScopedThreadRef | null,
): panelRef is ScopedThreadRef {
  if (panelRef === null) return false;
  const host = rightPanelHostRef(panelRef);
  return (
    host.environmentId === threadRef.environmentId &&
    host.threadId !== threadRef.threadId &&
    !isThreadPoppedOut(host)
  );
}

/**
 * Opens a side chat or subagent where the click asked: as a tab beside `panelRef`, the thread the
 * click happened in, or on the main screen through `navigate`. Returns where it went.
 */
export function openSideThread(input: {
  readonly threadRef: ScopedThreadRef;
  readonly panelRef: ScopedThreadRef | null;
  readonly intent: SideThreadOpenIntent;
  readonly navigate: (threadRef: ScopedThreadRef) => void;
}): SideThreadOpenTarget {
  const { threadRef, panelRef } = input;
  const target = resolveSideThreadOpenTarget({
    preference: getClientSettings().sideThreadOpenTarget,
    intent: input.intent,
    panelAvailable: canOpenThreadInPanel(threadRef, panelRef),
  });
  if (target === "panel" && panelRef !== null) {
    useRightPanelStore.getState().openThread(panelRef, threadRef.threadId);
  } else {
    input.navigate(threadRef);
  }
  return target;
}

/** Whether `panelRef` has a right panel, the only place a linked environment's thread shows in. */
export const canReadLinkedThread = (
  panelRef: ScopedThreadRef | null,
): panelRef is ScopedThreadRef =>
  panelRef !== null && !isThreadPoppedOut(rightPanelHostRef(panelRef));

/** Opens the read-only view of a linked environment's thread as a tab in `panelRef`'s right panel. */
export function openLinkedThreadRead(input: {
  readonly panelRef: ScopedThreadRef | null;
  readonly target: LinkedThreadTarget;
}) {
  const { panelRef, target } = input;
  if (!canReadLinkedThread(panelRef)) return;
  useRightPanelStore.getState().openLinkedThread(panelRef, target);
}
