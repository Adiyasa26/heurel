import { learnHasMaterial } from "@heurel/client-runtime/learn-topic-text";
import type { EnvironmentId, LearnMaterialList, LearnTreeSnapshot } from "@heurel/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLearnLibraryPermissions, useLearnLibraryRpcClient } from "~/rpc/learn";
import { useLearnMaterialUpload } from "./useLearnLibrary";

export function useLearnCourseMaterials(
  environmentId: EnvironmentId | null,
  tree: LearnTreeSnapshot | null,
  details?: { open: boolean; show: () => void },
) {
  const actions = useLearnLibraryRpcClient(environmentId);
  const { canChangeMaterial } = useLearnLibraryPermissions(environmentId);
  const upload = useLearnMaterialUpload(environmentId, canChangeMaterial);
  const courseUid = tree?.courseUid;
  const client =
    environmentId && courseUid && upload
      ? { environmentId, upload, actions, owner: { _tag: "Course", courseUid } as const }
      : null;
  const [result, setResult] = useState<{
    environmentId: EnvironmentId;
    courseUid: string;
    list?: LearnMaterialList;
  }>();
  const [focus, setFocus] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const open = details?.open ?? dialogOpen;
  const request = useRef(0);
  const loaded = useRef<string | null>(null);
  const key = client ? JSON.stringify([environmentId, courseUid]) : null;
  const refresh = async () => {
    if (!client || loaded.current !== key) return;
    const seq = ++request.current;
    const response = await actions.listMaterials({ owner: client.owner });
    if (seq === request.current && loaded.current === key) {
      setResult({
        environmentId: client.environmentId,
        courseUid: client.owner.courseUid,
        ...(response.ok ? { list: response.data } : {}),
      });
    }
  };
  const read = useEffectEvent(refresh);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- refresh the server's private list on arrival and each time details open
  useEffect(() => {
    const changed = loaded.current !== key;
    loaded.current = key;
    if (open || changed) void read();
  }, [key, open]);

  const current =
    client && result?.environmentId === environmentId && result?.courseUid === courseUid
      ? result
      : undefined;
  const list = current?.list;
  return {
    materialClient: client,
    environmentId,
    courseUid,
    list,
    planned: tree?.nodes.some((node) => node.readiness === "planned") ?? false,
    failed: current !== undefined && !list,
    refresh,
    hasMaterial: learnHasMaterial(list, tree),
    focus,
    clearFocus: () => setFocus(null),
    dialogOpen,
    setDialogOpen,
    show: (sourceId: string) => {
      setFocus(sourceId);
      if (details) details.show();
      else setDialogOpen(true);
    },
  };
}

export type CourseMaterials = ReturnType<typeof useLearnCourseMaterials>;
