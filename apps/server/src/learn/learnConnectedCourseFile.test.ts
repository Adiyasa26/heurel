import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import type { LearnCourseIdSource, LearnTreeNodeSummary } from "@heurel/contracts/learn";
import * as Effect from "effect/Effect";

import {
  assignConnectedCodes,
  chooseClaimedCourse,
  connectedCourseFingerprint,
  connectedCourseSource,
  connectedLessonCode,
  connectedLiveResults,
  expectedConnectedCourse,
  isSameConnectedCourse,
  makeConnectedCourseFile,
} from "./learnConnectedCourseFile.ts";

const lesson = (
  slug: string,
  fields: Partial<LearnTreeNodeSummary> = {},
): LearnTreeNodeSummary => ({
  slug,
  title: `Lesson ${slug}`,
  childrenSlugs: [],
  status: "active",
  hasCheck: false,
  isOverlaySplit: false,
  pendingProposalCount: 0,
  orphanedPatchCount: 0,
  hasPendingTwinRep: false,
  ...fields,
});

const tree = (
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  fields: {
    courseId?: string;
    courseIdSource?: LearnCourseIdSource;
    resultsIssue?: "results-missing";
  } = {},
) => ({
  courseId: "rust-basics",
  courseIdSource: "pinned" as const,
  title: "Rust",
  nodes,
  ...fields,
});

const take = (
  nodes: ReadonlyArray<LearnTreeNodeSummary>,
  fields: Parameters<typeof tree>[1] = {},
) =>
  makeConnectedCourseFile({
    tree: tree(nodes, fields),
    text: "Rust",
    takenAt: "2026-01-01T00:00:00Z",
  });

