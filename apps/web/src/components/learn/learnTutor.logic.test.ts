import { ThreadId } from "@t3tools/contracts";
import { parseLearnNodeMarkdown, parseLearnTreeJson } from "@t3tools/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAskTutorSelectionPrompt,
  buildExplainCheckFailurePrompt,
  buildGenerateCoursePrompt,
  didLearnTutorTurnSettle,
  learnTutorWorkspaceKey,
  pickLiveLearnTutorThreadId,
  readLearnTutorThreadId,
  writeLearnTutorThreadId,
} from "./learnTutor.logic";

const NODE = {
  courseTitle: "TypeScript Foundations",
  courseId: "ts-foundations",
  nodeSlug: "type-narrowing",
  nodeTitle: "Type narrowing",
};

class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();
  failWrites = false;
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
}

describe("buildAskTutorSelectionPrompt", () => {
  it("quotes the selection and names the node, section, and exercise", () => {
    const prompt = buildAskTutorSelectionPrompt({
      ...NODE,
      selectedText: 'typeof [] is "object"\nso arrays need Array.isArray',
      headingPath: "Type narrowing > Traps",
      exercisePath: "exercises/type-narrowing.ts",
    });
    expect(prompt).toContain('> typeof [] is "object"\n> so arrays need Array.isArray');
    expect(prompt).toContain("courseId `ts-foundations`");
    expect(prompt).toContain("nodeSlug `type-narrowing`");
    expect(prompt).toContain("Section: Type narrowing > Traps");
    expect(prompt).toContain("Exercise file: `exercises/type-narrowing.ts`");
    expect(prompt).toContain("do not write the full solution");
    expect(prompt).toContain("`learn_propose_patch`");
    expect(prompt).toContain("anchored to the exact quoted text");
  });

  it("leaves out the section and exercise lines when there are none", () => {
    const prompt = buildAskTutorSelectionPrompt({ ...NODE, selectedText: "narrowing" });
    expect(prompt).not.toContain("Section:");
    expect(prompt).not.toContain("Exercise file:");
    expect(prompt).not.toContain("full solution");
  });
});

describe("buildExplainCheckFailurePrompt", () => {
  it("includes the check, exit code, and misconception, and asks for a hint, not the answer", () => {
    const prompt = buildExplainCheckFailurePrompt({
      ...NODE,
      exercisePath: "exercises/type-narrowing.ts",
      checkCommand: "node exercises/checks/type-narrowing.mjs",
      exitCode: 1,
      output: "FAIL describe([1, 2])\nmisconception:typeof-array\n",
      misconceptionTag: "typeof-array",
      feedback: "Test arrays with Array.isArray first.",
    });
    expect(prompt).toContain("Check command: `node exercises/checks/type-narrowing.mjs`");
    expect(prompt).toContain("Exit code: 1");
    expect(prompt).toContain("Detected misconception: `typeof-array`");
    expect(prompt).toContain("Course feedback: Test arrays with Array.isArray first.");
    expect(prompt).toContain(
      "Check output:\n```text\nFAIL describe([1, 2])\nmisconception:typeof-array\n```",
    );
    expect(prompt).toContain("Read my current `exercises/type-narrowing.ts`");
    expect(prompt).toContain("Do not write the whole final answer");
  });

  it("keeps only the tail of long output and says so", () => {
    const output = `${"x".repeat(3_000)}\nTHE FAILURE`;
    const prompt = buildExplainCheckFailurePrompt({ ...NODE, exitCode: null, output });
    expect(prompt).toContain("Check output (last 2500 characters):");
    expect(prompt).toContain("THE FAILURE\n```");
    expect(prompt).not.toContain("x".repeat(2_600));
    expect(prompt).toContain("Exit code: none (timed out or killed)");
  });

  it("marks empty output", () => {
    const prompt = buildExplainCheckFailurePrompt({ ...NODE, exitCode: 2, output: "  \n" });
    expect(prompt).toContain("```text\n(no output)\n```");
  });
});

