import * as ThreadUndo from "@heurel/client-runtime/state/thread-undo";
import type { LearnDraft } from "@heurel/contracts/learn";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { getMessages, msg } from "gt-react";
import { showThreadUndoNotice } from "~/hooks/showThreadUndoNotice";
import type { LearnLibraryRpcClient } from "~/rpc/learn";

/** Drops an unsent draft without asking, and offers the same undo as a discarded thread draft. */
export async function discardLearnDraft(
  draft: LearnDraft,
  actions: Pick<LearnLibraryRpcClient, "deleteDraft" | "ensureDraft">,
) {
  const claim = ThreadUndo.begin("discard", draft.id);
  const result = await actions.deleteDraft({ draftId: draft.id });
  if (!result.ok) {
    claim.finish();
    return result;
  }
  showThreadUndoNotice({
    action: "Discarded",
    claim,
    failureTitle: msg("Failed to restore draft"),
    undo: async () => {
      const { id, title, unsentTopic, modelSelection } = draft;
      const restored = await actions.ensureDraft({
        draftId: id,
        ...(title ? { title } : {}),
        ...(unsentTopic ? { unsentTopic } : {}),
        ...(modelSelection ? { modelSelection } : {}),
      });
      return restored.ok
        ? AsyncResult.success(undefined)
        : {
            _tag: "Refused" as const,
            message: restored.message || (await getMessages())(msg("An error occurred.")),
          };
    },
  });
  return result;
}
