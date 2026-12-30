import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnMaterial } from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import {
  buildLearnOutdatedLessonsPrompt,
  fitLearnChanges,
  LEARN_FRESHNESS_PROMPT_MAX_CHARS,
} from "@heurel/provider-core/server/learnFreshnessPrompts";
import type {
  LearnOutdatedLessonsInput,
  LearnOutdatedLessonsResult,
} from "@heurel/provider-core/server/textGeneration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { LearnMaterialError, toLearnRpcError } from "./LearnErrors.ts";
import * as LearnFreshnessService from "./LearnFreshnessService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const AT = "2026-12-30T00:00:00.000Z";
const COURSE_UID = "99999999-2222-4333-8444-555555555555";
const SAVED = "Frames\n\nPress F to draw a frame.\n";
const CHANGED = "Frames\n\nPress A to draw a frame.\n";

const page = (number: number): LearnMaterial => ({
  sourceId: `page-${number}`,
  number,
  kind: "file",
  name: `Frames ${number}`,
  page: { type: "html", url: "https://example.com/frames", site: "example.com", readAt: AT },
});

/** A course with one lesson, whose web pages say what `now` holds. */
const makeCourse = Effect.fn("makeCourse")(function* (options?: { readonly isOn?: boolean }) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "heurel-freshness-" }),
  );
  const workspaceRoot = path.join(root, "workspace");
  const lesson = path.join(workspaceRoot, "course", "nodes", "frames");
  yield* fs.makeDirectory(lesson, { recursive: true });
  yield* fs.writeFileString(path.join(lesson, "material.md"), "# Frames\n\n## Draw one\n\nF.\n");
  yield* fs.writeFileString(
    path.join(workspaceRoot, "course", "tree.json"),
    JSON.stringify({
      version: 1,
      courseId: "figma-basics",
      title: "Figma Basics",
      target: { surface: "desktop-app", appId: "figma", displayName: "Figma", versionRange: "1.x" },
      nodes: [{ slug: "frames", title: "Frames", kind: "article" }],
    }),
  );
  const items = [page(1)];
  const now = new Map<string, string | "same" | "gone">([["page-1", SAVED]]);
  const looks: unknown[] = [];
  const requests: LearnOutdatedLessonsInput[] = [];
  const answer: { flaggedLessons: LearnOutdatedLessonsResult["flaggedLessons"] } = {
    flaggedLessons: [
      { slug: "frames", reason: "The shortcut is A now.", source: "File 1" },
      { slug: "no-such-lesson", reason: "Invented.", source: "File 1" },
    ],
  };
  const layer = LearnFreshnessService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(LearnService.layer, LearnRegistryRepository.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(LearnMaterialService.LearnMaterialService, {
          list: () => Effect.sync(() => ({ materials: [...items], removed: [] })),
          read: () => Effect.succeed(SAVED),
          lookAtPage: ({ known, sourceId }: { known: object; sourceId: string }) =>
            Effect.suspend(() => {
              looks.push(known);
              const text = now.get(sourceId);
              if (text === undefined || text === "gone") {
                return Effect.fail(new LearnMaterialError({ reason: "page-not-found" }));
              }
              return Effect.succeed(
                text === "same" ? undefined : { text, validators: { etag: '"1"' } },
              );
            }),
        } as unknown as LearnMaterialService.LearnMaterialService["Service"]),
        Layer.succeed(ProjectService.ProjectService, {
          getByWorkspaceRoot: () => Effect.succeedNone,
        } as unknown as ProjectService.ProjectService["Service"]),
        Layer.succeed(
          ProjectionStore.ProjectionStoreV2,
          {} as unknown as ProjectionStore.ProjectionStoreV2["Service"],
        ),
        Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
        Layer.succeed(TextGeneration.TextGeneration, {
          findOutdatedLearnLessons: (input: LearnOutdatedLessonsInput) =>
            Effect.sync(() => {
              requests.push(input);
              return answer;
            }),
        } as unknown as TextGeneration.TextGeneration["Service"]),
        ServerConfig.layerTest(process.cwd(), path.join(root, "state")),
        ServerSettings.layerTest({
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6-luna",
          },
          ...(options?.isOn === undefined ? {} : { learnMonthlyCheckEnabled: options.isOn }),
        }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const open = (state?: Partial<LearnRegistryRepository.LearnRegistryEntry>) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(AT));
      const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
      const entry = {
        ...LearnRegistryRepository.createLearnRegistryEntry({
          courseUid: COURSE_UID,
          courseId: "figma-basics",
          workspaceRoot,
          at: AT,
        }),
        ...state,
      };
      yield* registry.modify(() => Effect.succeed({ next: [entry], result: undefined }));
      return yield* LearnFreshnessService.LearnFreshnessService;
    });
  return { answer, items, layer, looks, now, open, requests, workspaceRoot };
});

