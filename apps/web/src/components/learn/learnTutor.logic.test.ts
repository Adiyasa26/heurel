import { ThreadId } from "@heurel/contracts/baseSchemas";
import { LearnBriefContextRecord } from "@heurel/contracts/composerContext";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { LearnNodeKind } from "@heurel/contracts/learn";
import {
  buildLearnCourseAuthoringPrompt,
  learnStagedProgress,
} from "@heurel/shared/learnAuthoring";
import { parseLearnNodeMarkdown, parseLearnTreeJson } from "@heurel/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  buildAskTutorQuizMissPrompt,
  buildAskTutorSelectionPrompt,
  buildRewriteSelectionPrompt,
  buildExplainCheckFailurePrompt,
  buildExplainNodePrompt,
  buildGenerateCoursePrompt,
  buildGenerateCourseTurn,
  buildStagedCourseTurn,
  didLearnTutorTurnSettle,
  learnFreshTutorRunOutcome,
  formatLearnSnapSourceTextFallback,
  isQuickHelpActive,
  learnCaptureToComposerImage,
  learnQuickHelpBlock,
  learnTutorWorkspaceKey,
  pickLiveLearnTutorThreadId,
  prepareLearnTutorTurnForModelCapabilities,
  quickHelpAfterNodeChange,
  readLearnTutorThreadId,
  resolveLearnTutorModelImageInput,
  stageLearnCheckPrompt,
  writeLearnTutorThreadId,
  buildFreshTutorChatPrompt,
  isLearnTutorContextLimitError,
  LEARN_TUTOR_ROTATE_IMAGE_COUNT,
  learnTutorRotationReason,
  learnTutorThreadImages,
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
      selectedText: 'typeof [] is "object"\nso [[Array|arrays]] need Array.isArray',
      headingPath: "Type narrowing > Traps",
      exercisePath: "exercises/type-narrowing.ts",
    });
    expect(prompt).toContain('> typeof [] is "object"\n> so arrays need Array.isArray');
    expect(prompt).toContain("courseId `ts-foundations`");
    expect(prompt).toContain("nodeSlug `type-narrowing`");
    expect(prompt).toContain("Section: Type narrowing > Traps");
    expect(prompt).toContain("Exercise file: `exercises/type-narrowing.ts`");
    expect(prompt).toContain("do not write the full solution");
    expect(prompt).not.toContain("learn_propose_patch");
  });
  it("gives the tutor the anchor and a separate rewrite instruction", () => {
    const anchor = { text: "typeof []", start: 0, end: 9, prefix: "", suffix: " is" };
    const prompt = buildRewriteSelectionPrompt({ ...NODE, anchor, instruction: "give an example" });
    expect(prompt).toContain(JSON.stringify(anchor));
    expect(prompt).toContain("> give an example");
    expect(prompt).toContain("learn_propose_patch");
    expect(prompt).toContain('op: "rewrite"');
    expect(prompt).not.toContain('replacement: "give an example"');
  });

  it("leaves out the section and exercise lines when there are none", () => {
    const prompt = buildAskTutorSelectionPrompt({ ...NODE, selectedText: "narrowing" });
    expect(prompt).not.toContain("Section:");
    expect(prompt).not.toContain("Exercise file:");
    expect(prompt).not.toContain("full solution");
  });
});

