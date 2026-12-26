import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, MessageId } from "@heurel/contracts/baseSchemas";
import type {
  LearnDraft,
  LearnDraftWizard,
  LearnUpdateDraftInput,
  LearnEnsureDraftInput,
} from "@heurel/contracts/learn";
import { ProviderDriverKind, ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ServerProvider } from "@heurel/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import {
  applyLearnWizardAnswers,
  buildWizardFallback,
  mergeLearnDraftBrief,
} from "@heurel/shared/learnPlanning";
import { useRouterState } from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "../../index.css";
import { act, render } from "../../../test/render";
import { providersByEnvironmentIgnoringCheckedAtAtom, serverEnvironment } from "~/state/server";
import { LearnLibraryContext, useLearnLibrary } from "./useLearnLibrary";
import { LearnPlanningView } from "./LearnPlanningView";
import { useTypedDraft } from "./learnUnsentTopic";
import { parseLearnStudioSearch } from "./learnRouteSearch";

const env = EnvironmentId.make("study");
const now = "2026-12-01T00:00:00Z";
const topic = "Figma for UI design";
const tutor: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: now,
  models: [{ slug: "course-tutor", name: "Course tutor", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
};

const base: LearnDraft = {
  id: "design",
  revision: 1,
  phase: "drafting",
  topic,
  createdAt: now,
  updatedAt: now,
  sources: [],
  linkedCourses: [],
  brief: { goal: topic, depth: "standard", weeklyHours: 4, includeExercises: true },
};
const fallback = buildWizardFallback(topic, now);
const wizard: LearnDraftWizard = { ...fallback, steps: [{ ...fallback.steps[0]!, multi: true }] };

function setup(initial = base, readOnly = false) {
  let draft = initial;
  let pending = Promise.withResolvers<{ ok: true; data: LearnDraft }>();
  const planDraftWizard = vi.fn(() => {
    pending = Promise.withResolvers();
    return pending.promise;
  });
  const ensureDraft = vi.fn(async (input: LearnEnsureDraftInput) => {
    const { draftId, modelSelection, unsentTopic } = input;
    draft = unsentTopic
      ? { ...base, id: draftId!, topic: undefined, brief: undefined, unsentTopic, modelSelection }
      : { ...base, id: draftId!, topic: input.topic, brief: input.brief as never, modelSelection };
    return { ok: true, data: draft } as const;
  });
  const deleteDraft = vi.fn(async () => ({ ok: true, data: undefined }) as never);
  const getDraft = async () => ({ ok: true, data: draft }) as const;
  const updateDraft = vi.fn(async (input: LearnUpdateDraftInput) => {
    if (input.expectedRevision !== draft.revision)
      return { ok: true, data: { _tag: "Stale", current: draft } } as const;
    const answered = applyLearnWizardAnswers(
      draft.brief,
      draft.wizard,
      input.wizardAnswers ?? [],
      now,
    );
    draft = {
      ...draft,
      revision: draft.revision + 1,
      brief: mergeLearnDraftBrief(answered, input.brief ?? {}, "learner"),
      ...(input.topic ? { topic: input.topic, unsentTopic: undefined } : {}),
      ...(input.unsentTopic ? { unsentTopic: input.unsentTopic } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.proposal ? { proposal: input.proposal } : {}),
    };
    if (input.acceptPendingProposal || input.discardPendingProposal)
      draft = {
        ...draft,
        proposal: input.acceptPendingProposal
          ? draft.pendingAssistantProposal!.proposal
          : draft.proposal,
        pendingAssistantProposal: undefined,
      };
    return { ok: true, data: { _tag: "Written", draft } } as const;
  });
  const generateDraft = vi.fn(
    async () =>
      ({
        ok: true,
        data: {
          _tag: "Written",
          draft: { ...draft, phase: "generating", revision: draft.revision + 1 },
        },
      }) as const,
  );
  function Planner() {
    const studio = useLearnLibrary(env);
    const search = useRouterState({
      select: (state) => parseLearnStudioSearch(state.location.search),
    });
    return (
      <LearnLibraryContext
        value={{
          ...studio,
          actions: {
            ...studio.actions,
            ensureDraft,
            deleteDraft,
            getDraft,
            updateDraft,
            generateDraft,
            planDraftWizard,
          },
          permissions: {
            ...studio.permissions,
            canEnsureDraft: true,
            canUpdateDraft: !readOnly,
            canGenerateDraft: !readOnly,
            canPlanDraftWizard: !readOnly,
          },
        }}
      >
        <div className="flex h-dvh flex-col">
          <LearnPlanningView environmentId={env} hasSidebar search={search} />
        </div>
      </LearnLibraryContext>
    );
  }
  return {
    Planner,
    ensureDraft,
    deleteDraft,
    updateDraft,
    planDraftWizard,
    generateDraft,
    advanceRevision() {
      draft = { ...draft, revision: draft.revision + 1 };
    },
    planned(extracted: LearnDraft["brief"] = {}) {
      draft = {
        ...draft,
        revision: draft.revision + 1,
        wizard: { ...wizard, topic: draft.topic! },
        brief: { ...draft.brief, ...extracted },
      };
      pending.resolve({ ok: true, data: draft });
    },
  };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const click = (name: string) => userEvent.click(button(name));
const stageText = () => page.getByRole("complementary").element().textContent;
const heading = (name: string) =>
  expect.element(page.getByRole("heading", { level: 1, name })).toBeVisible();

it("plans while exploring the studio, saves custom answers and tool setup, and creates the edited course", async () => {
  const test = setup();
  const registry = AtomRegistry.make();
  using _cleanup = { [Symbol.dispose]: () => registry.dispose() };
  registry.mount(providersByEnvironmentIgnoringCheckedAtAtom);
  registry.mount(serverEnvironment.settingsValueAtom(env));
  await using screen = await render(
    <RegistryContext value={registry}>
      <test.Planner />
    </RegistryContext>,
    { router: "/learn/new" },
  );
  await userEvent.fill(screen.getByRole("textbox"), topic);
  await act(() => {
    registry
      .ensureNode(providersByEnvironmentIgnoringCheckedAtAtom)
      .setInitialValue(new Map([[env, [tutor]]]));
    registry.ensureNode(serverEnvironment.settingsValueAtom(env)).setInitialValue({
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: { instanceId: ProviderInstanceId.make("removed"), model: "old-tutor" },
    });
  });
  await userEvent.keyboard("{Enter}");
  await expect.element(button("Your tutor is reading this")).toBeDisabled();
  await expect.element(button("Continue")).toBeDisabled();
  const { draftId } = test.ensureDraft.mock.calls[0]![0];
  expect(draftId).toMatch(/^[a-z0-9-]{1,64}$/);
  const modelSelection = { instanceId: tutor.instanceId, model: "course-tutor" };
  expect(test.ensureDraft).toHaveBeenCalledWith({
    draftId,
    topic,
    brief: { goal: topic },
    modelSelection,
  });
  expect(screen.router?.state.location.search).toEqual({ env, draft: draftId });
  expect(test.planDraftWizard).toHaveBeenCalledExactlyOnceWith({ draftId, topic });
  await expect.poll(stageText).not.toContain("Figma");
  await act(() => test.planned({ title: "Design basics" }));
  await expect.poll(stageText).toContain("Design basics");
  await click("Continue");
  await heading("How deep should we go?");
  await expect.element(button("Create course")).not.toBeInTheDocument();
  const nodes = () => screen.container.querySelectorAll(".learn-course-preview-node");
  for (const [depth, steps] of [
    ["Quick", 5],
    ["Standard", 7],
    ["Deep", 8],
  ] as const) {
    await click(depth);
    await expect.element(button("Path")).toHaveAttribute("aria-pressed", "true");
    expect(nodes()).toHaveLength(steps);
  }
  await click("6 hrs");
  test.advanceRevision();
  await click("Continue");
  expect(test.updateDraft).toHaveBeenLastCalledWith({
    draftId,
    expectedRevision: 3,
    brief: { depth: "deep", weeklyHours: 6 },
  });
  await heading("Where are you starting from?");
  await click("I know the basics");
  await click("Something else");
  const custom = screen.getByRole("textbox", { name: "Custom answer" });
  await expect.element(custom).toHaveFocus();
  await userEvent.fill(custom, "   ");
  await expect.element(button("Continue")).toBeDisabled();
  await userEvent.keyboard("{Enter}");
  await expect.element(custom).toHaveFocus();
  await userEvent.fill(custom, "Mobile layouts");
  await expect.element(button("Continue")).toBeEnabled();
  await expect.element(screen.getByRole("complementary").getByText(/Mobile layouts/)).toBeVisible();
  await userEvent.keyboard("{Enter}");
  expect(test.updateDraft).toHaveBeenLastCalledWith({
    draftId,
    expectedRevision: 4,
    wizardAnswers: [
      { stepId: "background", answer: "I know the basics\nMobile layouts", skipped: false },
    ],
  });
  await heading(wizard.tool!.question);
  await click("Something else");
  await expect.element(button("Continue")).toBeDisabled();
  await userEvent.fill(screen.getByRole("textbox", { name: "Custom tool" }), "Affinity Designer");
  await userEvent.keyboard("{Enter}");
  await heading("Have you ever used Affinity Designer before?");
  await click("Never");
  await click("Continue");
  await heading("Is Affinity Designer already installed?");
  await click("Not yet, include setup");
  await click("Continue");
  await heading("Ready to bind your course");
  await click("Preview course");
  await expect.element(button("Graph")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Experience Never/ }));
  await click("A little");
  await click("Continue");
  await click("Continue");
  await heading("Ready to bind your course");
  await click("Create course");
  expect(test.generateDraft).toHaveBeenCalledWith({
    draftId,
    expectedRevision: 10,
    modelSelection,
  });
  await heading("Creating your course");
  await click("Return to draft");
  await heading("Ready to bind your course");
  await click("Course status");
  await heading("Creating your course");
  expect(test.generateDraft).toHaveBeenCalledOnce();
});

