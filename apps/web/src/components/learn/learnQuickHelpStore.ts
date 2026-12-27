import { learnLessonRef } from "@heurel/client-runtime/state/learn";
import type { DesktopLearnQuickHelp } from "@heurel/contracts/ipc";
import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { createContext, useEffect, useRef, useState } from "react";
import { create } from "zustand";

import {
  desktopLearnOverlay,
  readDesktopLearnOverlayState,
  useDesktopLearnOverlayState,
} from "~/lib/desktopLearnOverlay";
import type { LearnCallResult, LearnRpcClient } from "~/rpc/learn";

import {
  isQuickHelpActive,
  learnQuickHelpBlock,
  quickHelpAfterNodeChange,
} from "./learnTutor.logic";

// Deliberately not persisted: a refresh, restart or session end returns every step to Mastery.
const useLearnQuickHelpStore = create<{ readonly quickHelp: DesktopLearnQuickHelp | null }>()(
  () => ({ quickHelp: null }),
);

function governedByOverlay(courseId: string): boolean {
  const overlay = readDesktopLearnOverlayState();
  return overlay.active && overlay.courseId === courseId;
}

function setLocalQuickHelp(quickHelp: DesktopLearnQuickHelp | null) {
  if (useLearnQuickHelpStore.getState().quickHelp !== quickHelp) {
    useLearnQuickHelpStore.setState({ quickHelp });
  }
}

function setOverlayQuickHelp(update: (current: DesktopLearnQuickHelp | null) => typeof current) {
  const current = readDesktopLearnOverlayState().quickHelp;
  const next = update(current);
  if (next !== current) void desktopLearnOverlay.setQuickHelp(next);
}

/** Turns Quick Help on for one step, where the step's surfaces read it. */
export function setLearnQuickHelp(target: DesktopLearnQuickHelp): void {
  if (governedByOverlay(target.courseId)) {
    void desktopLearnOverlay.setQuickHelp(target);
    return;
  }
  setLocalQuickHelp(target);
}

/** Back to Mastery for `target`'s step, wherever it was on. */
export function clearLearnQuickHelp(target: DesktopLearnQuickHelp): void {
  const sameStep = (quickHelp: DesktopLearnQuickHelp | null) =>
    quickHelp !== null &&
    quickHelp.courseId === target.courseId &&
    quickHelp.nodeSlug === target.nodeSlug;
  if (sameStep(useLearnQuickHelpStore.getState().quickHelp)) setLocalQuickHelp(null);
  setOverlayQuickHelp((current) => (sameStep(current) ? null : current));
}

/** Every way to pick a step calls this: Quick Help never follows the learner to another step. */
export function clearQuickHelpOnNodeChange(nextSlug: string): void {
  setLocalQuickHelp(
    quickHelpAfterNodeChange(useLearnQuickHelpStore.getState().quickHelp, nextSlug),
  );
  setOverlayQuickHelp((current) => quickHelpAfterNodeChange(current, nextSlug));
}

/** What a surface needs to offer Quick Help on its step and show that it is on. */
export interface LearnQuickHelpControl {
  readonly active: boolean;
  /** Why it is off for this step; `permission` when this connection cannot request hints. */
  readonly blocked: "locked" | "capstone" | "permission" | null;
  readonly pending: boolean;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
}

/**
 * Quick Help for the step on screen. Starting it asks the server for the fragment rung once (no
 * mistake, marks the step Assisted); stopping it only returns the tutor to Mastery.
 */
export function useLearnQuickHelp(input: {
  readonly learnClient: Pick<LearnRpcClient, "requestHint">;
  readonly canRequestHint: boolean;
  readonly workspaceRoot: string | null;
  readonly node: Pick<LearnNodeDocument, "courseId" | "slug" | "status" | "kind" | "role"> | null;
  readonly onNode: (node: LearnNodeDocument) => void | Promise<void>;
  readonly onError: (message: string) => void;
}): LearnQuickHelpControl {
  const overlay = useDesktopLearnOverlayState();
  const local = useLearnQuickHelpStore((store) => store.quickHelp);
  const { node, workspaceRoot } = input;
  const nodeKey = node === null ? null : `${node.courseId}/${node.slug}`;
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const pending = pendingKey !== null && pendingKey === nodeKey;
  const shownKey = useRef(nodeKey);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a hint request outlives the step it started on; its result must not land on another step or after unmount
  useEffect(() => {
    shownKey.current = nodeKey;
    return () => {
      shownKey.current = null;
    };
  }, [nodeKey]);
  const active = isQuickHelpActive({
    overlay,
    local,
    courseId: node?.courseId,
    nodeSlug: node?.slug,
  });
  const blocked =
    node === null
      ? null
      : (learnQuickHelpBlock(node) ?? (input.canRequestHint ? null : "permission"));

  const start = async () => {
    if (node === null || workspaceRoot === null || blocked !== null || pending) return;
    const key = nodeKey;
    setPendingKey(key);
    const result: LearnCallResult<LearnNodeDocument> = await input.learnClient.requestHint({
      workspaceRoot,
      ...learnLessonRef(node),
      mode: "quick-help",
    });
    setPendingKey((current) => (current === key ? null : current));
    if (shownKey.current !== key) return;
    if (!result.ok) {
      input.onError(result.message);
      return;
    }
    setLearnQuickHelp({ courseId: node.courseId, nodeSlug: node.slug });
    await input.onNode(result.data);
  };

  const stop = () => {
    if (node !== null) clearLearnQuickHelp({ courseId: node.courseId, nodeSlug: node.slug });
  };

  return { active, blocked, pending, start, stop };
}

/** The page's own Quick Help, for reading outside React. */
export function readLocalLearnQuickHelp(): DesktopLearnQuickHelp | null {
  return useLearnQuickHelpStore.getState().quickHelp;
}

/** The step's Quick Help, for the tutor chats a Learn surface embeds. */
export const LearnQuickHelpContext = createContext<LearnQuickHelpControl | null>(null);
