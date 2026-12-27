import type { LearnDraft } from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import { create } from "zustand";
import type { LearnCallResult, LearnLibraryRpcClient } from "~/rpc/learn";

const PAUSE_MS = 700;

/**
 * The open draft once its text was typed in, listed as it was on arrival: like an open thread
 * draft, its row holds still until the learner opens something else or sends it.
 */
export const useTypedDraft = create<{
  readonly id: string;
  /** Null keeps a new draft off the shelves. */
  readonly listedAs: LearnDraft | null;
} | null>(() => null);

const isSent = (draft: LearnDraft) =>
  (draft.topic ?? draft.brief?.goal ?? draft.proposal) !== undefined;

/**
 * Keeps typed text as an unsent draft without asking the tutor anything. Writes run one at a time,
 * and a send waits for them, so older text never lands after newer text or after the send.
 */
export function createUnsentTopicSaver({
  draftId,
  draft,
  actions,
  onSaved,
  onError,
}: {
  draftId: string;
  draft: LearnDraft | null;
  actions: Pick<LearnLibraryRpcClient, "ensureDraft" | "updateDraft" | "deleteDraft">;
  onSaved: (draft: LearnDraft, created: boolean) => void;
  onError: (code: Extract<LearnCallResult<unknown>, { ok: false }>["code"]) => void;
}) {
  let known = draft;
  let typed: {
    text: string;
    topicText?: string | undefined;
    modelSelection: ModelSelection | null;
  } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = Promise.resolve();
  let uploads: Promise<unknown> = Promise.resolve();
  let sending = false;
  let left = false;

  const write = async () => {
    if (!typed || sending || (known && isSent(known))) return;
    const { text, topicText, modelSelection } = typed;
    const patch = text
      ? { unsentTopic: text, ...(topicText ? { topicText } : {}) }
      : { clearUnsentTopic: true };
    // Emptied text is often about to be retyped, so its draft goes only when the learner leaves.
    if (!text && (!known || !learnDraftMaterials(known).length)) return;
    const matches = (item: LearnDraft) =>
      item.unsentTopic === (text || undefined) && item.topicText === topicText;
    if (known && matches(known)) return;
    const created = !known;
    if (!known) {
      const result = await actions.ensureDraft({
        draftId,
        ...patch,
        ...(modelSelection ? { modelSelection } : {}),
      });
      if (!result.ok) {
        if (!left) onError(result.code);
        return;
      }
      known = result.data;
    }
    for (let tries = 0; tries < 2; tries += 1) {
      if (isSent(known) || matches(known)) break;
      const result = await actions.updateDraft({
        draftId: known.id,
        expectedRevision: known.revision,
        ...patch,
      });
      if (!result.ok) {
        if (!left) onError(result.code);
        return;
      }
      known = result.data._tag === "Stale" ? result.data.current : result.data.draft;
    }
    if (!left) onSaved(known, created);
  };
  const flush = () => {
    clearTimeout(timer);
    writes = writes.then(write);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, PAUSE_MS);
  };

  const letGo = () => {
    if (useTypedDraft.getState()?.id === draftId) useTypedDraft.setState(null, true);
  };

  const isAbandoned = () => left && typed?.text === "";
  // Uploads end first, outside `writes`: one that still waits for its turn calls `ensure`.
  const drop = async () => {
    // The learner can come back, add another file and leave again meanwhile.
    for (let seen: unknown; seen !== uploads;) {
      seen = uploads;
      await seen;
    }
    writes = writes.then(async () => {
      if (!isAbandoned() || sending || !known || isSent(known)) return;
      if (learnDraftMaterials(known).length) return;
      const result = await actions.deleteDraft({ draftId: known.id, onlyIfEmpty: true });
      if (result.ok) known = null;
    });
    await writes;
    if (isAbandoned() && !sending) letGo();
  };
  const close = () => {
    // `release` closes once the running write is done.
    if (sending) return;
    flush();
    // An emptied draft is on its way out, so its old text never flashes back onto the shelves.
    if (isAbandoned()) void drop();
    else letGo();
  };

  return {
    observe(next: LearnDraft) {
      if (!known || next.revision > known.revision) known = next;
    },
    async ensure(modelSelection: ModelSelection | null) {
      writes = writes.then(async () => {
        if (known || isAbandoned()) return;
        const result = await actions.ensureDraft({
          draftId,
          ...(modelSelection ? { modelSelection } : {}),
        });
        if (!result.ok) {
          if (!left) onError(result.code);
          return;
        }
        known = result.data;
        if (!left) onSaved(known, true);
      });
      await writes;
      return isAbandoned() ? null : known;
    },
    track(upload: Promise<void>) {
      uploads = Promise.allSettled([uploads, upload]);
    },
    type(text: string, modelSelection: ModelSelection | null, topicText?: string) {
      if (useTypedDraft.getState()?.id !== draftId)
        useTypedDraft.setState({ id: draftId, listedAs: known }, true);
      typed = { text: text.trim().replace(/\s+/g, " "), modelSelection, topicText };
      schedule();
    },
    /** Holds autosaves back while another write runs. Resolves to the draft as last saved. */
    async hold() {
      clearTimeout(timer);
      sending = true;
      await writes;
      return known;
    },
    release(saved: LearnDraft | null) {
      sending = false;
      known = saved ?? known;
      if (known && isSent(known)) letGo();
      if (left) close();
      else if (typed) schedule();
    },
    enter() {
      left = false;
    },
    leave() {
      left = true;
      close();
    },
  };
}