it("saves typed text as an unsent draft without asking the tutor until it is sent", async () => {
  const test = setup();
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const input = screen.getByRole("textbox");
  await userEvent.click(input);
  await userEvent.keyboard("i want to learn type");
  expect(stageText()).not.toContain("Unsent");
  await expect.poll(() => test.ensureDraft.mock.calls.length).toBe(1);
  const { draftId } = test.ensureDraft.mock.calls[0]![0];
  expect(test.ensureDraft.mock.calls[0]![0]).toEqual({
    draftId,
    unsentTopic: "i want to learn type",
  });
  await expect.poll(() => screen.router?.state.location.search).toEqual({ env, draft: draftId });
  await expect.poll(stageText).toContain("Unsent");
  await expect.element(input).toHaveFocus();
  await userEvent.keyboard("script");
  await expect
    .poll(() => test.updateDraft.mock.calls.at(-1)?.[0])
    .toMatchObject({ draftId, unsentTopic: "i want to learn typescript" });
  expect(test.planDraftWizard).not.toHaveBeenCalled();
  await expect.element(button("Continue")).toBeDisabled();
  await expect.element(button("Send to your tutor")).toBeEnabled();
  expect(useTypedDraft.getState()).toEqual({ id: draftId, listedAs: null });
  await userEvent.click(screen.getByRole("heading", { level: 1 }));
  expect(useTypedDraft.getState()).toEqual({ id: draftId, listedAs: null });

  await userEvent.click(input);
  await userEvent.keyboard("{End} fast{Enter}");
  await expect.element(button("Your tutor is reading this")).toBeDisabled();
  const sent = "i want to learn typescript fast";
  expect(test.updateDraft.mock.calls.at(-1)![0]).toMatchObject({ topic: sent });
  await expect.poll(() => test.planDraftWizard.mock.calls).toEqual([[{ draftId, topic: sent }]]);
  expect(test.ensureDraft).toHaveBeenCalledOnce();
  expect(useTypedDraft.getState()).toBeNull();
  await act(() => test.planned({ title: "TypeScript basics" }));
  await expect.poll(stageText).toContain("TypeScript basics");
});

