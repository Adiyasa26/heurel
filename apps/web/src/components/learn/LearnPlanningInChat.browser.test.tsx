import { findLatestLearnCourseProposal } from "@heurel/shared/learnPlanning";
import { EnvironmentId, MessageId, ThreadId } from "@heurel/contracts/baseSchemas";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { LearnDraft, LearnDraftProposal } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import ChatMarkdown from "~/components/ChatMarkdown";
import { render } from "../../../test/render";
import { useComposerAmbientContext } from "../chat/composerAmbientContext";
import { ComposerBannerStack } from "../chat/ComposerBannerStack";
import { LearnPlanningChatProvider } from "./LearnPlanningInChat";
import { LearnPlanningChatContext, type LearnPlanningChatHost } from "./LearnPlanningProposalCard";

import { LearnLibraryContext, useLearnDraft, useLearnLibrary } from "./useLearnLibrary";

function PlanningComposer() {
  const ambient = useComposerAmbientContext();
  return <ComposerBannerStack items={ambient?.bannerItems ?? []} />;
}

describe("LearnPlanningInChat", () => {
  it("keeps a newly created draft loading until the lookup resolves ahead of the stream", async () => {
    const env = EnvironmentId.make("remote");
    const draft: LearnDraft = {
      id: "music",
      phase: "drafting",
      revision: 1,
      planningThreadId: ThreadId.make("music-chat"),
      sources: [],
      linkedCourses: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    const pending = Promise.withResolvers<{ ok: true; data: LearnDraft }>();
    function Probe({ id }: { id: string }) {
      const result = useLearnDraft(env, { draftId: id });
      return (
        <output>
          {result.draft === undefined ? "Loading" : (result.draft?.revision ?? "Missing")}
        </output>
      );
    }
    function Library({
      live,
      id = "music",
      removed,
    }: {
      live: ReadonlyMap<string, LearnDraft>;
      id?: string;
      removed?: ReadonlySet<string>;
    }) {
      const studio = useLearnLibrary(env);
      return (
        <LearnLibraryContext
          value={{
            ...studio,
            live,
            removed,
            actions: {
              ...studio.actions,
              getDraft: ({ draftId }) =>
                draftId === draft.id ? pending.promise : Promise.resolve({ ok: true, data: null }),
            },
          }}
        >
          <Probe id={id} />
        </LearnLibraryContext>
      );
    }
    await using screen = await render(<Library live={new Map()} />);
    const output = screen.getByRole("status");
    await expect.element(output).toHaveTextContent("Loading");
    pending.resolve({ ok: true, data: draft });
    await expect.element(output).toHaveTextContent("1");
    await screen.rerender(<Library live={new Map([[draft.id, { ...draft, revision: 2 }]])} />);
    await expect.element(output).toHaveTextContent("2");
    await screen.rerender(<Library live={new Map()} removed={new Set([draft.id])} />);
    await expect.element(output).toHaveTextContent("Missing");
    await screen.rerender(<Library live={new Map()} id="other" />);
    await expect.element(output).toHaveTextContent("Missing");
  });

  it("retains edits across a stale save, and retries the same draft", async () => {
    const requests = { updateDraft: vi.fn(), generateDraft: vi.fn(), stopGeneration: vi.fn() };
    const proposal: LearnDraftProposal = {
      title: "Original",
      topic: "Music",
      size: "quick",
      includeExercises: true,
      staged: false,
      proposal: {
        modules: ["Listen", "Repeat"],
        capstone: "Play a song",
        level: "Beginner",
        summary: "Learn by ear",
        pace: "Weekly",
        approach: "Practice",
      },
    };
    const draft: LearnDraft = {
      id: "music",
      phase: "drafting",
      revision: 4,
      planningThreadId: ThreadId.make("music-chat"),
      sources: [],
      linkedCourses: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      proposal,
    };
    const latest = {
      ...draft,
      revision: 5,
      pendingAssistantProposal: { messageId: MessageId.make("next"), proposal },
      proposal: { ...proposal, title: "Remote plan" },
    };
    const saved = { ...draft, revision: 6, proposal: { ...proposal, title: "Mine" } };
    requests.updateDraft
      .mockResolvedValueOnce({ ok: true, data: { _tag: "Stale", current: latest } })
      .mockResolvedValueOnce({ ok: true, data: { _tag: "Written", draft: saved } });
    requests.generateDraft
      .mockResolvedValueOnce({
        ok: true,
        data: {
          _tag: "Written",
          draft: {
            ...saved,
            revision: 8,
            // The retry must leave the tutor to the server: this one may be gone.
            modelSelection: { instanceId: ProviderInstanceId.make("removed"), model: "gone" },
            lastAttempt: { attemptId: "attempt-1", threadId: "writer", outcome: "interrupted" },
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { _tag: "Written", draft: { ...saved, revision: 9, phase: "generating" } },
      });
    await using screen = await render(
      <LearnPlanningChatProvider
        environmentId={EnvironmentId.make("remote")}
        draft={draft}
        actions={requests}
        permissions={{ canUpdateDraft: true, canGenerateDraft: true, canStopGeneration: true }}
      >
        <PlanningComposer />
      </LearnPlanningChatProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "View plan" }));
    await userEvent.fill(page.getByRole("textbox", { name: "Course title" }), "Mine");
    await userEvent.click(page.getByRole("button", { name: "Save plan" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Remote plan")).toBeVisible();
    const generate = screen.getByRole("button", { name: "Generate course" });
    await userEvent.click(dialog.getByRole("button", { name: "Keep my edits" }));
    expect(requests.updateDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draftId: "music",
        expectedRevision: 5,
        proposal: saved.proposal,
        discardPendingProposal: true,
      }),
    );
    await userEvent.click(generate);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(requests.generateDraft.mock.calls.map(([input]) => input)).toEqual([
      { draftId: "music", expectedRevision: 6 },
      { draftId: "music", expectedRevision: 8 },
    ]);
    await expect.element(screen.getByText("Creating your course")).toBeVisible();
  });

  it("requires a decision before replacing a learner's plan with the tutor suggestion", async () => {
    const original = findLatestLearnCourseProposal(
      [
        "```learn-course-proposal",
        JSON.stringify({
          title: "Original",
          topic: "Music",
          summary: "Ear training",
          capstone: "Play a song",
          level: "Beginner",
          pace: "Weekly",
          approach: "Practice",
          modules: ["Listen", "Repeat"],
        }),
        "```",
      ].join("\n"),
    )!;
    const suggestion = { ...original, title: "Tutor update" };
    const draft: LearnDraft = {
      id: "music",
      phase: "drafting",
      revision: 7,
      planningThreadId: ThreadId.make("music-chat"),
      sources: [],
      linkedCourses: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      proposal: original,
      pendingAssistantProposal: { messageId: MessageId.make("next"), proposal: suggestion },
    };
    const generateDraft = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        _tag: "Stale",
        current: {
          ...draft,
          revision: 9,
          pendingAssistantProposal: undefined,
          proposal: { ...original, title: "Revised plan" },
        },
      },
    });
    const updateDraft = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        _tag: "Written",
        draft: {
          ...draft,
          proposal: suggestion,
          revision: 8,
          pendingAssistantProposal: undefined,
        },
      },
    });
    await using screen = await render(
      <LearnPlanningChatProvider
        environmentId={EnvironmentId.make("remote")}
        draft={draft}
        actions={{ updateDraft, generateDraft, stopGeneration: vi.fn() }}
        permissions={{ canUpdateDraft: true, canGenerateDraft: true, canStopGeneration: true }}
      >
        <PlanningComposer />
      </LearnPlanningChatProvider>,
    );
    const generate = screen.getByRole("button", { name: "Generate course" });
    await expect.element(generate).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Review changes" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Original")).toBeVisible();
    await expect.element(dialog.getByText("Tutor update")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Use latest" }));
    expect(updateDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        draftId: "music",
        expectedRevision: 7,
        acceptPendingProposal: true,
      }),
    );
    await expect.element(generate).toBeEnabled();
    await userEvent.click(generate);
    await expect
      .element(screen.getByText("This plan was updated. Review it before generating."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Keep my edits" }))
      .not.toBeInTheDocument();
    await expect.element(generate).toBeEnabled();
  });

  it("hides interview fences and preserves legacy proposal reviews inside ChatMarkdown", async () => {
    const viewPlan = vi.fn();
    const markdown = [
      "Let's tailor your course.",
      "```learn-context",
      "{malformedContext",
      "```",
      "```learn-question",
      "{malformedQuestion",
      "```",
      "",
      "```learn-question",
      JSON.stringify({
        kind: "single",
        question: "What do you want to build with Go?",
        options: ["Backend APIs", "CLI tools"],
      }),
      "```",
      "",
      "```learn-course-proposal",
      JSON.stringify({
        title: "Go Backend Development",
        topic: "Go backend APIs",
        summary: "Build REST APIs in Go.",
        capstone: "SQLite REST API",
        level: "Go beginner",
        pace: "5 hours/week",
        approach: "Project-based",
        modules: ["Go basics", "HTTP routing", "SQLite"],
      }),
      "```",
    ].join("\n");

    const proposal = findLatestLearnCourseProposal(markdown)!;
    const host: LearnPlanningChatHost = {
      viewPlan,
      draft: {
        id: "draft-1",
        phase: "drafting",
        revision: 3,
        planningThreadId: ThreadId.make("thread-1"),
        proposal: { ...proposal, title: "My edited plan" },
        proposalBasis: { messageId: MessageId.make("old"), origin: "learner" },
        pendingAssistantProposal: {
          messageId: MessageId.make("latest"),
          proposal: { ...proposal, title: "Updated plan" },
        },
        sources: [],
        linkedCourses: [],
        updatedAt: "2026-01-01T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
      },
    };
    await using screen = await render(
      <LearnPlanningChatContext value={host}>
        <ChatMarkdown
          text={markdown.slice(markdown.indexOf("```learn-course-proposal"))}
          streamingId="old"
          cwd={undefined}
        />
        <ChatMarkdown text={markdown} streamingId="latest" cwd={undefined} />
      </LearnPlanningChatContext>,
    );

    await expect.element(screen.getByText("Let's tailor your course.")).toBeVisible();
    expect(screen.container.textContent).not.toMatch(/malformed|Backend APIs|CLI tools/);
    await expect.element(screen.getByText("Updated plan")).toBeVisible();
    await userEvent.click(screen.getByText("View earlier plan"));
    await expect.element(screen.getByText("Go Backend Development")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Tutor suggestion · Review" }));
    expect(viewPlan).toHaveBeenCalledOnce();
  });
});