describe("buildAskTutorQuizMissPrompt", () => {
  it("quotes the question, the learner's answer, and the quiz's explanation", () => {
    const prompt = buildAskTutorQuizMissPrompt({
      ...NODE,
      question: "What does [[typeof]] [] return?",
      answer: '"array"',
      explanation: "Arrays are objects.",
      misconceptionTag: "typeof-array",
    });
    expect(prompt).toContain("Question:\n> What does typeof [] return?");
    expect(prompt).toContain('My answer:\n> "array"');
    expect(prompt).toContain("The quiz says:\n> Arrays are objects.");
    expect(prompt).toContain("Misconception: `typeof-array`");
    expect(prompt).toContain("nodeSlug `type-narrowing`");
    expect(
      buildAskTutorQuizMissPrompt({ ...NODE, question: "Why?", answer: " ", explanation: "So." }),
    ).toContain("My answer:\n> (no answer)");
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

const isLearnBriefRecord = Schema.is(LearnBriefContextRecord);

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

  const templateOf = (prompt: string, kind: string) => {
    const open = `<heurel-author file="forms/${kind}.md">`;
    const start = prompt.indexOf(open);
    const form = prompt.slice(start, prompt.indexOf("</heurel-author>", start));
    return /^## Template\n\n(`{3,4})markdown[^\n]*\n([\s\S]*?)\n\1$/m.exec(form)?.[2] ?? "";
  };

  it("shows one line in the chat and carries the full brief as a learn-brief record", () => {
    const turn = buildGenerateCourseTurn(spec);
    expect(turn.prompt).toBe("Create a Heurel course on: Effect-TS fundamentals");
    expect(turn.brief).toMatchObject({
      kind: "learn-brief",
      topic: "Effect-TS fundamentals",
      label: "Effect-TS fundamentals",
      brief: buildLearnCourseAuthoringPrompt(spec),
    });
    expect(turn.brief.contextId.startsWith("learn-brief_")).toBe(true);
    expect(isLearnBriefRecord(turn.brief)).toBe(true);
    expect(buildGenerateCourseTurn({ ...spec, mode: "expand" }).prompt).toBe(
      "Expand this Heurel course with: Effect-TS fundamentals",
    );
  });

  it("sends the next stage of a staged course as one line plus a valid brief record", () => {
    const nodes = [
      { slug: "intro", cluster: "basics", readiness: "ready" as const },
      { slug: "layers", kind: "article", cluster: "services", readiness: "planned" as const },
    ];
    const clusters = [{ id: "services", title: "Services" }];
    const progress = learnStagedProgress(nodes, clusters)!;
    const turn = buildStagedCourseTurn({
      workspaceRoot: "/work/learn",
      courseTitle: "Effect-TS",
      nodes,
      progress,
    });
    expect(turn?.prompt).toBe("Continue the Heurel course Effect-TS: Services");
    expect(turn && isLearnBriefRecord(turn.brief)).toBe(true);
    const adapted = buildStagedCourseTurn({
      workspaceRoot: "/work/learn",
      courseTitle: "Effect-TS",
      nodes,
      progress,
      learner: { passed: ["intro"], assisted: [], mistakes: [] },
    });
    expect(adapted && isLearnBriefRecord(adapted.brief)).toBe(true);
    expect(adapted?.brief.brief).toContain("- Passed unaided: `intro`");
    expect(
      buildStagedCourseTurn({
        workspaceRoot: "/work/learn",
        courseTitle: "Effect-TS",
        nodes,
        progress: { ...progress, next: null },
      }),
    ).toBeNull();
  });

  it("hands the agent the shared two-phase authoring contract", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(prompt).toBe(buildLearnCourseAuthoringPrompt(spec));
    expect(
      prompt.startsWith("Author a Heurel course in `/work/learn` on: Effect-TS fundamentals"),
    ).toBe(true);
    expect(prompt).toContain("What they already know: Knows TypeScript");
    expect(prompt).toContain("Learner: a beginner: define every term");

    const taste = prompt.indexOf("## Phase 1: taste");
    const files = prompt.indexOf("## Phase 2: files Heurel reads");
    const verify = prompt.indexOf("## Phase 3: verify, then report");
    expect(taste).toBeGreaterThan(-1);
    expect(files).toBeGreaterThan(taste);
    expect(verify).toBeGreaterThan(files);
    expect(prompt).toContain("Write `course/LEARNING_TASTE.md` for this topic");
    expect(prompt).toContain("Never touch `.heurel-learn/`");
    expect(prompt).toContain("Never touch `AGENTS.md`");
    expect(prompt).toContain("workspaceRoot `/work/learn`");
  });

  it("asks for a deep, branching DAG that Heurel parses with every kind", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, size: "standard" });
    expect(prompt).toContain("`standard`: focus on 4 to 5 core generators");
    expect(prompt).toContain("each opened by a `landmark` article");
    expect(prompt).toContain("1 to 5 color clusters");

    const treeJson = /```json[^\n]*\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? "";
    const tree = parseLearnTreeJson(JSON.parse(treeJson));
    expect(tree?.clusters?.length ?? 0).toBeGreaterThan(1);
    expect(new Set(tree?.entries.map((entry) => entry.kind))).toEqual(
      new Set(LearnNodeKind.literals),
    );
    for (const entry of tree?.entries ?? []) {
      expect(entry, entry.slug).toMatchObject({ cluster: expect.any(String) });
    }
  });

  it("ships a form for each of the three node kinds", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(LearnNodeKind.literals).toHaveLength(3);
    for (const kind of LearnNodeKind.literals) {
      expect(prompt).toContain(`<heurel-author file="forms/${kind}.md">`);
      const node = parseLearnNodeMarkdown(templateOf(prompt, kind));
      expect(node.kind, kind).toBe(kind);
      expect(node.cue, kind).not.toBe("");
    }
    expect(prompt).toContain("inline in `material.md` YAML frontmatter");
    expect(prompt).toContain("No numeric prefixes such as `01-`");
  });

  it("verifies quizzes, which Heurel grades itself", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    expect(prompt).toContain(
      "Confirm every `quiz:` block has a `passThreshold` and 3 or 4 questions with in-range `correctIndices`",
    );
    expect(prompt).toContain("`quiz` nodes need no exercise or check");
    const quiz = parseLearnNodeMarkdown(templateOf(prompt, "quiz"));
    expect(quiz.quiz?.passThreshold).toBe(0.66);
    expect(quiz.quiz?.questions.map((question) => question.kind)).toEqual([
      "single-choice",
      "multi-choice",
      "short-answer",
    ]);
    expect(quiz.checkSpec).toBeUndefined();
  });

  it("sizes the course by level and preset", () => {
    expect(buildGenerateCoursePrompt(spec)).toContain("`quick`: focus on 2 to 3 core generators");
    expect(buildGenerateCoursePrompt({ ...spec, size: "deep" })).toContain(
      "`deep`: focus on 5 core generators plus deeper branch trade-offs",
    );
    expect(buildGenerateCoursePrompt({ ...spec, level: "advanced" })).toContain(
      "Learner: an advanced learner: be dense and precise",
    );
  });

  it("asks for exercises, a real toolchain, and dry-run checks only when exercises are on", () => {
    const prompt = buildGenerateCoursePrompt(spec);
    for (const rule of [
      "### Toolchain first",
      "never install anything globally",
      "`exercises/Cargo.toml`",
      "`PASS <case>` or `FAIL <case>: <why>`",
      "Guard every `misconception:<tag>` line",
      '`learn_run_check` with `variant: "twin"` and `recordProgress: false`',
    ]) {
      expect(prompt).toContain(rule);
    }
    const handsOn = parseLearnNodeMarkdown(templateOf(prompt, "hands-on"));
    expect(handsOn.kind).toBe("hands-on");
    expect(handsOn.checkSpec).toBeDefined();
    expect(handsOn.hints).toHaveLength(4);
    expect(handsOn.twinRep?.checkSpec).toBeDefined();

    const readingOnly = buildGenerateCoursePrompt({ ...spec, includeExercises: false });
    expect(readingOnly).toContain("### No exercises");
    expect(readingOnly).toContain(
      "Keep `quiz` nodes and verifiable `wager` / `causal-parameter-explorer` primitives: Heurel grades them itself.",
    );
    expect(readingOnly).not.toContain("### Toolchain first");
    expect(readingOnly).not.toContain(
      '`learn_run_check` with `variant: "twin"` and `recordProgress: false`',
    );
  });

  it("extends an existing course by attaching to its DAG without touching progress", () => {
    const prompt = buildGenerateCoursePrompt({ ...spec, mode: "expand" });
    expect(
      prompt.startsWith("Expand the Heurel course in `/work/learn` with new material on:"),
    ).toBe(true);
    expect(prompt).toContain("Update `course/LEARNING_TASTE.md`");
    expect(prompt).toContain("Keep existing nodes, slugs, clusters, and the course id");
    expect(prompt).toContain("never as detached roots");
    expect(prompt).toContain("Never touch `.heurel-learn/`");
    expect(prompt).not.toContain("replace its tree and node files");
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
    storage.setItem("heurel:learn-tutor-threads:v1", "{not json");
    expect(readLearnTutorThreadId(key, storage)).toBeNull();
    storage.setItem("heurel:learn-tutor-threads:v1", JSON.stringify({ [key]: 42 }));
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

describe("learnFreshTutorRunOutcome", () => {
  it("waits while the new thread has not shown up or not started its turn", () => {
    expect(learnFreshTutorRunOutcome(null, false)).toBe("working");
    expect(learnFreshTutorRunOutcome("idle", true)).toBe("working");
    expect(learnFreshTutorRunOutcome("running", true)).toBe("working");
  });

  it("succeeds only on a completed run, even one that finished before it was seen working", () => {
    expect(learnFreshTutorRunOutcome("completed", true)).toBe("completed");
    for (const status of ["failed", "interrupted", "cancelled", "rolled_back"] as const) {
      expect(learnFreshTutorRunOutcome(status, true)).toBe("failed");
    }
    expect(learnFreshTutorRunOutcome(null, true)).toBe("failed");
  });
});

describe("learnCaptureToComposerImage", () => {
  const source = {
    kind: "snap-shot" as const,
    capturedAt: "2026-12-06T00:00:00.000Z",
    appName: "Visual Studio Code",
    windowTitle: "main.ts",
  };

  it("turns a captured window into a composer image that keeps its source", () => {
    const image = learnCaptureToComposerImage(
      {
        captured: true,
        appName: "Visual Studio Code",
        dataUrl: "data:image/jpeg;base64,AAEC",
        mimeType: "image/jpeg",
        source,
      },
      "snap-1",
    );
    expect(image).toMatchObject({
      type: "image",
      id: "snap-1",
      name: "Visual-Studio-Code.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 3,
      previewUrl: "data:image/jpeg;base64,AAEC",
      source,
    });
    expect(image?.file.size).toBe(3);
  });

  it("gives nothing for a capture that failed or carried no picture", () => {
    expect(learnCaptureToComposerImage({ captured: false, error: "No target." })).toBeNull();
    expect(learnCaptureToComposerImage({ captured: true, appName: "Excel" })).toBeNull();
  });
});

describe("stageLearnCheckPrompt", () => {
  it("stages the request after what the learner typed, once", () => {
    expect(stageLearnCheckPrompt("", "Check it.")).toBe("Check it.");
    const staged = "My edges pinch.\n\nCheck it.";
    expect(stageLearnCheckPrompt("My edges pinch.  ", "Check it.")).toBe(staged);
    expect(stageLearnCheckPrompt(staged, "Check it.")).toBe(staged);
  });
});

describe("Quick Help", () => {
  const onA = { courseId: "excel", nodeSlug: "a" };
  const activeOn = (local: typeof onA | null, nodeSlug: string) =>
    isQuickHelpActive({ overlay: null, local, courseId: "excel", nodeSlug });

  it("is off again after a -> b -> a", () => {
    let local: typeof onA | null = onA;
    const seen = [activeOn(local, "a")];
    local = quickHelpAfterNodeChange(local, "b");
    seen.push(activeOn(local, "b"));
    local = quickHelpAfterNodeChange(local, "a");
    seen.push(activeOn(local, "a"));
    expect(seen).toEqual([true, false, false]);
  });

  it("survives re-picking the step it is on", () => {
    const local = quickHelpAfterNodeChange(onA, "a");
    expect(local).toBe(onA);
    expect(activeOn(local, "a")).toBe(true);
  });

  it("is inactive on a step it does not name, as after an automatic advance", () => {
    expect(activeOn(onA, "b")).toBe(false);
    expect(
      isQuickHelpActive({ overlay: null, local: onA, courseId: "blender", nodeSlug: "a" }),
    ).toBe(false);
  });

  it("reads the Hands-On session's Quick Help for its own course, and the page's otherwise", () => {
    const overlay = { active: true, courseId: "excel", quickHelp: null };
    // A session on this course holds it, so the page's copy does not count.
    expect(isQuickHelpActive({ overlay, local: onA, courseId: "excel", nodeSlug: "a" })).toBe(
      false,
    );
    expect(
      isQuickHelpActive({
        overlay: { ...overlay, quickHelp: onA },
        local: null,
        courseId: "excel",
        nodeSlug: "a",
      }),
    ).toBe(true);
    expect(
      isQuickHelpActive({
        overlay: { ...overlay, active: false, quickHelp: onA },
        local: null,
        courseId: "excel",
        nodeSlug: "a",
      }),
    ).toBe(false);
    expect(
      isQuickHelpActive({
        overlay: { ...overlay, courseId: "blender" },
        local: onA,
        courseId: "excel",
        nodeSlug: "a",
      }),
    ).toBe(true);
  });

  it("is off on capstones and locked steps", () => {
    expect(learnQuickHelpBlock({ status: "active", role: "core" })).toBeNull();
    expect(learnQuickHelpBlock({ status: "active", role: "capstone" })).toBe("capstone");
    expect(learnQuickHelpBlock({ status: "locked" })).toBe("locked");
  });
});

describe("tutor chat rotation", () => {
  const image = (id: string) => ({
    type: "image" as const,
    id,
    name: `${id}.jpg`,
    mimeType: "image/jpeg",
    sizeBytes: 1,
  });
  const userItem = (attachments: ReadonlyArray<ReturnType<typeof image>>) =>
    ({ type: "user_message", attachments }) as never;

  it("counts each sent image once across turn items and messages", () => {
    const images = learnTutorThreadImages({
      turnItems: [userItem([image("a"), image("b")]), { type: "assistant_message" } as never],
      messages: [
        { role: "user", attachments: [image("b"), image("c")] },
        { role: "assistant", attachments: [image("d")] },
      ] as never,
    });
    expect([...images.keys()]).toEqual(["a", "b", "c"]);
  });

  it("offers a fresh chat from 8 images, or at once on a context-limit failure", () => {
    expect(LEARN_TUTOR_ROTATE_IMAGE_COUNT).toBe(8);
    expect(learnTutorRotationReason({ imageCount: 7, lastError: null })).toBeNull();
    expect(learnTutorRotationReason({ imageCount: 8, lastError: null })).toBe("images");
    expect(
      learnTutorRotationReason({
        imageCount: 1,
        lastError: "prompt is too long: 210000 tokens > 200000 maximum",
      }),
    ).toBe("context-limit");
    expect(
      learnTutorRotationReason({
        imageCount: 9,
        lastError: "Provider failed",
        lastErrorCode: "ContextOverflowError",
      }),
    ).toBe("context-limit");
  });

  it("does not mistake other failures for the context limit", () => {
    expect(isLearnTutorContextLimitError({ lastError: "Rate limit reached" })).toBe(false);
    expect(isLearnTutorContextLimitError({ lastError: "Usage limit reached until 5pm" })).toBe(
      false,
    );
    expect(
      isLearnTutorContextLimitError({ lastError: "This model's maximum context length is 128000" }),
    ).toBe(true);
  });

  it("seeds a fresh chat with where the last session ended", () => {
    const prompt = buildFreshTutorChatPrompt({ nodeSlug: "bevel", summary: " Passed step 2. " });
    expect(prompt).toContain("Where the last session ended (bevel): Passed step 2.");
    expect(prompt).toContain("progress, mastery, and check history are saved");
    expect(buildFreshTutorChatPrompt(null)).not.toContain("Where the last session ended");
  });
});

describe("ModelCapabilities.imageInput tutor fallback", () => {
  const providers = [
    {
      instanceId: ProviderInstanceId.make("codex"),
      models: [
        {
          slug: "text-only",
          name: "Text Only",
          isCustom: false,
          aliases: ["text-only-alias"],
          capabilities: { optionDescriptors: [], imageInput: false },
        },
        {
          slug: "vision",
          name: "Vision",
          isCustom: false,
          capabilities: { optionDescriptors: [], imageInput: true },
        },
        {
          slug: "unknown",
          name: "Unknown",
          isCustom: false,
          capabilities: { optionDescriptors: [] },
        },
      ],
    },
  ];

  it("resolves model imageInput by slug or alias and leaves unknown models undefined", () => {
    expect(
      resolveLearnTutorModelImageInput({
        providers,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "text-only",
        },
      }),
    ).toBe(false);
    expect(
      resolveLearnTutorModelImageInput({
        providers,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "text-only-alias",
        },
      }),
    ).toBe(false);
    expect(
      resolveLearnTutorModelImageInput({
        providers,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "vision",
        },
      }),
    ).toBe(true);
    expect(
      resolveLearnTutorModelImageInput({
        providers,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "unknown",
        },
      }),
    ).toBeUndefined();
    expect(resolveLearnTutorModelImageInput({ providers, modelSelection: null })).toBeUndefined();
  });

  it("drops image attachments only when imageInput is false while keeping captured window source text", () => {
    const snapImage = {
      type: "image" as const,
      name: "snap.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 128,
      dataUrl: "data:image/jpeg;base64,AAAA",
      source: {
        kind: "snap-shot" as const,
        capturedAt: "2026-04-01T00:00:00.000Z",
        appName: "Blender",
        windowTitle: "scene.blend - Blender",
        accessibleText: "Object Mode > Add Modifier > Bevel",
      },
    };
    const textFile = {
      type: "file" as const,
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 24,
      dataUrl: "data:text/plain;base64,aGVsbG8=",
    };

    const fallback = prepareLearnTutorTurnForModelCapabilities({
      prompt: "Check my modifier stack.",
      attachments: [snapImage, textFile],
      imageInput: false,
    });
    expect(fallback.droppedImages).toBe(1);
    expect(fallback.attachments).toEqual([textFile]);
    expect(fallback.prompt).toContain("Check my modifier stack.");
    expect(fallback.prompt).toContain("does not accept image inputs");
    expect(fallback.prompt).toContain("App: Blender");
    expect(fallback.prompt).toContain("Window: scene.blend - Blender");
    expect(fallback.prompt).toContain("Object Mode > Add Modifier > Bevel");

    // When imageInput is true or undefined ("unknown -> send"), images stay attached unchanged.
    for (const imageInput of [true, undefined] as const) {
      const unchanged = prepareLearnTutorTurnForModelCapabilities({
        prompt: "Check my modifier stack.",
        attachments: [snapImage],
        imageInput,
      });
      expect(unchanged.droppedImages).toBe(0);
      expect(unchanged.attachments).toEqual([snapImage]);
      expect(unchanged.prompt).toBe("Check my modifier stack.");
    }
  });

  it("formats element-tree accessibility context when flat text is absent", () => {
    const summary = formatLearnSnapSourceTextFallback({
      kind: "snap-shot",
      capturedAt: "2026-04-01T00:00:00.000Z",
      appName: "Figma",
      windowTitle: "Hero.fig",
      accessibility: {
        format: "element-tree",
        coordinateSpace: "captured-image",
        imageSize: { width: 1440, height: 900 },
        truncated: false,
        root: {
          role: "window",
          name: "Hero.fig",
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          children: [
            {
              role: "button",
              name: "Export",
              bounds: { x: 10, y: 10, width: 80, height: 24 },
              children: [],
            },
            {
              role: "textfield",
              name: "Width",
              value: "1440",
              bounds: { x: 100, y: 10, width: 100, height: 24 },
              children: [],
            },
          ],
        },
      },
    });
    expect(summary).toContain("App: Figma");
    expect(summary).toContain("Window: Hero.fig");
    expect(summary).toContain("button: Export");
    expect(summary).toContain("textfield: Width | value=1440");
  });
});