it("saves text typed just before leaving, and drops an unsent draft left empty", async () => {
  const early = setup();
  {
    await using screen = await render(<early.Planner />, { router: "/learn/new" });
    await userEvent.fill(screen.getByRole("textbox"), "Pottery");
  }
  await expect
    .poll(() => early.ensureDraft.mock.calls[0]?.[0])
    .toMatchObject({ unsentTopic: "Pottery" });

  const reopened = setup({ ...base, topic: undefined, brief: undefined, unsentTopic: "Pottery" });
  {
    await using screen = await render(<reopened.Planner />, { router: "/learn/new?draft=design" });
    const input = screen.getByRole("textbox");
    await expect.element(input).toHaveValue("Pottery");
    await expect.element(input).not.toHaveAttribute("readonly");
    await userEvent.fill(input, "");
    expect(reopened.deleteDraft).not.toHaveBeenCalled();
  }
  await expect.poll(() => reopened.deleteDraft.mock.calls).toEqual([[{ draftId: "design" }]]);
  expect(reopened.planDraftWizard).not.toHaveBeenCalled();
});

it("lists the typed text once the learner opens something else", async () => {
  const listed = { ...base, topic: undefined, brief: undefined, unsentTopic: "Pottery" };
  const test = setup(listed);
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await userEvent.fill(screen.getByRole("textbox"), "Pottery at home");
  await expect.poll(() => test.updateDraft.mock.calls.length).toBe(1);
  expect(useTypedDraft.getState()).toEqual({ id: "design", listedAs: listed });
  await act(() => screen.router!.navigate({ to: "/learn/new", search: { env } }));
  await expect.element(screen.getByRole("textbox")).toHaveValue("");
  expect(useTypedDraft.getState()).toBeNull();
  expect(test.ensureDraft).not.toHaveBeenCalled();
});