describe("learnConnectedCourseFile", () => {
  it.effect("gives a lesson a stable code that survives a rename and is never shared", () =>
    Effect.gen(function* () {
      // Other courses' tree.json names lessons by this code, so it must never change.
      expect(yield* connectedLessonCode("rust-basics", "intro")).toBe("9c7f7e9b");
      const lessons = [lesson("a", { lessonId: "l1" }), lesson("b")];
      const first = yield* assignConnectedCodes("rust-basics", lessons);
      expect(first).toEqual(yield* assignConnectedCodes("rust-basics", lessons));

      // l1 was "b" before; the new "b" would get the code l1 still has.
      const before = [
        {
          id: "l1",
          slug: "b",
          code: first.get("b")!,
          title: "B",
          written: true,
          prerequisites: [],
        },
      ];
      const renamed = yield* assignConnectedCodes("rust-basics", lessons, before);
      expect(renamed.get("a")).toBe(first.get("b"));
      expect(renamed.has("b")).toBe(false);

      // Even when the new un-ID'd lesson reusing "b" comes before the renamed lesson.
      const reordered = yield* assignConnectedCodes(
        "rust-basics",
        [lesson("b"), lesson("a", { lessonId: "l1" })],
        before,
      );
      expect(reordered.get("a")).toBe(first.get("b"));
      expect(reordered.has("b")).toBe(false);

      // Text formatter receives the exact assigned codes (preserved on rename, omitted on collision).
      const formatted = yield* makeConnectedCourseFile({
        tree: tree(lessons),
        text: (codes) =>
          lessons.map((item) => `${item.slug}:${codes.get(item.slug) ?? "none"}`).join(","),
        takenAt: "2026-01-01T00:00:00Z",
        previous: before,
      });
      expect(formatted.text).toBe(`a:${first.get("b")},b:none`);
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it("tells a course apart from another with the same ID", () => {
    const saved = { courseId: "rust-basics", pinned: true };
    expect(
      isSameConnectedCourse(saved, { courseId: "rust-basics", courseIdSource: "pinned" }),
    ).toBe(true);
    expect(
      isSameConnectedCourse(saved, { courseId: "rust-basics", courseIdSource: "folder" }),
    ).toBe(false);
    expect(isSameConnectedCourse(saved, { courseId: "go-basics", courseIdSource: "pinned" })).toBe(
      false,
    );
    expect(isSameConnectedCourse({ ...saved, pinned: false }, { courseId: "rust-basics" })).toBe(
      true,
    );
    expect(expectedConnectedCourse({ file: saved, courseId: "rust-basics" })).toEqual(saved);
    expect(expectedConnectedCourse({ file: saved, courseId: "go-basics" })).toBeUndefined();
    expect(expectedConnectedCourse({ file: undefined, courseId: "rust-basics" })).toEqual({
      courseId: "rust-basics",
      pinned: true,
    });
    expect(expectedConnectedCourse({ file: undefined, courseId: undefined })).toBeUndefined();
  });

  it.effect("keeps what the draft was planned with unless a fresh read draws the same map", () =>
    Effect.gen(function* () {
      const nodes = [lesson("a"), lesson("b", { prerequisites: ["a"] })];
      const saved = yield* take(nodes);
      const progressed = yield* take([lesson("a", { status: "owned" }), nodes[1]!]);
      expect(progressed.fingerprint).toBe(saved.fingerprint);

      expect(chooseClaimedCourse(undefined, progressed)).toBe(progressed);
      expect(chooseClaimedCourse(undefined, undefined)).toBeUndefined();
      expect(chooseClaimedCourse(saved, undefined)).toBe(saved);
      expect(chooseClaimedCourse(saved, yield* take(nodes, { courseId: "go-basics" }))).toBe(saved);
      expect(chooseClaimedCourse(saved, yield* take(nodes, { courseIdSource: "folder" }))).toBe(
        saved,
      );
      expect(chooseClaimedCourse(saved, yield* take([...nodes, lesson("c")]))).toBe(saved);
      expect(chooseClaimedCourse(saved, progressed)).toBe(progressed);
      expect(
        chooseClaimedCourse(saved, yield* take(nodes, { resultsIssue: "results-missing" })),
      ).toBe(saved);
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it.effect("finds each saved lesson in the course now, one lesson for one saved lesson", () =>
    Effect.gen(function* () {
      const picture = [
        { id: "l1", slug: "a" },
        { slug: "a2" },
        { slug: "b" },
        { id: "l3", slug: "c" },
      ];
      const now = tree([
        lesson("a2", { lessonId: "l1", status: "owned" }),
        lesson("b", { status: "assisted" }),
        // Another lesson took the name of the deleted one.
        lesson("c", { lessonId: "l9", status: "owned" }),
        lesson("d", { status: "owned" }),
      ]);
      const live = connectedLiveResults(picture, now);
      expect(live.liveSlugs).toEqual({ a: "a2", a2: null, b: "b", c: null });
      expect(live.results).toEqual({ a: "alone", b: "helped" });
      expect(connectedLiveResults(picture, { ...now, resultsIssue: "results-missing" })).toEqual({
        liveSlugs: live.liveSlugs,
      });

      const nodes = [lesson("a", { lessonId: "l1" })];
      expect(yield* connectedCourseFingerprint(tree(nodes))).toBe((yield* take(nodes)).fingerprint);
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it("never shows another course in the folder as this one", () => {
    const file = { courseId: "rust-basics", pinned: true };
    const read = { courseUid: "uid-1", courseId: "rust-basics", courseIdSource: "pinned" } as const;
    const source = (input: Partial<Parameters<typeof connectedCourseSource>[0]>) =>
      connectedCourseSource({ courseUid: "uid-1", file, isArchived: false, read, ...input });
    expect(source({})).toBe("available");
    expect(source({ isArchived: true })).toBe("archived");
    expect(source({ read: { ...read, unreadable: true }, isArchived: true })).toBe("unreadable");
    expect(source({ read: "missing", isArchived: true })).toBe("missing");
    expect(source({ read: "unreadable", isArchived: true })).toBe("unreadable");
    expect(source({ read: { ...read, courseUid: "uid-2" }, isArchived: true })).toBe("missing");
    expect(source({ read: { ...read, courseIdSource: "folder" } })).toBe("missing");
    expect(source({ read: { ...read, courseId: "another" } })).toBe("missing");
  });
});
