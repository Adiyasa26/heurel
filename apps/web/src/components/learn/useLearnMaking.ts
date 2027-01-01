import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft, LearnTreeSnapshot } from "@heurel/contracts/learn";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { learnLandQuery, learnTreeQuery } from "~/rpc/learn";

const LOOK_EVERY_MS = 8_000;
const NO_TREE = Atom.make(AsyncResult.initial<LearnTreeSnapshot, never>());

export interface LearnMakingChapter {
  readonly id: string;
  readonly title: string;
  readonly lessons: ReadonlyArray<{
    readonly slug: string;
    readonly title: string;
    readonly isWritten: boolean;
  }>;
}

/** What a tutor has written so far of the course that grows from `draft`. */
export function useLearnMaking(
  environmentId: EnvironmentId,
  draft: LearnDraft | null,
): {
  /** Empty until the tutor has laid the course out. */
  readonly chapters: ReadonlyArray<LearnMakingChapter>;
  readonly written: number;
  readonly total: number;
} {
  const root = draft?.destination?.workspaceRoot;
  const query =
    root === undefined ? null : learnTreeQuery({ environmentId, input: { workspaceRoot: root } });
  const tree = AsyncResult.getOrElse(
    useAtomValue(query ?? NO_TREE) as AsyncResult.AsyncResult<LearnTreeSnapshot, unknown>,
    () => null,
  );
  const isWriting = draft?.phase === "generating";
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a course's folder grows while a tutor writes it, and no event tells
  useEffect(() => {
    if (!query || !isWriting) return;
    const land = learnLandQuery({ environmentId, input: { live: false } });
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      appAtomRegistry.refresh(query);
      appAtomRegistry.refresh(land);
    }, LOOK_EVERY_MS);
    return () => {
      clearInterval(timer);
      // Once more for what was written last.
      appAtomRegistry.refresh(query);
      appAtomRegistry.refresh(land);
    };
  }, [environmentId, isWriting, query]);
  const nodes = tree?.nodes ?? [];
  const isWritten = (node: (typeof nodes)[number]) => node.readiness !== "planned";
  const clusters = tree?.clusters ?? [];
  return {
    chapters: clusters.flatMap(({ id, title }) => {
      const lessons = nodes.filter((node) => node.cluster === id);
      return lessons.length === 0
        ? []
        : [
            {
              id,
              title,
              lessons: lessons.map((node) => ({
                slug: node.slug,
                title: node.title,
                isWritten: isWritten(node),
              })),
            },
          ];
    }),
    written: nodes.filter(isWritten).length,
    total: nodes.length,
  };
}