it("never locks a draft that has no topic", async () => {
  const test = setup({ ...base, topic: undefined, brief: undefined });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await expect.element(screen.getByRole("textbox")).not.toHaveAttribute("readonly");
  await expect.element(button("Send to your tutor")).toBeVisible();
  await expect.element(button("Edit your topic")).not.toBeInTheDocument();
});

it("locks a sent topic until the learner edits it, and asks the tutor again only when it changed", async () => {
  const test = setup({ ...base, title: "Design basics", wizard });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await click("Step 1");
  const input = screen.getByRole("textbox");
  await expect.element(input).toHaveAttribute("readonly");
  await expect.element(button("Continue")).toBeEnabled();
  await click("Edit your topic");
  await expect.element(input).toHaveFocus();
  await expect.element(button("Continue")).toBeDisabled();
  await click("Keep this topic");
  await expect.element(input).toHaveAttribute("readonly");
  expect(test.updateDraft).not.toHaveBeenCalled();

  await click("Edit your topic");
  await userEvent.fill(input, "Figma prototypes");
  await userEvent.keyboard("{Escape}");
  await expect.element(input).toHaveValue(topic);
  await click("Edit your topic");
  await userEvent.fill(input, "Figma prototypes");
  await click("Send to your tutor");
  expect(test.updateDraft.mock.calls[0]![0]).toMatchObject({
    topic: "Figma prototypes",
    brief: { goal: "Figma prototypes", ready: false },
  });
  await expect.element(button("Continue")).toBeDisabled();
  await expect.poll(stageText).not.toContain("Design basics");
  await act(() => test.planned({ title: "Prototypes that move", depth: "deep", weeklyHours: 7 }));
  await expect.poll(stageText).toContain("Prototypes that move");
  await click("Continue");
  await expect.element(button("Deep")).toHaveAttribute("aria-pressed", "true");
  await expect.element(button("7 hrs")).toHaveAttribute("aria-pressed", "true");
});

