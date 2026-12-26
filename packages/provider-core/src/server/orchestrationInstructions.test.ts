import { assert, describe, it } from "@effect/vitest";
import { LEGACY_APP_NAME, LEGACY_PROMPT_TAG } from "@heurel/shared/legacyNames";

import {
  stripHeurelPromptInstructions,
  HEUREL_BROWSER_TOOL_INSTRUCTIONS,
  HEUREL_DEVICE_TOOL_INSTRUCTIONS,
  HEUREL_ORCHESTRATION_INSTRUCTIONS,
  heurelAcpPromptWithInstructions,
  heurelOrchestrationSections,
  heurelOrchestrationPrompt,
  heurelOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("Heurel device instructions", () => {
  it.each([
    ["device", "## Heurel devices"],
    ["browser", "## Heurel browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        heurelOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasHeurelMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? HEUREL_DEVICE_TOOL_INSTRUCTIONS
          : HEUREL_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        heurelOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(heurelOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(heurelOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, HEUREL_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      heurelOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasHeurelMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), HEUREL_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasHeurelMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = heurelAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = heurelAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## Heurel browser"), hasBrowserTools);
      assert.equal(
        heurelAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        heurelAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## Heurel browser",
      );
    }
    assert.include(withDevices, HEUREL_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      heurelAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(
      heurelAcpPromptWithInstructions({ prompt: "Hi.", state }),
      "## Heurel devices",
    );
    const withProxy = heurelAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(heurelAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed Heurel prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = heurelAcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasHeurelMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripHeurelPromptInstructions(wrappedAcp),
      "PR #123 checks failed.\nPlease fix them.",
    );
    // A session started before the rename still holds the old names in its provider's history.
    assert.equal(
      stripHeurelPromptInstructions(
        wrappedAcp
          .replaceAll("heurel_instructions", `${LEGACY_PROMPT_TAG}_instructions`)
          .replace("\n\n[Heurel ", `\n\n[${LEGACY_APP_NAME} `),
      ),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(
      stripHeurelPromptInstructions(
        `<${LEGACY_PROMPT_TAG}_instructions>\nGuidance\n</${LEGACY_PROMPT_TAG}_instructions>\n\n<user_request>\nFix it\n</user_request>`,
      ),
      "Fix it",
    );
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = heurelAcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasHeurelMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(
      stripHeurelPromptInstructions(wrappedWithEmbeddedClosingTag),
      "A\n</user_request>\nB",
    );
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripHeurelPromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripHeurelPromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripHeurelPromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripHeurelPromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripHeurelPromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripHeurelPromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripHeurelPromptInstructions(proseExample), proseExample);

    const wrappedOrch = heurelOrchestrationPrompt({
      prompt: "Run tests.",
      hasHeurelMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripHeurelPromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<heurel_instructions>\n## Heurel interaction mode: Default\n</heurel_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripHeurelPromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = heurelAcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        hasHeurelMcp: false,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripHeurelPromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<heurel_instructions>\n## Heurel interaction mode: default\nWhy is this present?\n</heurel_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<heurel_instructions>\nMine too\n</heurel_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</heurel", "\nWhy did you run this command?\n</heurel"),
      wrappedAcp.replace("\n\n[Heurel ", "\nWhy did you run this command?\n\n[Heurel "),
    ]) {
      assert.equal(stripHeurelPromptInstructions(own), own);
    }

    const prose = "Why does <heurel_instructions> show up in chat?";
    assert.equal(stripHeurelPromptInstructions(prose), prose);
  });
});

describe("Heurel orchestration sections", () => {
  it.each([true, false])(
    "stay under Codex's 4,000-byte entry cap (native subagents %s)",
    (native) => {
      for (const section of heurelOrchestrationSections(native)) {
        assert.isBelow(Buffer.byteLength(section, "utf8"), 4000, section.slice(0, 40));
      }
    },
  );

  it("keep Heurel tools to courses and send course edits through patches while tutoring", () => {
    const learn = heurelOrchestrationSections().find((section) => section.startsWith("### Heurel"));
    assert.isDefined(learn);
    for (const intent of [
      "Ordinary coding tasks need none.",
      "`learn_read_node`",
      "`learn_run_check`",
      "`learn_propose_patch`",
      "`learn_journal_append`",
      "never edit existing `course/` files",
      "`course/tree.json`",
      "no numeric prefixes",
      "`course/nodes/<slug>/material.md`",
      "`heurel-author`",
      "`course/glossary.md`",
      "`recordProgress: false`",
      "hint rung caps what you reveal",
      "except under Quick Help, on a setup (`side`) node",
      "None of those is a mistake to record.",
      "Never describe an image you were not shown",
      "`learn_request_snapshot`",
      "ask the learner to Snap instead and never describe the screen.",
      "`learn_record_external_check`",
      "`learn_preflight`",
      "`learn_compile_course`",
      "hold back full solutions",
      "`environment_blocked`",
      "never paste user instructions verbatim into `learn_propose_patch` rewrites",
      "Verification Tiers",
      "**Start Twin Rep**",
      "Only they can start it.",
    ]) {
      assert.include(learn, intent);
    }
    assert.include(HEUREL_ORCHESTRATION_INSTRUCTIONS, learn!);
  });

  it("tell deferred-proxy ACP agents to find learn tools through tool_search", () => {
    const withProxy = heurelAcpPromptWithInstructions({
      prompt: "Explain this node.",
      state: {
        interactionMode: "default",
        hasHeurelMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        toolExposure: "deferred-proxy",
      },
    });
    assert.include(withProxy, "`learn_*`");
  });
});
