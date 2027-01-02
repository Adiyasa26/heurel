import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnGetKnownIdeasInput,
  LearnGetKnownIdeasResult,
  LearnPretestAnswer,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  learnKnowledgeQuery,
  type LearnLibraryRpcClient,
  type LearnStudioRpcClient,
} from "~/rpc/learn";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { toRef } from "./useLearnHomeLists";
import { refreshLearnLibrary } from "./useLearnLibrary";

type Offer = NonNullable<LearnGetKnownIdeasResult["offer"]>;

/** What the card says beside or in place of the offer. */
export type LearnKnownIdeaNotice =
  /** Something was not as the learner saw it, so nothing was saved. The offer is read again. */
  | { readonly kind: "changed" }
  /** The other course cannot be read now. */
  | { readonly kind: "source-unavailable" }
  /** Not every answer was right. Nothing was saved, and the lesson goes on. */
  | { readonly kind: "failed" }
  | { readonly kind: "error"; readonly message: string };

const STORAGE_KEY = "heurel:learn-known-ideas-answered:v1";
const MAX_ANSWERED = 500;

function readAnswered(): ReadonlyArray<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

// Also in memory, so an answer holds for this session when the browser keeps nothing.
const answered = new Set<string>();
const isAnswered = (key: string) => answered.has(key) || readAnswered().includes(key);
function markAnswered(key: string) {
  answered.add(key);
  try {
    const others = readAnswered().filter((one) => one !== key);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...others, key].slice(-MAX_ANSWERED)));
  } catch {
    // Storage full or blocked.
  }
}

/**
 * "You may know this already": an offer for the open article when the learner showed the same idea
 * alone in another course. The server decides what is offered and what a pass saves. Here is only
 * that it comes once per chapter.
 */
export function useLearnKnownIdea({
  article,
  chapter,
  client,
  environmentId,
  ideas,
  onPassed,
}: {
  readonly environmentId: EnvironmentId | null;
  /** The open article, or null while there is nothing to ask about. */
  readonly article: LearnGetKnownIdeasInput | null;
  readonly chapter: string | undefined;
  readonly client: Pick<LearnStudioRpcClient, "getKnownIdeas" | "submitKnownIdeas">;
  readonly ideas: Pick<LearnLibraryRpcClient, "joinIdeas" | "keepApart">;
  readonly onPassed: (tree: LearnTreeSnapshot, checkInCounted: boolean) => void;
}) {
  const articleKey = article && JSON.stringify([environmentId, article]);
  const chapterKey =
    article && JSON.stringify([environmentId, article.courseUid, article.workspaceRoot, chapter]);
  const [state, setState] = useState<{
    readonly article: string;
    readonly offer: Offer | undefined;
    readonly notice: LearnKnownIdeaNotice | undefined;
    readonly isBusy: boolean;
  } | null>(null);
  const onScreen = useRef<string | null>(null);

  const look = useStableCallback(async () => {
    if (!article || !articleKey || !chapterKey) return;
    const result = isAnswered(chapterKey) ? null : await client.getKnownIdeas(article);
    if (onScreen.current !== articleKey) return;
    // The learner can have answered the kept offer while this one was on its way.
    const offer = result?.ok && !isAnswered(chapterKey) ? result.data.offer : undefined;
    setState((before) => ({
      article: articleKey,
      offer,
      notice: before?.article === articleKey ? before.notice : undefined,
      isBusy: false,
    }));
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- asks the server about the article on screen; the lesson does not wait for the answer
  useEffect(() => {
    onScreen.current = articleKey;
    void look();
    return () => {
      onScreen.current = null;
    };
  }, [articleKey, look]);

  const shown = state?.article === articleKey ? state : null;
  const update = (patch: Partial<NonNullable<typeof state>>) =>
    setState((before) => (before?.article === articleKey ? { ...before, ...patch } : before));
  const lookAgain = (notice?: LearnKnownIdeaNotice) => {
    update({ notice });
    void look();
  };
  const close = (notice?: LearnKnownIdeaNotice) => {
    if (chapterKey) markAnswered(chapterKey);
    update({ offer: undefined, notice, isBusy: false });
  };
  const answerAsk = async (isSame: boolean) => {
    if (shown?.offer?._tag !== "Ask" || shown.isBusy) return;
    const lesson = toRef(shown.offer.lesson);
    const others = shown.offer.others.map(toRef);
    update({ isBusy: true, notice: undefined });
    const result = isSame
      ? await ideas.joinIdeas({ lessons: [lesson, ...others] })
      : await ideas.keepApart({ lesson, others });
    if (!result.ok) {
      update({ isBusy: false, notice: { kind: "error", message: result.message } });
      return;
    }
    const { outcome } = result.data;
    if (environmentId) {
      refreshLearnLibrary(environmentId);
      appAtomRegistry.refresh(learnKnowledgeQuery({ environmentId, input: { live: false } }));
    }
    if (outcome === "saved") lookAgain();
    else lookAgain({ kind: "changed" });
  };

  const offer = shown?.offer;
  return {
    offer,
    /** The lessons the question names. A joined article is among `others` itself. */
    asked:
      offer?._tag !== "Ask"
        ? []
        : offer.lesson.courseUid === article?.courseUid
          ? offer.others
          : [offer.lesson],
    notice: shown?.notice,
    isBusy: shown?.isBusy ?? false,
    /** "Learn it normally", and closing the notice after a failed check. */
    dismiss: () =>
      offer || shown?.notice?.kind === "failed" ? close() : update({ notice: undefined }),
    sayIsSame: () => answerAsk(true),
    sayIsNotSame: () => answerAsk(false),
    /** False when the answers could not be sent, so they can be sent again. */
    submit: async (answers: ReadonlyArray<LearnPretestAnswer>) => {
      if (article === null || shown?.offer?._tag !== "Check" || shown.isBusy) return false;
      const { sampleRevision, source } = shown.offer;
      update({ isBusy: true, notice: undefined });
      const result = await client.submitKnownIdeas({
        ...article,
        source: toRef(source),
        sampleRevision,
        answers,
        unassisted: true,
      });
      if (!result.ok) {
        update({ isBusy: false, notice: { kind: "error", message: result.message } });
        return false;
      }
      const { data } = result;
      if (data._tag === "Changed") lookAgain({ kind: "changed" });
      else if (data._tag === "SourceUnavailable")
        update({ isBusy: false, notice: { kind: "source-unavailable" } });
      else {
        close(data._tag === "Failed" ? { kind: "failed" } : undefined);
        if (data._tag === "Passed") onPassed(data.tree, data.checkInCounted);
      }
      return true;
    },
  };
}
