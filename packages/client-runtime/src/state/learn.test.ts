import { ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnChapterWriting, LearnCourseWritingEntry } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  applyLearnWritingStreamEvent,
  EMPTY_LEARN_WRITING,
  findLearnCourseAutoWrite,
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
      autoWrite: [
        {
          courseUid: "course-2",
          workspaceRoot: "D:\\Courses\\Rust\\",
          autoWrite: "other-course",
        },
      ],
    });
    expect(snap.courses.size).toBe(1);
    expect(snap.autoWrite.size).toBe(1);
    expect(
      findLearnCourseWriting(snap, {
        courseUid: "course-1",
        workspaceRoot: "d:/courses/python",
      }),
    ).toEqual(active.writing);
    expect(
      findLearnCourseAutoWrite(snap, {
        courseUid: "course-2",
        workspaceRoot: "d:/courses/rust",
      }),
    ).toBe("other-course");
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
    expect(hiddenByMove.courses.size).toBe(0);

    const removed = applyLearnWritingStreamEvent(upserted, {
      _tag: "Removed",
      courseUid: "course-1",
      workspaceRoot: "D:/Courses/Python",
    });
    expect(removed.courses.size).toBe(0);

    const limitWait = applyLearnWritingStreamEvent(removed, {
      _tag: "AutoWriteUpsert",
      course: {
        courseUid: "course-2",
        workspaceRoot: "D:/Courses/Rust",
        autoWrite: { limitUntil: "2026-12-28T15:40:00.000Z" },
      },
    });
    expect(
      findLearnCourseAutoWrite(limitWait, {
        courseUid: "course-2",
        workspaceRoot: "D:\\Courses\\Rust",
      }),
    ).toEqual({ limitUntil: "2026-12-28T15:40:00.000Z" });

    const autoRemoved = applyLearnWritingStreamEvent(limitWait, {
      _tag: "AutoWriteRemoved",
      courseUid: "course-2",
      workspaceRoot: "D:/Courses/Rust",
    });
    expect(autoRemoved.autoWrite.size).toBe(0);
    expect(
      findLearnCourseAutoWrite(autoRemoved, {
        courseUid: "course-2",
        workspaceRoot: "D:/Courses/Rust",
      }),
    ).toBeUndefined();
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
