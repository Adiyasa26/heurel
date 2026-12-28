import { ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnChapterWriting, LearnCourseWritingEntry } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  applyLearnWritingStreamEvent,
  EMPTY_LEARN_WRITING,
  findLearnCourseWriting,
  isLearnChapterWritingOpen,
  isLearnChapterWritingPaused,
} from "./learn.ts";
import type { EnvironmentThreadShell } from "./models.ts";

function makeWriting(overrides: Partial<LearnChapterWriting> = {}): LearnChapterWriting {
  return {
    stage: "continue:functions",
    slugs: ["functions"],
    clusterTitle: "Functions",
    threadId: ThreadId.make("writer-1"),
    startedBy: "learner",
    startedAt: "2026-12-28T10:00:00.000Z",
    ...overrides,
  };
}

function makeEntry(overrides: Partial<LearnCourseWritingEntry> = {}): LearnCourseWritingEntry {
  return {
    courseUid: "course-1",
    workspaceRoot: "D:\\Courses\\Python\\",
    writing: makeWriting(),
    ...overrides,
  };
}

describe("learn chapter writing state", () => {
  it("applies Snapshot, Upsert, and Removed events while hiding moved entries", () => {
    const active = makeEntry();
    const moved = makeEntry({
      courseUid: "course-moved",
      workspaceRoot: "D:/Courses/Moved",
      writing: makeWriting({ threadId: ThreadId.make("writer-moved"), moved: true }),
    });

    const snap = applyLearnWritingStreamEvent(EMPTY_LEARN_WRITING, {
      _tag: "Snapshot",
      courses: [active, moved],
    });
    expect(snap.size).toBe(1);
    expect(
      findLearnCourseWriting(snap, {
        courseUid: "course-1",
        workspaceRoot: "d:/courses/python",
      }),
    ).toEqual(active.writing);
    expect(
      findLearnCourseWriting(snap, {
        courseUid: "course-moved",
        workspaceRoot: "D:/Courses/Moved",
      }),
    ).toBeUndefined();

    const updatedWriting = makeWriting({
      ended: { at: "2026-12-28T10:05:00.000Z", outcome: "unfinished" },
    });
    const upserted = applyLearnWritingStreamEvent(snap, {
      _tag: "Upsert",
      course: { ...active, writing: updatedWriting },
    });
    expect(
      findLearnCourseWriting(upserted, {
        courseUid: "course-1",
        workspaceRoot: "D:\\Courses\\Python",
      }),
    ).toEqual(updatedWriting);

    const hiddenByMove = applyLearnWritingStreamEvent(upserted, {
      _tag: "Upsert",
      course: { ...active, writing: makeWriting({ moved: true }) },
    });
    expect(hiddenByMove.size).toBe(0);

    const removed = applyLearnWritingStreamEvent(upserted, {
      _tag: "Removed",
      courseUid: "course-1",
      workspaceRoot: "D:/Courses/Python",
    });
    expect(removed.size).toBe(0);
  });

  it("distinguishes open and usage-limit paused chapter writers", () => {
    const open = makeWriting();
    const ended = makeWriting({
      ended: { at: "2026-12-28T10:05:00.000Z", outcome: "stopped" },
    });
    const closed = makeWriting({ closedAt: "2026-12-28T10:04:00.000Z" });
    const pausedShell = {
      runtime: {
        status: "failed",
        lastErrorClass: "usage_limit",
      },
    } as Pick<EnvironmentThreadShell, "runtime">;
    const workingShell = {
      runtime: {
        status: "running",
        lastErrorClass: null,
      },
    } as Pick<EnvironmentThreadShell, "runtime">;

    expect(isLearnChapterWritingOpen(open)).toBe(true);
    expect(isLearnChapterWritingOpen(ended)).toBe(false);
    expect(isLearnChapterWritingOpen(closed)).toBe(false);

    expect(isLearnChapterWritingPaused(open, pausedShell)).toBe(true);
    expect(isLearnChapterWritingPaused(open, workingShell)).toBe(false);
    expect(isLearnChapterWritingPaused(ended, pausedShell)).toBe(false);
    expect(isLearnChapterWritingPaused(closed, pausedShell)).toBe(false);
  });
});
