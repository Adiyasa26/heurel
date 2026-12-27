import type { LearnLibraryCourse } from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import { type RefObject, use, useState, useId, useRef } from "react";
import {
  learnTopicCourses,
  learnTopicSuggestions,
  LEARN_LESSON_REFERENCE_KIND,
  LEARN_MATERIAL_REFERENCE_KIND,
  type LearnTopicSuggestion,
} from "@heurel/client-runtime/learn-topic-text";
import { detectComposerTrigger } from "~/composer-logic";
import { useTheme } from "~/hooks/useTheme";
import { learnTreeQuery } from "~/rpc/learn";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { ComposerCommandMenu, composerSuggestionOptionId } from "../chat/ComposerCommandMenu";
import { ComposerCommandMenuLayer } from "../chat/ComposerCommandMenuLayer";
import { LearnLibraryContext } from "./useLearnLibrary";
import { MaterialIcon } from "./LearnTopicReferences";
import type { LearnTopicState } from "./useLearnTopic";

type TreeInputs = {
  environmentId: EnvironmentId;
  courses: Pick<LearnLibraryCourse, "workspaceRoot" | "courseId">[];
};
/** Keyed by text: an atom made in render would start every query again on each render. */
const courseTrees = Atom.family((key: string) => {
  const inputs: TreeInputs | null = JSON.parse(key);
  return Atom.make((get) =>
    (inputs?.courses ?? []).map(({ workspaceRoot, courseId }) =>
      AsyncResult.getOrElse(
        get(
          learnTreeQuery({
            environmentId: inputs!.environmentId,
            input: { workspaceRoot, courseId, showsResultsIssue: true },
          }),
        ),
        () => null,
      ),
    ),
  );
});

export function useLearnTopicMenu(
  editor: RefObject<ComposerPromptEditorHandle | null>,
  state: LearnTopicState,
  enabled: boolean,
) {
  const gt = useGT();
  const library = use(LearnLibraryContext);
  const { resolvedTheme } = useTheme();
  const listId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [coursesOnly, setCoursesOnly] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const trigger = enabled && caret !== null ? detectComposerTrigger(state.value, caret) : null;
  const mention = trigger?.kind === "path" ? trigger : null;
  const open = enabled && (coursesOnly || !!mention);
  const courses = open
    ? learnTopicCourses(library?.library?.courses ?? [], library?.library?.drafts ?? [])
    : [];
  const treeInputs: TreeInputs | null =
    library && open && !coursesOnly
      ? {
          environmentId: library.environmentId,
          courses: courses
            .slice(0, 12)
            .map(({ workspaceRoot, courseId }) => ({ workspaceRoot, courseId })),
        }
      : null;
  const trees = useAtomValue(courseTrees(JSON.stringify(treeInputs)));
  const suggestions = open
    ? learnTopicSuggestions(courses, trees, state.items, mention?.query ?? "", coursesOnly)
    : [];
  const active = suggestions.find((row) => row.id === highlight) ?? suggestions[0];
  const dismiss = () => {
    setCaret(null);
    setCoursesOnly(false);
    setHighlight(null);
  };
  const pick = (row: LearnTopicSuggestion) => {
    const sourceId = "file" in row ? row.file.sourceId : state.addItems([row.course])[0];
    if (!sourceId) return;
    const lesson = "course" in row ? row.lesson : undefined;
    const range = mention ? { start: mention.rangeStart, end: mention.rangeEnd } : undefined;
    editor.current?.captureAttachmentInsertion(range)?.insert([
      {
        kind: lesson ? LEARN_LESSON_REFERENCE_KIND : LEARN_MATERIAL_REFERENCE_KIND,
        contextId: lesson ? sourceId + "_" + lesson.slug : sourceId,
        label: "file" in row ? (row.file.page?.site ?? row.label) : row.label,
      },
    ]);
    dismiss();
    editor.current?.focus();
  };
  return {
    form,
    setAnchor,
    openCourses: () => {
      setCoursesOnly(true);
      setCaret(null);
      editor.current?.focus();
    },
    move: (position: number, changed: boolean) => {
      if (changed) {
        setHighlight(null);
        setCoursesOnly(false);
      }
      setCaret(position);
    },
    key: (key: string) => {
      if (!open) return false;
      if (key === "Escape") {
        dismiss();
        return true;
      }
      if (key === "Tab" || key === "Enter") {
        if (active) pick(active);
        else dismiss();
        return !!active || key === "Enter";
      }
      if (active && (key === "ArrowDown" || key === "ArrowUp")) {
        setHighlight(
          suggestions[
            (suggestions.indexOf(active) + (key === "ArrowDown" ? 1 : -1) + suggestions.length) %
              suggestions.length
          ]!.id,
        );
        return true;
      }
      return false;
    },
    listId: open ? listId : undefined,
    activeId: active ? composerSuggestionOptionId(listId, active.id) : undefined,
    content: open && (
      <ComposerCommandMenuLayer anchor={anchor}>
        <ComposerCommandMenu
          listId={listId}
          composerFormRef={form}
          triggerKind={null}
          resolvedTheme={resolvedTheme}
          listLabel={gt`Course material`}
          emptyStateText={gt`No matching material.`}
          isLoading={false}
          items={suggestions.map((row) => ({
            id: row.id,
            type: "reference" as const,
            label: row.label,
            icon: (
              <MaterialIcon
                file={"file" in row ? row.label : undefined}
                page={"file" in row ? row.file.page : undefined}
              />
            ),
            description:
              "file" in row
                ? (row.file.page?.site ?? gt`File`)
                : row.lesson
                  ? gt`${{ course: row.course.title }} · Ch. ${{ chapter: row.lesson.chapter }}`
                  : gt`Course`,
          }))}
          activeItemId={active?.id ?? null}
          onHighlightedItemChange={setHighlight}
          onSelect={(item) => {
            const row = suggestions.find((s) => s.id === item.id);
            if (row) pick(row);
          }}
          onDismiss={dismiss}
        />
      </ComposerCommandMenuLayer>
    ),
  };
}