describe("LearnFreshnessService", () => {
  it.effect("asks a model only about a change, once, and keeps what the learner has not seen", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse();
      const input = { workspaceRoot: course.workspaceRoot };
      yield* Effect.gen(function* () {
        const service = yield* course.open();
        expect(yield* service.get(input)).toEqual({ isDismissed: false, flaggedLessons: [] });
        yield* service.checkNow(input);
        yield* TestClock.adjust("11 minutes");
        course.now.set("page-1", "same");
        yield* service.checkNow(input);
        // The website sent other bytes, but the learner would read the same.
        yield* TestClock.adjust("11 minutes");
        course.now.set("page-1", `${SAVED}\n\n`);
        yield* service.checkNow(input);
        expect(course.looks.length).toBe(3);
        expect(course.looks[1]).toMatchObject({ etag: '"1"' });
        expect(course.requests).toEqual([]);

        yield* TestClock.adjust("11 minutes");
        course.now.set("page-1", CHANGED);
        const [first] = yield* Effect.all([service.checkNow(input), service.checkNow(input)], {
          concurrency: "unbounded",
        });
        const flaggedLessons = [
          { slug: "frames", reason: "The shortcut is A now.", sourceTitle: "Frames 1" },
        ];
        expect(first.freshness).toMatchObject({ isDismissed: false, flaggedLessons });
        expect(course.requests).toHaveLength(1);
        expect(course.requests[0]).toMatchObject({
          changes: [
            {
              ref: "File 1",
              removed: "Press F to draw a frame.",
              added: "Press A to draw a frame.",
            },
          ],
          lessons: [{ slug: "frames", title: "Frames", headings: ["Frames", "Draw one"] }],
        });

        yield* TestClock.adjust("11 minutes");
        expect((yield* service.checkNow(input)).freshness).toMatchObject({ flaggedLessons });
        expect(course.requests).toHaveLength(1);

        expect(yield* service.dismiss(input)).toMatchObject({ isDismissed: true, flaggedLessons });
        yield* TestClock.adjust("11 minutes");
        expect((yield* service.checkNow(input)).freshness.isDismissed).toBe(true);
        // Only the new part is sent, so a counter does not bring back what the learner put aside.
        const answer = course.answer.flaggedLessons;
        course.answer.flaggedLessons = [];
        course.now.set("page-1", `${CHANGED}12 comments\n`);
        yield* TestClock.adjust("11 minutes");
        expect((yield* service.checkNow(input)).freshness.isDismissed).toBe(true);
        expect(course.requests[1]?.changes).toEqual([
          { ref: "File 1", removed: "", added: "12 comments" },
        ]);
        // One day of the old text, from a cache for example.
        for (const text of [SAVED, CHANGED]) {
          course.now.set("page-1", text);
          yield* TestClock.adjust("11 minutes");
          yield* service.checkNow(input);
        }
        expect(course.requests).toHaveLength(2);
        course.answer.flaggedLessons = answer;
        course.now.set("page-1", SAVED.replace("F to", "B to"));
        yield* TestClock.adjust("11 minutes");
        expect((yield* service.checkNow(input)).freshness.isDismissed).toBe(false);
        expect(course.requests[2]?.changes).toEqual([
          {
            ref: "File 1",
            removed: "Press F to draw a frame.",
            added: "Press B to draw a frame.",
          },
        ]);
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reports an app that the course was not written for, once", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse();
      course.items.length = 0;
      const input = {
        workspaceRoot: course.workspaceRoot,
        discoveredApps: [{ appId: "figma", displayName: "Figma", version: "2.4" }],
      };
      yield* Effect.gen(function* () {
        const service = yield* course.open();
        expect(yield* service.checkNow({ workspaceRoot: course.workspaceRoot })).toMatchObject({
          pages: 0,
          comparedSources: 0,
        });
        expect(yield* service.checkNow(input)).toMatchObject({ comparedSources: 1 });
        yield* TestClock.adjust("11 minutes");
        yield* service.checkNow(input);
        yield* TestClock.adjust("11 minutes");
        yield* service.checkNow({
          ...input,
          discoveredApps: [{ appId: "figma", displayName: "Figma", version: "2.5" }],
        });
        expect(course.requests.map(({ changes }) => changes)).toEqual([
          [
            {
              ref: "App",
              removed: "The lessons were written for Figma 1.x.",
              added: "The learner now uses Figma 2.4.",
            },
          ],
        ]);
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sends three changes at most, never a page with a password, and never in writing", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse();
      course.items.push(page(2), page(3), page(4), page(5), page(6));
      for (const number of [1, 2, 3, 4]) course.now.set(`page-${number}`, CHANGED);
      course.now.set("page-5", `${CHANGED}AKIAIOSFODNN7EXAMPLE\n`);
      const input = { workspaceRoot: course.workspaceRoot };
      yield* Effect.gen(function* () {
        const busy = yield* course.open({
          writing: {
            stage: "continue:frames",
            slugs: ["frames"],
            threadId: ThreadId.make("writer"),
            startedBy: "learner",
            startedAt: AT,
          },
        });
        const refused = yield* Effect.flip(busy.checkNow(input));
        expect(toLearnRpcError(refused)).toMatchObject({ materialProblem: "course-writing" });
        expect(course.looks).toEqual([]);

        const service = yield* course.open();
        expect(yield* service.checkNow(input)).toMatchObject({
          pages: 6,
          unreadablePages: 2,
          postponedPages: 1,
        });
        yield* TestClock.adjust("11 minutes");
        // Pages that change every time do not keep out the one that waits.
        for (const number of [1, 2, 3]) course.now.set(`page-${number}`, `${CHANGED}12:00\n`);
        yield* service.checkNow(input);
        expect(course.requests.map(({ changes }) => changes.map(({ ref }) => ref))).toEqual([
          ["File 1", "File 2", "File 3"],
          ["File 4", "File 1", "File 2"],
        ]);
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sends a change that is too long for one prompt over several checks", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse();
      const facts = Array.from({ length: 80 }, (_, index) => `Fact ${index} ${"x".repeat(60)}.`);
      const input = { workspaceRoot: course.workspaceRoot };
      yield* Effect.gen(function* () {
        const service = yield* course.open();
        const waiting: number[] = [];
        for (let round = 0; round < 4; round += 1) {
          // Something new at the top does not keep out what waits.
          course.now.set(
            "page-1",
            `${"News. ".repeat(Math.min(round, 1))}${SAVED}${facts.join(" ")}\n`,
          );
          waiting.push((yield* service.checkNow(input)).postponedPages);
          yield* TestClock.adjust("11 minutes");
        }
        expect(waiting).toEqual([1, 1, 0, 0]);
        expect(course.looks.slice(1, 3)).not.toContainEqual(
          expect.objectContaining({ etag: '"1"' }),
        );
        const sent = course.requests.flatMap(({ changes }) => changes.map(({ added }) => added));
        expect(sent).toHaveLength(3);
        expect(sent.join("\n")).toBe([...facts, "News."].join("\n"));
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "runs by itself only when it is on, once a month, and never for an archived course",
    () =>
      Effect.gen(function* () {
        const off = yield* makeCourse();
        yield* Effect.gen(function* () {
          const service = yield* off.open();
          yield* service.checkDue;
        }).pipe(Effect.provide(off.layer));
        expect(off.looks).toEqual([]);

        const archived = yield* makeCourse({ isOn: true });
        yield* Effect.gen(function* () {
          const service = yield* archived.open({ archivedAt: AT });
          yield* service.checkDue;
        }).pipe(Effect.provide(archived.layer));
        expect(archived.looks).toEqual([]);

        const on = yield* makeCourse({ isOn: true });
        yield* Effect.gen(function* () {
          const service = yield* on.open();
          on.now.set("page-1", "gone");
          yield* service.checkDue;
          yield* TestClock.adjust("2 hours");
          yield* service.checkDue;
          expect(on.looks).toHaveLength(1);
          on.now.set("page-1", CHANGED);
          yield* TestClock.adjust("1 day");
          yield* service.checkDue;
          expect(on.looks).toHaveLength(2);
          yield* TestClock.adjust("29 days");
          yield* service.checkDue;
          expect(on.looks).toHaveLength(2);
          yield* TestClock.adjust("2 days");
          yield* service.checkDue;
          expect(on.looks).toHaveLength(3);
          expect(on.requests).toHaveLength(1);

          // Pages that are gone for good are asked for less and less often.
          on.now.set("page-1", "gone");
          yield* TestClock.adjust("31 days");
          for (let day = 0; day < 60; day += 1) {
            yield* service.checkDue;
            yield* TestClock.adjust("1 day");
          }
          expect(on.looks).toHaveLength(9);
        }).pipe(Effect.provide(on.layer));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it("keeps the whole prompt small, with the lessons that a change is about", () => {
    const parts = fitLearnChanges(
      [1, 2, 3].map(() => Array.from({ length: 400 }, () => ({ added: "<change> Constraints." }))),
    );
    const changes = parts.map((list, index) => ({
      ref: `File ${index + 1}`,
      removed: "",
      added: list.map(({ added }) => added).join("\n"),
    }));
    const { prompt } = buildLearnOutdatedLessonsPrompt({
      changes,
      lessons: Array.from({ length: 200 }, (_, index) => ({
        slug: `lesson-${index}`,
        title: index === 199 ? "Constraints" : `Another topic ${index}`,
        headings: ["Introduction", "Practice"],
      })),
    });
    expect(prompt.length).toBeLessThanOrEqual(LEARN_FRESHNESS_PROMPT_MAX_CHARS);
    expect(prompt).toContain("lesson-199: Constraints");
    expect(prompt).toContain('<change name="File 3">');
    expect(prompt.endsWith("</change>")).toBe(true);
    // What fits is not cut.
    expect(prompt.split("&lt;change> Constraints.").length - 1).toBe(parts.flat().length);
  });
});
