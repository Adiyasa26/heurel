import { ThreadId } from "@t3tools/contracts";
import { parseLearnNodeMarkdown, parseLearnTreeJson } from "@t3tools/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAskTutorSelectionPrompt,
  buildExplainCheckFailurePrompt,
  buildExplainNodePrompt,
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

describe("node context depth", () => {
  it("tells the Tutor how much to scaffold at the course depth", () => {
    expect(buildExplainNodePrompt({ ...NODE, depth: "guided" })).toContain("Depth: Guided.");
    expect(buildExplainNodePrompt({ ...NODE, depth: "fast-track" })).toContain(
      "Depth: Fast-Track.",
    );
    expect(buildExplainNodePrompt(NODE)).not.toContain("Depth:");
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

  it("describes the DAG layout and inline frontmatter T3 Learn parses", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(prompt).toContain(
      "Author a T3 Learn course in `/work/learn` on: Effect-TS fundamentals",
    );
    expect(prompt).toContain("What they already know: Knows TypeScript");
    expect(prompt).toContain("4 to 5 nodes: 1 entry node");
    expect(prompt).toContain("`course/nodes/<slug>/material.md`");
    expect(prompt).toContain("inline in `material.md` YAML frontmatter");
    expect(prompt).toContain("optional overrides and not needed by default");
    expect(prompt).toContain("No numeric prefixes such as `01-`");
    expect(prompt).toContain("`learn_read_node`");
    expect(prompt).toContain("`learn_run_check` with `recordProgress: false`");
    expect(prompt).toContain("Never touch `.t3learn/`");

    const treeJson = /```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const example = treeJson
      .replace("<kebab-case-course-id>", "effect-basics")
      .replaceAll("<entry-slug>", "effects")
      .replaceAll("<branch-a>", "errors")
      .replaceAll("<branch-b>", "layers")
      .replaceAll("<side-drill>", "debug-traces")
      .replaceAll("<capstone-slug>", "service-capstone")
      .replace(/<[^>]+>/g, "Title");
    const parsedExample: unknown = JSON.parse(example);
    expect(parsedExample).toEqual({
      id: "effect-basics",
      title: "Title",
      goal: "Title",
      recommendedGoal: "service-capstone",
      nodes: [
        { slug: "effects", title: "Title", role: "core" },
        { slug: "errors", title: "Title", role: "core", prerequisites: ["effects"] },
        { slug: "layers", title: "Title", role: "core", prerequisites: ["effects"] },
        { slug: "debug-traces", title: "Title", role: "side", prerequisites: ["errors"] },
        {
          slug: "service-capstone",
          title: "Title",
          role: "capstone",
          prerequisites: ["errors", "layers"],
        },
      ],
    });
    const parsedTree = parseLearnTreeJson(parsedExample);
    expect(parsedTree).toMatchObject({
      courseId: "effect-basics",
      title: "Title",
      goal: "Title",
    });
    expect(parsedTree?.entries).toHaveLength(5);
    expect(parsedTree?.entries).toMatchObject([
      { slug: "effects", title: "Title" },
      { slug: "errors", title: "Title", prerequisites: ["effects"] },
      { slug: "layers", title: "Title", prerequisites: ["effects"] },
      { slug: "debug-traces", title: "Title", prerequisites: ["errors"] },
      { slug: "service-capstone", title: "Title", prerequisites: ["errors", "layers"] },
    ]);

    const material = /```markdown\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const node = parseLearnNodeMarkdown(
      material.replaceAll("<slug>", "effects").replaceAll("<tag>", "sync-run"),
    );
    expect(node.exercise).toBe("exercises/effects.ts");
    expect(node.cue).toContain("recall sentence");
    expect(node.sheet).toContain("key rule 1");
    expect(node.checkSpec).toMatchObject({
      command: "node exercises/checks/effects.mjs",
      timeoutMs: 30_000,
      misconceptionRules: [{ pattern: "misconception:sync-run", tag: "sync-run" }],
    });
    expect(node.hints).toHaveLength(4);
    expect(node.twinRep?.checkSpec?.command).toBe("node exercises/checks/effects.mjs --twin");
    expect(node.verifierKind).toBe("shell");
    expect(node.targetApp).toBeDefined();
    expect(node.steps).toHaveLength(1);
    expect(node.steps?.[0]?.detail).toContain("specific guidance");
  });

  it("encodes DAG size targets, topology invariants, and role pacing", () => {
    const quickPrompt = buildGenerateCoursePrompt({ ...spec, size: "quick" });
    const standardPrompt = buildGenerateCoursePrompt({ ...spec, size: "standard" });
    const deepPrompt = buildGenerateCoursePrompt({ ...spec, size: "deep" });

    expect(quickPrompt).toContain("4 to 5 nodes: 1 entry node, a 3-to-4-tier progression");
    expect(standardPrompt).toContain(
      "7 to 10 nodes: 1 entry node (2 max), a 4-to-5-tier main spine with at least 1 branch-and-merge diamond",
    );
    expect(deepPrompt).toContain(
      "12 to 18 nodes: 1 entry node, a 5-to-7-tier DAG with 2 or 3 converging capstones",
    );

    for (const rule of [
      "## Tree topology rules",
      "Single front door",
      "Never produce 3 to 5 disconnected root pillars",
      "Direct `prerequisites` DAG",
      'write `["B"]`, not `["A", "B"]`',
      'Converging capstones (`role: "capstone"`)',
      'Non-blocking side missions (`role: "side"`)',
      "A `side` node must NEVER be listed in any `core` or `capstone` node's `prerequisites`",
      "## Authoring pacing by role",
      "5 to 10 minute focused loop",
      "synthesis project, not a long lecture",
      "short practical craft or workflow detour",
      "live Hands-On HUD",
      "observable `PASS`/`FAIL` check cases",
      "acyclic DAG",
      "`recommendedGoal` names a real node",
      "no `core` or `capstone` node depends on a `side` node",
    ]) {
      expect(standardPrompt).toContain(rule);
    }
  });

  it("guards starter stubs from misconceptions and sharpens twin-rep verification", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    for (const rule of [
      "WITHOUT printing `misconception:<tag>`",
      "never pollute the Mistake Journal",
      "`// Twin rep:`",
      "near-transfer",
      "never breaks the main check",
      "small unassisted feature extension to the capstone",
      "Dry-run both the main check (`learn_run_check` with `recordProgress: false`) and the `--twin` check",
      "without crashing or emitting `misconception:<tag>` lines",
    ]) {
      expect(prompt).toContain(rule);
    }
  });

  it("asks for a real project on the installed toolchain, and native files for app skills", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(prompt).toContain("## Toolchain first");
    expect(prompt).toContain("never install anything globally");
    for (const setup of [
      '`"strict": true`',
      "`tsc --noEmit -p exercises`",
      "`exercises/go.mod`",
      "`exercises/Cargo.toml`",
      "`python -m pytest -q`",
      "`blender --background <file> --python <check.py>`",
      "set `targetApp` to the app",
      "`PASS <case>` or `FAIL <case>: <why>`",
    ]) {
      expect(prompt).toContain(setup);
    }
    expect(buildGenerateCoursePrompt({ ...spec, includeExercises: false })).not.toContain(
      "## Toolchain first",
    );
  });

  it("drops exercises and checks when asked for reading material only", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, includeExercises: false });
    expect(prompt).not.toContain("exercises/checks/");
    expect(prompt).not.toContain("learn_run_check");
    expect(prompt).toContain("## No exercises");
    const material = /```markdown\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const node = parseLearnNodeMarkdown(material);
    expect(node).toMatchObject({
      verifierKind: "shell",
      steps: [{ done: false, detail: expect.stringContaining("specific guidance") }],
    });
    expect(node.cue).toContain("recall sentence");
    expect(node.sheet).toContain("key rule 1");
    expect(node.checkSpec).toBeUndefined();
  });

  it("extends an existing course by attaching to its DAG without touching progress", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, mode: "expand" });
    expect(prompt).toContain("Expand the T3 Learn course in `/work/learn`");
    expect(prompt).toContain("Read the existing `course/` folder");
    expect(prompt).toContain("Keep existing nodes, slugs, and the course id");
    expect(prompt).toContain("attach new nodes to the existing DAG");
    expect(prompt).toContain("never as detached Tier-0 roots");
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
