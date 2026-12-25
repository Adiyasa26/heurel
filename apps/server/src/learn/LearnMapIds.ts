import { readLearnTreeText } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { findNodeAtLocation, type Node, parseTree } from "jsonc-parser";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { makeLearnCourseFiles } from "./learnCourseFiles.ts";
import { hasLiveRunOnThreads, listProjectThreadIds } from "./learnCourseRuns.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnService from "./LearnService.ts";

/**
 * Adds the missing `id` of each lesson in `course/tree.json`, right after its `slug`, and changes
 * nothing else in the text. Undefined when that does not work out, or when no id is missing.
 */
export const addLessonIds = (
  text: string,
  ids: ReadonlyMap<string, string>,
): string | undefined => {
  const before = readLearnTreeText(text);
  if ("problem" in before) return undefined;
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const json = text.slice(bom.length);
  const inserts: Array<{ readonly at: number; readonly content: string }> = [];
  const visit = (lessons: Node | undefined) => {
    for (const lesson of lessons?.children ?? []) {
      const slug = findNodeAtLocation(lesson, ["slug"]);
      const id = ids.get(String(slug?.value));
      const isMissing = findNodeAtLocation(lesson, ["id"]) === undefined;
      if (slug?.parent !== undefined && id !== undefined && isMissing) {
        // On a line of its own when the slug has one.
        const lineStart = /\r?\n[ \t]*$/.exec(json.slice(0, slug.parent.offset))?.[0] ?? " ";
        inserts.push({ at: slug.offset + slug.length, content: `,${lineStart}"id": "${id}"` });
      }
      visit(findNodeAtLocation(lesson, ["children"]));
    }
  };
  const root = parseTree(json);
  visit(root && findNodeAtLocation(root, ["nodes"]));
  if (inserts.length === 0) return undefined;
  const written = inserts
    .toSorted((a, b) => b.at - a.at)
    .reduce((next, { at, content }) => next.slice(0, at) + content + next.slice(at), json);
  const after = readLearnTreeText(written);
  const isAsPlanned =
    "tree" in after &&
    after.tree.entries.length === before.tree.entries.length &&
    after.tree.entries.every(({ id, slug }, index) => {
      const entry = before.tree.entries[index]!;
      return slug === entry.slug && id === (entry.id ?? ids.get(slug));
    });
  return isAsPlanned ? `${bom}${written}` : undefined;
};

/**
 * Writes the ids that Heurel gave the lessons into the course map, where a tutor that renames a
 * lesson keeps them.
 */
export class LearnMapIds extends Context.Service<
  LearnMapIds,
  {
    /**
     * Call it after a commit in a course that Heurel made, because a map from somewhere else is
     * not ours to change. While an agent works there it does nothing. Logs its failures.
     */
    readonly write: (workspaceRoot: string) => Effect.Effect<void>;
  }
>()("heurel/learn/LearnMapIds") {}

const TREE_FILE = "tree.json";

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const files = yield* makeLearnCourseFiles;

  const hasLiveRun = Effect.fnUntraced(
    function* (workspaceRoot: string) {
      const project = yield* projects.getByWorkspaceRoot(workspaceRoot);
      if (Option.isNone(project)) return false;
      return yield* hasLiveRunOnThreads(yield* listProjectThreadIds(project.value.id));
    },
    Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
  );

  const writeMissingIds = Effect.fnUntraced(function* (workspaceRoot: string) {
    const workspace = yield* overlay.resolveWorkspace(workspaceRoot);
    const text = yield* files.read(workspace, TREE_FILE);
    if (text === undefined) return;
    const map = readLearnTreeText(text);
    if ("problem" in map || map.tree.entries.every(({ id }) => id !== undefined)) return;
    const { nodes, resultsIssue } = yield* learn.getTree({
      workspaceRoot,
      showsResultsIssue: true,
    });
    if (resultsIssue !== undefined) return;
    const ids = new Map(
      nodes.flatMap(({ isOverlaySplit, lessonId, slug }) =>
        lessonId === undefined || isOverlaySplit ? [] : [[slug, lessonId] as const],
      ),
    );
    const withIds = addLessonIds(text, ids);
    if (withIds === undefined || (yield* hasLiveRun(workspaceRoot))) return;
    // Someone else can have changed the map in the meantime.
    if ((yield* files.read(workspace, TREE_FILE)) !== text) return;
    yield* files.write(workspace, TREE_FILE, withIds);
    yield* history.commitChanges({ workspaceRoot, trigger: "ids" });
  });

  return LearnMapIds.of({
    write: Effect.fn("LearnMapIds.write")(
      writeMissingIds,
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not write lesson ids into a course map.", { cause }),
      ),
    ),
  });
});

export const layer = Layer.effect(LearnMapIds, make).pipe(Layer.provide(LearnOverlayService.layer));
