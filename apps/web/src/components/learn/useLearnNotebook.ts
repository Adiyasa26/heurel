import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnCreateDraftFromNotesInput,
  LearnDraft,
  LearnNoteRecord,
  LearnSlug,
} from "@heurel/contracts/learn";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { type LearnCallResult, useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";

import { useLearnNoteDeletes, type LearnNoteOutcome } from "./useLearnNotes";

/** Every note of a course, and what the Notebook can do with them. */
export interface LearnNotebookModel {
  /** Undefined until the first list is here. */
  readonly items: ReadonlyArray<LearnNoteRecord> | undefined;
  readonly loadError: string | null;
  /** Private text is still in the course folder, because Heurel could not clean it up. */
  readonly isMoveUnfinished: boolean;
  readonly reload: () => void;
  readonly create: (input: {
    readonly nodeSlug: LearnSlug | undefined;
    readonly body: string;
    readonly isPrivate: boolean;
  }) => Promise<LearnNoteOutcome>;
  readonly update: (note: LearnNoteRecord, body: string) => Promise<LearnNoteOutcome>;
  readonly setPrivate: (note: LearnNoteRecord, isPrivate: boolean) => Promise<LearnNoteOutcome>;
  readonly remove: (note: LearnNoteRecord) => Promise<LearnNoteOutcome>;
  /** Undefined on a server that cannot start a course from notes. */
  readonly createDraft:
    | ((
        input: Omit<LearnCreateDraftFromNotesInput, "workspaceRoot" | "courseId">,
      ) => Promise<LearnCallResult<LearnDraft>>)
    | undefined;
}

/** Null on a server or connection without the Notebook. */
export function useLearnNotebook({
  courseId,
  environmentId,
  onChanged,
  reading,
  revision,
  workspaceRoot,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | undefined;
  /** False in a lesson, where notes can change. The list is read again after it. */
  readonly reading: boolean;
  /** Another value reads the list again. */
  readonly revision: string;
  readonly onChanged: (note: LearnNoteRecord | null) => void;
}): LearnNotebookModel | null {
  const client = useLearnRpcClient(environmentId);
  const { canUseNotes } = useLearnPermissions(environmentId);
  const configs = useServerConfigs();
  const capabilities =
    environmentId === null ? undefined : configs.get(environmentId)?.environment.capabilities;
  const supported = capabilities?.learnNotebook === true;
  const course =
    supported && canUseNotes && workspaceRoot !== null && courseId !== undefined
      ? { workspaceRoot, courseId }
      : null;
  const key = course === null ? null : JSON.stringify([environmentId, workspaceRoot, courseId]);

  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly items: ReadonlyArray<LearnNoteRecord>;
    readonly isMoveUnfinished: boolean;
  } | null>(null);
  const [failure, setFailure] = useState<{ readonly key: string; readonly message: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);

  const changes = useRef(0);
  const pendingDeletes = useLearnNoteDeletes((id) => {
    changes.current += 1;
    setLoaded(
      (current) => current && { ...current, items: current.items.filter((note) => note.id !== id) },
    );
  });
  const load = useStableCallback(async (isCurrent: () => boolean) => {
    if (course === null || key === null) return;
    const before = changes.current;
    const result = await client.getNotebook(course);
    if (!isCurrent()) return;
    if (before !== changes.current) {
      setAttempt((current) => current + 1);
      return;
    }
    if (result.ok) {
      setFailure(null);
      const { isMoveUnfinished = false, items } = result.data;
      setLoaded({ key, items, isMoveUnfinished });
    } else setFailure({ key, message: result.message });
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reads the notes from the server, again after a visit to a lesson and after each change, because the server sorts them
  useEffect(() => {
    if (key === null || !reading) return;
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another attempt or revision asks the server again.
  }, [key, reading, revision, attempt, load]);

  if (course === null || key === null) return null;

  const reload = () => setAttempt((current) => current + 1);
  const settle = (
    result: LearnCallResult<unknown>,
    changed: LearnNoteRecord | null,
  ): LearnNoteOutcome => {
    if (!result.ok) {
      // Another window changed the note, so this one shows an old copy.
      if (result.requestProblem === "note-changed") reload();
      return {
        message: result.message,
        likelySecret: result.requestProblem === "likely-secret",
      };
    }
    reload();
    onChanged(changed);
    return null;
  };

  const current = loaded?.key === key ? loaded : undefined;
  return {
    items: current?.items.filter((note) => !pendingDeletes.includes(note.id)),
    isMoveUnfinished: current?.isMoveUnfinished === true,
    loadError: failure !== null && failure.key === key ? failure.message : null,
    reload,
    create: async ({ body, isPrivate, nodeSlug }) =>
      settle(
        await client.createNote({
          ...course,
          ...(nodeSlug === undefined ? {} : { nodeSlug }),
          body,
          isPrivate,
        }),
        null,
      ),
    update: async (note, body) =>
      settle(
        await client.updateNote({ ...course, noteId: note.id, body, isPrivate: note.isPrivate }),
        note,
      ),
    setPrivate: async (note, isPrivate) =>
      settle(await client.setNotePrivacy({ ...course, noteId: note.id, isPrivate }), note),
    remove: async (note) => settle(await client.deleteNote({ ...course, noteId: note.id }), note),
    createDraft:
      capabilities?.learnCourseFromNotes === true
        ? async (input) => {
            const result = await client.createDraftFromNotes({ ...course, ...input });
            // A note is gone, or became private, since this list was read.
            if (!result.ok) reload();
            return result;
          }
        : undefined,
  };
}