describe("buildGenerateCoursePrompt", () => {
  const spec = {
    topic: "  Effect-TS fundamentals ",
    level: "beginner" as const,
    size: "quick" as const,
    background: "Knows TypeScript",
    includeExercises: true,
    mode: "create" as const,
    workspaceRoot: "/work/learn",
  };

  it("describes the layout T3 Learn actually parses", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(prompt).toContain(
      "Author a T3 Learn course in `/work/learn` on: Effect-TS fundamentals",
    );
    expect(prompt).toContain("What they already know: Knows TypeScript");
    expect(prompt).toContain("3 to 4 nodes");
    expect(prompt).toContain("`course/nodes/<slug>/material.md`");
    expect(prompt).toContain("`course/nodes/<slug>/sheet.md`");
    expect(prompt).toContain("`course/nodes/<slug>/cue.md`");
    expect(prompt).toContain("No numeric prefixes such as `01-`");
    expect(prompt).toContain("`learn_read_node`");
    expect(prompt).toContain("`learn_run_check`");
    expect(prompt).toContain("Never touch `.t3learn/`");

    // The tree example parses with the server's own parser.
    const treeJson = /```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const example = treeJson
      .replace("<kebab-case-course-id>", "effect-basics")
      .replaceAll("<kebab-slug>", "effects")
      .replaceAll("<child-slug>", "layers")
      .replace(/<[^>]+>/g, "Title");
    expect(parseLearnTreeJson(JSON.parse(example))).toEqual({
      courseId: "effect-basics",
      title: "Title",
      entries: [
        { slug: "effects", title: "Title" },
        { slug: "layers", title: "Title", parentSlug: "effects" },
      ],
    });

    // So does the frontmatter example, with a check spec and four hint rungs.
    const material = /```markdown\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const node = parseLearnNodeMarkdown(
      material.replaceAll("<slug>", "effects").replaceAll("<tag>", "sync-run"),
    );
    expect(node.exercise).toBe("exercises/effects.ts");
    expect(node.checkSpec).toMatchObject({
      command: "node exercises/checks/effects.mjs",
      timeoutMs: 30_000,
      misconceptionRules: [{ pattern: "misconception:sync-run", tag: "sync-run" }],
    });
    expect(node.hints).toHaveLength(4);
    expect(node.twinRep?.checkSpec?.command).toBe("node exercises/checks/effects.mjs --twin");
  });

  it("drops exercises and checks when asked for reading material only", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, includeExercises: false });
    expect(prompt).not.toContain("exercises/checks/");
    expect(prompt).not.toContain("learn_run_check");
    expect(prompt).toContain("## No exercises");
  });

  it("extends an existing course without touching progress", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, mode: "expand" });
    expect(prompt).toContain("Expand the T3 Learn course in `/work/learn`");
    expect(prompt).toContain("Read the existing `course/` folder");
    expect(prompt).toContain("Keep existing nodes, slugs, and the course id");
    expect(prompt).not.toContain("replace its tree");
  });
});

describe("tutor thread storage", () => {
  const key = learnTutorWorkspaceKey("env-1", "/work/learn");
  const threadId = ThreadId.make("thread-1");

  it("keys by environment and workspace", () => {
    expect(key).toBe("env-1\u0000/work/learn");
    expect(learnTutorWorkspaceKey("env-2", "/work/learn")).not.toBe(key);
  });

  it("remembers and forgets a workspace's tutor thread", () => {
    const storage = new MemoryStorage();
    const otherKey = learnTutorWorkspaceKey("env-1", "/work/other");
    expect(readLearnTutorThreadId(key, storage)).toBeNull();
    writeLearnTutorThreadId(key, threadId, storage);
    writeLearnTutorThreadId(otherKey, ThreadId.make("thread-2"), storage);
    expect(readLearnTutorThreadId(key, storage)).toBe(threadId);
    writeLearnTutorThreadId(key, null, storage);
    expect(readLearnTutorThreadId(key, storage)).toBeNull();
    expect(readLearnTutorThreadId(otherKey, storage)).toBe("thread-2");
  });

  it("survives corrupt data, failed writes, and no storage", () => {
    const storage = new MemoryStorage();
    storage.setItem("t3code:learn-tutor-threads:v1", "{not json");
    expect(readLearnTutorThreadId(key, storage)).toBeNull();
    storage.setItem("t3code:learn-tutor-threads:v1", JSON.stringify({ [key]: 42 }));
    expect(readLearnTutorThreadId(key, storage)).toBeNull();
    storage.failWrites = true;
    expect(() => writeLearnTutorThreadId(key, threadId, storage)).not.toThrow();
    expect(readLearnTutorThreadId(key, null)).toBeNull();
    expect(() => writeLearnTutorThreadId(key, threadId, null)).not.toThrow();
  });

  it("keeps the stored thread only while it is a live thread of the project", () => {
    const live = {
      id: threadId,
      environmentId: "env-1",
      projectId: "project-1",
      archivedAt: null as string | null,
      deletedAt: null as string | null,
    };
    const pick = (overrides: Partial<typeof live>) =>
      pickLiveLearnTutorThreadId({
        storedThreadId: threadId,
        threads: [{ ...live, ...overrides }],
        environmentId: "env-1",
        projectId: "project-1",
      });
    expect(pick({})).toBe(threadId);
    expect(pick({ archivedAt: "2026-11-28T00:00:00.000Z" })).toBeNull();
    expect(pick({ deletedAt: "2026-11-28T00:00:00.000Z" })).toBeNull();
    expect(pick({ projectId: "project-2" })).toBeNull();
    expect(pick({ environmentId: "env-2" })).toBeNull();
    expect(pick({ id: ThreadId.make("thread-gone") })).toBeNull();
    expect(
      pickLiveLearnTutorThreadId({
        storedThreadId: null,
        threads: [live],
        environmentId: "env-1",
        projectId: "project-1",
      }),
    ).toBeNull();
  });
});

describe("didLearnTutorTurnSettle", () => {
  it("fires when a working run ends, however it ends", () => {
    expect(didLearnTutorTurnSettle("running", "completed")).toBe(true);
    expect(didLearnTutorTurnSettle("running", "idle")).toBe(true);
    expect(didLearnTutorTurnSettle("waiting", "failed")).toBe(true);
    expect(didLearnTutorTurnSettle("preparing", "interrupted")).toBe(true);
  });

  it("stays quiet while working or already settled", () => {
    expect(didLearnTutorTurnSettle("queued", "running")).toBe(false);
    expect(didLearnTutorTurnSettle("running", "waiting")).toBe(false);
    expect(didLearnTutorTurnSettle("idle", "completed")).toBe(false);
    expect(didLearnTutorTurnSettle(null, "idle")).toBe(false);
    expect(didLearnTutorTurnSettle("running", null)).toBe(false);
  });
});
