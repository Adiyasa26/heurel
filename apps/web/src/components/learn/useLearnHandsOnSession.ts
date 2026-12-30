import { learnLessonRef } from "@heurel/client-runtime/state/learn";
import { useLearnUnsavedText } from "./LearnResultsNotices";
import { useLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";
import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@heurel/contracts/learn";
import { msg, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { desktopLearnOverlay } from "~/lib/desktopLearnOverlay";
import { type LearnCallResult, useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "~/state/environments";

import {
  ungradedCheck,
  canCheckLearnNode,
  isLearnObservationCheck,
  isLearnTwinRepReady,
} from "./learnHandsOn.logic";
import { tryLearnObservationVerify } from "./learnObservationCheck";
import { celebrateLearnNotchCheck, unlockLearnAudioForCheck } from "./learnRewards";
import { clearLearnQuickHelp, useLearnQuickHelp } from "./learnQuickHelpStore";
import { isSameLesson, pickInitialLearnNodeSlug } from "./learnPane.logic";

export interface LearnHandsOnTarget {
  readonly environmentId: string | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | null;
  readonly nodeSlug: string | null;
}

/** The course and node a hands-on surface shows, read from the environment the session names. */
export function useLearnHandsOnSession(target: LearnHandsOnTarget) {
  const m = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // A window opened straight from a URL may name only the workspace, which lives on this host.
  const environmentId =
    target.environmentId === null ? primaryEnvironmentId : EnvironmentId.make(target.environmentId);
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  // A freshly opened window reaches its environment a moment after first render.
  const awaitingConnection =
    environmentId !== null && !connectedEnvironmentIds.includes(environmentId);
  const client = useLearnRpcClient(environmentId);
  const permissions = useLearnPermissions(environmentId);
  const { workspaceRoot, courseId, nodeSlug } = target;

  const [tree, setTree] = useState<LearnTreeSnapshot | null>(null);
  const [node, setNode] = useState<LearnNodeDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const [startingTwinRep, setStartingTwinRep] = useState(false);
  const requestSeq = useRef(0);
  const unsavedText = useLearnUnsavedText();
  const { checkInOrder } = useLearnUnsavedAnswers(environmentId, workspaceRoot, setError);

  const load = async (
    seq: number,
    root: string | null,
    course: string | null,
    preferredSlug: string | null,
  ) => {
    if (root === null) return;
    setLoading(true);
    const treeResult = await client.getTree({
      workspaceRoot: root,
      ...(course === null ? {} : { courseId: course }),
    });
    if (requestSeq.current !== seq) return;
    if (!treeResult.ok) {
      setLoading(false);
      setError(treeResult.message);
      return;
    }
    setTree(treeResult.data);
    const slug =
      treeResult.data.nodes.length > 0
        ? pickInitialLearnNodeSlug(treeResult.data, preferredSlug)
        : (preferredSlug ?? pickInitialLearnNodeSlug(treeResult.data));
    if (slug === null) {
      setLoading(false);
      setError(null);
      setNode(null);
      return;
    }
    const nodeResult = await client.readNode({
      workspaceRoot: root,
      courseId: treeResult.data.courseId,
      nodeSlug: slug,
    });
    if (requestSeq.current !== seq) return;
    setLoading(false);
    if (!nodeResult.ok) {
      setError(nodeResult.message);
      return;
    }
    setError(null);
    setNode(nodeResult.data);
  };

  const loadForEffect = useEffectEvent(
    (seq: number, root: string | null, course: string | null, slug: string | null) =>
      void load(seq, root, course, slug),
  );

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads the session's course and node from the environment RPC when the session target or its connection changes
  useEffect(() => {
    if (awaitingConnection) return;
    const seq = ++requestSeq.current;
    loadForEffect(seq, workspaceRoot, courseId, nodeSlug);
    return () => {
      if (requestSeq.current === seq) requestSeq.current += 1;
    };
  }, [awaitingConnection, workspaceRoot, courseId, nodeSlug]);

  const refresh = async () => {
    if (awaitingConnection) return;
    const seq = ++requestSeq.current;
    await load(seq, workspaceRoot, courseId, nodeSlug);
  };

  const applyNode = async (next: LearnNodeDocument) => {
    // The learner may have switched steps while the answer was on its way.
    setNode((current) => (current !== null && isSameLesson(current, next) ? next : current));
    if (workspaceRoot === null) return;
    const treeResult = await client.getTree({ workspaceRoot, courseId: next.courseId });
    if (!treeResult.ok) return;
    setTree((current) =>
      current === null || current.courseId === treeResult.data.courseId ? treeResult.data : current,
    );
  };

  const canRunCheck = permissions.canRunCheck && node !== null && canCheckLearnNode(node);

  const runCheck = async () => {
    if (workspaceRoot === null || node === null || checking || !canRunCheck) return;
    unlockLearnAudioForCheck();
    setChecking(true);
    setError(null);
    if (isLearnObservationCheck(node)) {
      const outcome = await tryLearnObservationVerify({
        verifyObservation: (input) =>
          checkInOrder(input.nodeSlug, () => client.verifyObservation(input)),
        workspaceRoot,
        node,
        canVerifyObservation: permissions.canVerifyObservation,
        captureTargetContext: () => desktopLearnOverlay.captureTargetContext(),
      });
      if (outcome.kind === "recorded") {
        setChecking(false);
        celebrateLearnNotchCheck(node.status, outcome.node.status);
        await applyNode(outcome.node);
        return;
      }
      if (outcome.kind === "error") {
        setChecking(false);
        setError(outcome.message);
        return;
      }
      if (outcome.kind === "cancelled") {
        setChecking(false);
        return;
      }
      // Predicates were absent or inconclusive: the tutor grades a snap of the target against its rubric.
      await desktopLearnOverlay.snapToTutor({ checkStep: true });
      setChecking(false);
      return;
    }
    const input = { workspaceRoot, ...learnLessonRef(node) };
    const result = await checkInOrder(input.nodeSlug, () => client.runCheck(input));
    setChecking(false);
    if (!result.ok) {
      setError(result.saveProblem ? unsavedText(result.saveProblem) : result.message);
      return;
    }
    if (!ungradedCheck(result.data)) celebrateLearnNotchCheck(node.status, result.data.status);
    await applyNode(result.data);
  };

  const runUploadedFileCheck = async (
    attachmentId: string,
  ): Promise<LearnCallResult<LearnNodeDocument>> => {
    if (workspaceRoot === null || node === null || !canRunCheck) {
      return { ok: false, code: "unavailable", message: m(msg("No course is open.")) };
    }
    setError(null);
    const input = { workspaceRoot, ...learnLessonRef(node), attachmentId };
    const result = await checkInOrder(input.nodeSlug, () => client.runCheck(input));
    if (result.ok) {
      if (!ungradedCheck(result.data)) celebrateLearnNotchCheck(node.status, result.data.status);
      await applyNode(result.data);
    }
    return result;
  };

  const requestHint = async () => {
    if (workspaceRoot === null || node === null || requestingHint || !permissions.canRequestHint) {
      return;
    }
    setRequestingHint(true);
    setError(null);
    const result = await client.requestHint({
      workspaceRoot,
      ...learnLessonRef(node),
    });
    setRequestingHint(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await applyNode(result.data);
  };

  const dismissFailureHelp = async () => {
    const streak = node?.failureEscalation?.consecutiveFailures;
    if (workspaceRoot === null || node === null || streak === undefined || requestingHint) return;
    setRequestingHint(true);
    setError(null);
    const result = await client.dismissEscalation({
      workspaceRoot,
      ...learnLessonRef(node),
      streak,
    });
    setRequestingHint(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await applyNode(result.data);
  };

  const canStartTwinRep = permissions.canStartTwinRep && isLearnTwinRepReady(node);

  const startTwinRep = async () => {
    if (workspaceRoot === null || node === null || startingTwinRep || !canStartTwinRep) return;
    // Starting Rep 2 means the solution is closed, so direct help ends with it.
    clearLearnQuickHelp({ courseId: node.courseId, nodeSlug: node.slug });
    setStartingTwinRep(true);
    setError(null);
    const result = await client.startTwinRep({
      workspaceRoot,
      ...learnLessonRef(node),
    });
    setStartingTwinRep(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await applyNode(result.data);
  };

  const quickHelp = useLearnQuickHelp({
    learnClient: client,
    canRequestHint: permissions.canRequestHint,
    workspaceRoot,
    node,
    onNode: applyNode,
    onError: setError,
  });

  return {
    environmentId,
    tree,
    node,
    loading: loading || (awaitingConnection && workspaceRoot !== null && tree === null),
    error,
    checking,
    requestingHint,
    canRunCheck,
    canRequestHint: permissions.canRequestHint && node !== null && node.hintLevel < 4,
    startingTwinRep,
    canStartTwinRep,
    refresh,
    runCheck,
    runUploadedFileCheck,
    requestHint,
    dismissFailureHelp: permissions.canDismissEscalation ? dismissFailureHelp : undefined,
    startTwinRep,
    quickHelp,
  };
}

export type LearnHandsOnSession = ReturnType<typeof useLearnHandsOnSession>;