it("asks about an extracted tool without asking the learner to pick it again", async () => {
  const test = setup({
    ...base,
    wizard: { ...wizard, steps: [], tool: undefined },
    brief: { ...base.brief, tool: "Figma" },
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading("Have you ever used Figma before?");
  await click("Never");
  await click("Continue");
  await heading("Is Figma already installed?");
  await click("Not yet, include setup");
  await click("Continue");
  await heading("Ready to bind your course");
  await expect.element(screen.getByRole("button", { name: /Experience Figma/ })).toBeVisible();
});

it("clears previous setup answers when switching tools and when going back to skip", async () => {
  const test = setup({
    ...base,
    wizard: { ...wizard, steps: [] },
    brief: { ...base.brief, tool: "Figma", toolFamiliarity: "regular", toolInstalled: true },
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading("Ready to bind your course");
  await userEvent.click(screen.getByRole("button", { name: /Practice tool Figma/ }));
  const other = wizard.tool!.options[1]!.label;
  await click(other);
  await click("Continue");
  await heading(`Have you ever used ${other} before?`);
  await expect.element(button("Continue")).toBeDisabled();
  expect(test.updateDraft.mock.calls[0]![0].brief).toEqual({
    tool: other,
    toolFamiliarity: null,
    toolInstalled: null,
    ready: false,
  });
  await click("A little");
  await click("Continue");
  await expect.element(button("Continue")).toBeDisabled();
  await click("Back");
  await click("Back");
  await click("Skip");
  await heading("Ready to bind your course");
  expect(test.updateDraft.mock.calls.at(-1)![0].brief).toEqual({
    tool: null,
    toolFamiliarity: null,
    toolInstalled: null,
    ready: true,
  });
  await expect
    .element(screen.getByRole("button", { name: /Practice tool No preference/ }))
    .toBeVisible();
});

it("shows the review for a read-only draft without planned questions", async () => {
  const test = setup(base, true);
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading("Ready to bind your course");
  await expect.element(screen.getByRole("button", { name: /^Depth & pace/ })).toBeDisabled();
  expect(test.planDraftWizard).not.toHaveBeenCalled();
});

it("resumes the first unanswered step of a non-software course and goes directly to review", async () => {
  const subject = "Conversational Spanish";
  const plan = buildWizardFallback(subject, now);
  const test = setup({
    ...base,
    topic: subject,
    wizard: plan,
    brief: {
      ...base.brief,
      goal: subject,
      answers: [
        {
          answer: "Beginner",
          questionId: "background",
          question: plan.steps[0]!.question,
          field: "background",
          answeredAt: now,
        },
      ],
    },
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading(plan.steps[1]!.question);
  await click("Skip");
  await heading("Ready to bind your course");
  expect(test.planDraftWizard).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: /Beginner/ }));
  await expect
    .element(screen.getByRole("textbox", { name: "Custom answer" }))
    .toHaveValue("Beginner");
});

it("skips an optional workspace without prompting for familiarity or installation", async () => {
  const test = setup({ ...base, wizard: { ...wizard, steps: [] } });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading(wizard.tool!.question);
  await click("Skip");
  await heading("Ready to bind your course");
  await expect
    .element(screen.getByRole("button", { name: /Practice tool No preference/ }))
    .toBeVisible();
});

it("keeps a legacy proposal editable and blocks creation until the suggestion is resolved", async () => {
  const proposal = {
    title: "Design basics",
    topic,
    size: "quick",
    staged: false,
    includeExercises: true,
    proposal: {
      summary: "Design a screen",
      modules: ["Frames"],
      capstone: "Build an app",
      level: "Beginner",
      pace: "Weekly",
      approach: "Practice",
    },
  } as const;
  const test = setup({
    ...base,
    brief: undefined,
    proposal,
    pendingAssistantProposal: {
      messageId: MessageId.make("next"),
      proposal: { ...proposal, title: "Mobile design" },
    },
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await expect.element(button("Generate course")).toBeDisabled();
  await click("Use latest");
  await click("Edit plan");
  await expect
    .element(screen.getByRole("textbox", { name: "Course title" }))
    .toHaveValue("Mobile design");
  await click("Save plan");
  await click("Generate course");
  await heading("Creating your course");
  expect(test.planDraftWizard).not.toHaveBeenCalled();
});
