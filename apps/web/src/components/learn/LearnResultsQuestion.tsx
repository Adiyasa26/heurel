import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnResultsList } from "@heurel/contracts/learn";
import { useEffect, useEffectEvent, useState } from "react";

import { useLearnStudioStore } from "~/learnStudioStore";
import { type LearnCallResult, useLearnRpcClient } from "~/rpc/learn";

import { LearnResultsDialog } from "./LearnResultsDialog";
import { refreshLearnLibrary } from "./useLearnLibrary";

/** Asks which results a course uses. Mount it to ask, and unmount it on `onClose`. */
export function LearnResultsQuestion({
  environmentId,
  workspaceRoot,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly onClose: () => void;
}) {
  const client = useLearnRpcClient(environmentId);
  const [list, setList] = useState<LearnCallResult<LearnResultsList> | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => client.listResults({ workspaceRoot }).then(setList);
  const loadForEffect = useEffectEvent(load);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reads the sets of results from the environment RPC when the question opens
  useEffect(() => {
    void loadForEffect();
  }, []);

  const choose = async (choiceId: string) => {
    if (!list?.ok || choosing) return;
    setChoosing(true);
    setError(null);
    const { seen } = list.data;
    const result = await client.chooseResults({ workspaceRoot, choiceId, seen });
    setChoosing(false);
    if (result.ok) {
      useLearnStudioStore.getState().reloadResults();
      refreshLearnLibrary(environmentId);
      onClose();
      return;
    }
    setError(result.message);
    // The results changed since the question was shown, so it is asked again.
    if (result.code === "conflict") {
      setList(null);
      await load();
    }
  };

  return (
    <LearnResultsDialog
      list={list}
      choosing={choosing}
      error={error}
      onChoose={(choiceId) => void choose(choiceId)}
      onReload={() => {
        setList(null);
        void load();
      }}
      onClose={onClose}
    />
  );
}
