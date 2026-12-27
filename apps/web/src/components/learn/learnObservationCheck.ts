import { learnLessonRef } from "@heurel/client-runtime/state/learn";
import type { DesktopLearnCaptureTargetResult } from "@heurel/contracts/ipc";
import type { LearnNodeDocument } from "@heurel/contracts/learn";

import type { LearnRpcClient } from "~/rpc/learn";

import { hasLearnVisualPredicates } from "./learnHandsOn.logic";

/** Outcome of attempting a deterministic UIA/AX check before falling back to tutor Snap. */
export type LearnObservationAttempt =
  | { readonly kind: "recorded"; readonly node: LearnNodeDocument }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "cancelled" }
  | { readonly kind: "fallback" };

/**
 * Captures the locked target window and evaluates the node's UIA/AX predicates first. Returns
 * `fallback` when the capture has no accessibility tree or the predicates are inconclusive so the
 * caller can hand off seamlessly to Snap → "Check this step" with zero penalty.
 */
export async function tryLearnObservationVerify(input: {
  readonly verifyObservation: LearnRpcClient["verifyObservation"];
  readonly workspaceRoot: string;
  readonly node: Pick<
    LearnNodeDocument,
    "courseId" | "slug" | "lessonId" | "resultsKey" | "visualCheck" | "twinRep"
  >;
  readonly canVerifyObservation: boolean;
  readonly captureTargetContext: () => Promise<DesktopLearnCaptureTargetResult>;
}): Promise<LearnObservationAttempt> {
  if (!input.canVerifyObservation || !hasLearnVisualPredicates(input.node)) {
    return { kind: "fallback" };
  }
  const captured = await input.captureTargetContext();
  if (captured.reason === "cancelled") {
    return { kind: "cancelled" };
  }
  const accessibility = captured.captured ? captured.source?.accessibility : undefined;
  if (accessibility === undefined) {
    return { kind: "fallback" };
  }
  const windowTitle = captured.source?.windowTitle ?? captured.windowTitle;
  const verified = await input.verifyObservation({
    workspaceRoot: input.workspaceRoot,
    ...learnLessonRef(input.node),
    observation: accessibility,
    ...(windowTitle !== undefined && windowTitle.trim().length > 0 ? { windowTitle } : {}),
  });
  if (!verified.ok) {
    return { kind: "error", message: verified.message };
  }
  if (verified.data.verdict === "inconclusive" || verified.data.node === undefined) {
    return { kind: "fallback" };
  }
  return { kind: "recorded", node: verified.data.node };
}
