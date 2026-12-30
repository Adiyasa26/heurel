import type {
  LearnGetNotebookInput,
  LearnLessonNote,
  LearnMaterial,
  LearnMaterialList,
  LearnNoteRecord,
} from "@heurel/contracts/learn";
import type { LearnCitation } from "@heurel/shared/learnCitations";

import type { LearnStudioRpcClient } from "~/rpc/learn";

/** `failed`: nobody can say yet whether the course still has it. */
export type LearnCitationOutcome = "opened" | "missing" | "failed";

/** Opens the learner's file that a tutor's link names. */
export function openLearnSourceCitation(
  materials: {
    readonly list: LearnMaterialList | undefined;
    readonly openFile: (item: LearnMaterial, page?: number) => void;
    readonly show: (sourceId: string) => void;
  },
  { page, sourceId }: Extract<LearnCitation, { readonly kind: "source" }>,
): LearnCitationOutcome {
  if (materials.list === undefined) return "failed";
  const item = materials.list.materials.find((entry) => entry.sourceId === sourceId);
  if (item === undefined || item.missing === true) return "missing";
  // Only a PDF has pages. The number of a part means nothing to the viewer of another file.
  if (item.kind === "file") materials.openFile(item, item.pages === undefined ? undefined : page);
  else materials.show(sourceId);
  return "opened";
}

/** Asks the server, because the tutor can name a note that this window has not loaded. */
export async function findLearnCitedNote(
  client: Partial<Pick<LearnStudioRpcClient, "getNotebook">>,
  course: LearnGetNotebookInput,
  noteId: string,
): Promise<LearnNoteRecord | "missing" | "failed"> {
  const result = await client.getNotebook?.(course);
  if (result?.ok !== true) return "failed";
  return result.data.items.find(({ id }) => id === noteId) ?? "missing";
}

/** Whether the note is in the margin of a lesson. Another one is only in the Notebook. */
export const isLearnNoteInLesson = (
  note: LearnNoteRecord,
): note is LearnLessonNote & { readonly nodeSlug: string } =>
  note.kind !== "journal" && note.nodeSlug !== undefined && note.orphaned !== true;
