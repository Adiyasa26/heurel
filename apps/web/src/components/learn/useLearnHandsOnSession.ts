import { EnvironmentId } from "@t3tools/contracts";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "~/state/environments";

import { pickInitialLearnNodeSlug } from "./learnPane.logic";

export interface LearnHandsOnTarget {
  readonly environmentId: string | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | null;
  readonly nodeSlug: string | null;
}

/** The course and node a hands-on surface shows, read from the environment the session names. */
export function useLearnHandsOnSession(target: LearnHandsOnTarget) {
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
  const requestSeq = useRef(0);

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
    const slug = preferredSlug ?? pickInitialLearnNodeSlug(treeResult.data);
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the session's course and node from the environment RPC when the session target or its connection changes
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
    setNode(next);
    if (workspaceRoot === null) return;
    const treeResult = await client.getTree({ workspaceRoot, courseId: next.courseId });
    if (treeResult.ok) setTree(treeResult.data);
  };

  const runCheck = async () => {
    if (workspaceRoot === null || node === null || checking || !permissions.canRunCheck) return;
    setChecking(true);
    setError(null);
    const result = await client.runCheck({
      workspaceRoot,
      courseId: node.courseId,
      nodeSlug: node.slug,
    });
    setChecking(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await applyNode(result.data);
  };

  const requestHint = async () => {
    if (workspaceRoot === null || node === null || requestingHint || !permissions.canRequestHint) {
      return;
    }
    setRequestingHint(true);
    setError(null);
    const result = await client.requestHint({
      workspaceRoot,
      courseId: node.courseId,
      nodeSlug: node.slug,
    });
    setRequestingHint(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await applyNode(result.data);
  };

  return {
    environmentId,
    tree,
    node,
    loading: loading || (awaitingConnection && workspaceRoot !== null && tree === null),
    error,
    checking,
    requestingHint,
    canRunCheck: permissions.canRunCheck && node?.hasCheck === true,
    canRequestHint: permissions.canRequestHint && node !== null && node.hintLevel < 4,
    refresh,
    runCheck,
    requestHint,
  };
}

export type LearnHandsOnSession = ReturnType<typeof useLearnHandsOnSession>;
