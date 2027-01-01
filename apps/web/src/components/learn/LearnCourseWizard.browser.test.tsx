import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, MessageId } from "@heurel/contracts/baseSchemas";
import type {
  LearnDraft,
  LearnDraftWizard,
  LearnUpdateDraftInput,
  LearnEnsureDraftInput,
  LearnAddMaterialInput,
  LearnTreeSnapshot,
  LearnLibraryCourse,
  LearnMaterial,
  LearnMaterialProblem,
  LearnRemoveMaterialInput,
} from "@heurel/contracts/learn";
import { ProviderDriverKind, ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ServerProvider } from "@heurel/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import { createModelCapabilities } from "@heurel/shared/model";
import {
  applyLearnWizardAnswers,
  buildWizardFallback,
  mergeLearnDraftBrief,
} from "@heurel/shared/learnPlanning";
import { useRouterState } from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { learnTreeQuery, type LearnLibraryRpcClient } from "~/rpc/learn";
import { learnDraftMaterials, learnMaterialKey } from "@heurel/shared/learnMaterials";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
const course: LearnLibraryCourse = {
  courseUid: "camera",
  courseId: "camera",
  courseIdSource: "authored",
  workspaceRoot: "/camera",
  title: "Camera basics",
  edition: 1,
  status: "archived",
  authoringThreadIds: [],
  progress: { mastered: 12, total: 20 },
};
function materialRegistry() {
  const registry = AtomRegistry.make();
  const query = learnTreeQuery({
    environmentId: env,
    input: {
      workspaceRoot: course.workspaceRoot,
      courseId: course.courseId,
      showsResultsIssue: true,
    },
  });
  registry.mount(query);
  registry.ensureNode(query).setInitialValue(
    AsyncResult.success({
      nodes: [
        { slug: "exposure", title: "Exposure triangle" },
        { slug: "light", title: "Natural light" },
      ],
    } as unknown as LearnTreeSnapshot),
  );
  return registry;
}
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

function setup(initial = base, readOnly = false, supportsMaterial = false) {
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
  const addMaterial = vi.fn<LearnLibraryRpcClient["addMaterial"]>(
    async ({ item }: LearnAddMaterialInput) => {
      const material: LearnMaterial =
        item._tag === "Page"
          ? {
              sourceId: item.sourceId,
              kind: "file",
              name: "دليل التصوير",
              page: { site: new URL(item.url).hostname, readAt: now, type: "html" },
              number: 1,
            }
          : item._tag === "File"
            ? {
                sourceId: "file",
                kind: "file",
                name: item.name,
                number: 1,
                pages: 34,
                textPages: 28,
                needsConsent: item.name === "secret.pdf",
              }
            : {
                sourceId: "course",
                kind: "course",
                name: course.title,
                courseUid: course.courseUid,
                number: 2,
              };
      draft = {
        ...draft,
        revision: draft.revision + 1,
        ...(item._tag !== "Course"
          ? {
              sources: [
                {
                  ...material,
                  kind: "file" as const,
                  uri: "file",
                  label: material.name,
                  privacy: "private" as const,
                },
              ],
            }
          : {
              linkedCourses: [
                { ...material, role: "context" as const, course, title: course.title },
              ],
            }),
      };
      return { ok: true, data: material } as const;
    },
  );
  const listMaterials = async () => {
    const added = addMaterial.mock.calls.flatMap(([{ item }]) =>
      item._tag === "Page" ? [item] : [],
    );
    const materials = learnDraftMaterials(draft).map((material) => {
      const url = added.find((item) => item.sourceId === material.sourceId)?.url;
      return material.page && url ? { ...material, page: { ...material.page, url } } : material;
    });
    return { ok: true, data: { materials, removed: [] } } as const;
  };
  const removeMaterial = vi.fn(async ({ sourceId }: LearnRemoveMaterialInput) => {
    draft = {
      ...draft,
      revision: draft.revision + 1,
      sources: draft.sources.filter((item) => item.sourceId !== sourceId),
      linkedCourses: draft.linkedCourses.filter((item) => item.sourceId !== sourceId),
    };
    return { ok: true, data: undefined } as const;
  });
  const allowMaterial = vi.fn(async () => {
    draft = {
      ...draft,
      revision: draft.revision + 1,
      sources: draft.sources.map((item) => ({ ...item, needsConsent: false })),
    };
    return { ok: true, data: undefined } as const;
  });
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
      ...(input.topic || input.unsentTopic ? { topicText: input.topicText } : {}),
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
          pageReader: supportsMaterial ? { computer: "Study-PC" } : null,
          materialUpload: supportsMaterial
            ? async () => ({ ok: true, attachmentId: "upload" })
            : null,
          library: { courses: [course], drafts: [] },
          actions: {
            ...studio.actions,
            addMaterial,
            removeMaterial,
            allowMaterial,
            listMaterials,
            ensureDraft,
            deleteDraft,
            getDraft,
            updateDraft,
            generateDraft,
            planDraftWizard,
          },
          permissions: {
            ...studio.permissions,
            canChangeMaterial: !readOnly,
            canEnsureDraft: true,
            canUpdateDraft: !readOnly,
            canGenerateDraft: !readOnly,
            canPlanDraftWizard: !readOnly,
          },
        }}
      >
        <div className="flex h-dvh flex-col">
          <LearnPlanningView environmentId={env} search={search} />
        </div>
      </LearnLibraryContext>
    );
  }
  return {
    Planner,
    addMaterial,
    removeMaterial,
    allowMaterial,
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
        wizard: { ...wizard, topic: draft.topic!, materialKey: learnMaterialKey(draft) },
        brief: { ...draft.brief, ...extracted },
      };
      pending.resolve({ ok: true, data: draft });
    },
  };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });

async function pasteFile(name: string, size = 1) {
  const data = new DataTransfer();
  data.items.add(new File([new Uint8Array(size)], name, { type: "application/pdf" }));
  await act(() => {
    page
      .getByRole("textbox")
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
  });
}

async function openPageAddress() {
  await click("Add material");
  await userEvent.click(page.getByRole("menuitem", { name: "Web page..." }));
  const address = page.getByRole("textbox", { name: "Page address" });
  await expect.element(address).toHaveFocus();
  return address;
}

it("validates a web page in place, cancels on Escape and saves only the site in the topic", async () => {
  const test = setup(base, false, true);
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const topic = screen.getByRole("textbox");
  await userEvent.click(topic);
  await userEvent.keyboard("Teach me ");
  const address = await openPageAddress();
  await userEvent.fill(address, "not an address");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Enter a valid web address.")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(topic).toHaveFocus();
  expect(test.addMaterial).not.toHaveBeenCalled();
  await userEvent.fill(await openPageAddress(), "  photos.test/wiki/Light_(art)?key=private  ");
  await userEvent.keyboard("{Enter}");
  const chip = button("Open saved text from photos.test");
  await expect.element(chip).toBeVisible();
  expect(Array.from(chip.element().querySelectorAll("bdi"), (part) => part.textContent)).toEqual([
    "دليل التصوير",
    "photos.test",
  ]);
  await expect.element(topic).toHaveFocus();
  expect(test.addMaterial.mock.calls[0]?.[0].item).toMatchObject({
    _tag: "Page",
    url: "https://photos.test/wiki/Light_(art)?key=private",
  });
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(chip).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("dialog", { name: "دليل التصوير" })).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open website" }))
    .toHaveAttribute("href", "https://photos.test/wiki/Light_(art)?key=private");
  expect(test.planDraftWizard).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(button("Send to your tutor")).toBeEnabled();
  await click("Send to your tutor");
  await vi.waitFor(() => expect(test.planDraftWizard).toHaveBeenCalledOnce());
  const saved = test.updateDraft.mock.calls.at(-1)?.[0];
  expect(saved?.topicText).toContain("photos.test");
  expect(saved?.topicText).not.toMatch(/private|دليل/);
  expect(saved?.topic).toBe("Teach me File 1");
});

it("offers one web page at a time and undoes an accepted offer without restoring the saved page", async () => {
  const test = setup(base, false, true);
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const input = screen.getByRole("textbox");
  const words = "Study https://first.test/x and https://photos.test/light";
  await userEvent.click(input);
  await userEvent.keyboard(words);
  await click("Dismiss suggestion for first.test");
  await expect.element(button("Dismiss suggestion for photos.test")).toBeVisible();
  expect(test.addMaterial).not.toHaveBeenCalled();
  await click("Add web page");
  await expect.element(button("Open saved text from photos.test")).toBeVisible();
  await expect.poll(() => input.element().textContent).not.toMatch(/photos\.test\/light/);
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.element(input).toHaveTextContent(words);
  await expect.element(button("Add web page")).not.toBeInTheDocument();
  expect(test.removeMaterial).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Control>}y{/Control}");
  await expect.element(button("Send to your tutor")).toBeDisabled();
  await click("Try again");
  await expect.element(button("Send to your tutor")).toBeEnabled();
  expect(test.addMaterial).toHaveBeenCalledTimes(2);
});

it("keeps each web page problem with its own chip", async () => {
  const test = setup(base, false, true);
  for (const materialProblem of ["video", "site-down", "page-not-found"] as const) {
    test.addMaterial.mockResolvedValueOnce({
      ok: false,
      code: "unknown",
      message: "",
      materialProblem,
    });
  }
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  await userEvent.click(screen.getByRole("textbox"));
  await userEvent.keyboard("Study https://a.test/x https://b.test/y https://c.test/z");
  await click("Add web page");
  await click("Add web page");
  await click("Add web page");
  await expect.element(screen.getByText("3 pages couldn't be read.")).toBeInTheDocument();
  await expect.element(button("Paste the text")).toBeVisible();
  await expect.element(button("Try again")).not.toBeInTheDocument();
  await userEvent.click(screen.getByText("This website is unavailable right now."));
  await click("Try again");
  await expect.element(button("Open saved text from b.test")).toBeVisible();
  await expect
    .element(screen.getByText("1 page added. 2 pages couldn't be read."))
    .toBeInTheDocument();
  await click("Remove a.test");
  await expect.element(button("Edit address")).toBeVisible();
  await click("Remove c.test");
  await expect.element(button("Send to your tutor")).toBeEnabled();
});

it("stops a web page while reading and ignores a success that crossed the cancellation", async () => {
  const test = setup(base, false, true);
  const pending =
    Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["addMaterial"]>>>();
  test.addMaterial.mockReturnValueOnce(pending.promise);
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const input = screen.getByRole("textbox");
  await userEvent.click(input);
  await userEvent.keyboard("Study https://photos.test/light");
  await click("Add web page");
  await expect.element(screen.getByText("Reading 1 page…")).toBeVisible();
  await expect.element(button("Send to your tutor")).toBeDisabled();
  await vi.waitFor(() => expect(test.addMaterial).toHaveBeenCalledOnce());
  const [{ item, owner }, signal] = test.addMaterial.mock.calls[0]!;
  if (item._tag !== "Page") throw new Error("Expected a page");
  // The cancelled request can reach the server first, which then no longer knows the page.
  test.removeMaterial.mockResolvedValueOnce({ ok: false, code: "not_found", message: "" } as never);
  await click("Stop reading photos.test");
  expect(signal?.aborted).toBe(true);
  expect(test.removeMaterial).toHaveBeenCalledExactlyOnceWith({ owner, sourceId: item.sourceId });
  await act(() =>
    pending.resolve({
      ok: true,
      data: { sourceId: item.sourceId, kind: "file", number: 1, name: "Too late" },
    }),
  );
  await expect.poll(() => input.element().textContent).not.toMatch(/photos\.test/);
  await expect.poll(() => input.element().textContent).not.toMatch(/Too late/);
  await click("Send to your tutor");
  await vi.waitFor(() => expect(test.planDraftWizard).toHaveBeenCalledOnce());
  expect(test.removeMaterial).toHaveBeenCalledOnce();
});

it.each([
  ["page-not-found", ["Edit address"]],
  ["no-connection", ["Try again"]],
  ["timeout", ["Try again", "Paste the text"]],
  ["video", ["Paste the text"]],
  ["needs-browser", ["Paste the text", "Add a file"]],
  ["encrypted", ["Add a file"]],
  ["already-added", ["Remove"]],
] satisfies [LearnMaterialProblem, string[]][])(
  "recovers from a web page problem (%s) before sending",
  async (problem, choices) => {
    const test = setup(base, false, true);
    test.addMaterial.mockResolvedValueOnce({
      ok: false,
      code: "unknown",
      message: "",
      materialProblem: problem,
    });
    await using screen = await render(<test.Planner />, { router: "/learn/new" });
    const input = screen.getByRole("textbox");
    await userEvent.click(input);
    await userEvent.keyboard("Study https://photos.test/light");
    await click("Add web page");
    const send = button("Send to your tutor");
    await expect.element(button("Remove")).toBeVisible();
    await expect.element(send).toBeDisabled();
    for (const choice of choices) await expect.element(button(choice)).toBeVisible();
    if (problem === "needs-browser")
      await expect.element(page.getByRole("link", { name: "Learn more" })).toBeVisible();
    const choice = choices.at(-1)!;
    await click(choice);
    if (choice === "Edit address") {
      const field = page.getByRole("textbox", { name: "Page address" });
      await expect.element(field).toHaveValue("https://photos.test/light");
      await userEvent.fill(field, "fixed.test/light");
      await click("Add page");
      await expect.element(button("Open saved text from fixed.test")).toBeVisible();
    } else if (choice === "Paste the text") {
      await userEvent.fill(
        page.getByRole("textbox", { name: "Text from photos.test" }),
        "Exposure and light",
      );
      await click("Add text");
      await expect.element(button("Open photos.test (pasted).txt")).toBeVisible();
    } else if (choice === "Add a file") {
      await userEvent.upload(page.getByLabelText("Add a file"), new File(["Light"], "light.txt"));
      await expect.element(button("Open light.txt")).toBeVisible();
    }
    await expect.element(button("Remove")).not.toBeInTheDocument();
    await expect.element(send).toBeEnabled();
    if (choice !== "Remove") {
      await expect.element(input).toHaveFocus();
      await userEvent.keyboard("{Control>}z{/Control}");
      await expect.element(button("Remove")).toBeVisible();
      await expect.element(send).toBeDisabled();
    }
  },
);

it("keeps an inline file across a return, hides its name from the tutor and removes it only on send", async () => {
  const test = setup(base, false, true);
  const registry = materialRegistry();
  using _cleanup = { [Symbol.dispose]: () => registry.dispose() };
  let draftId: string;
  {
    await using screen = await render(
      <RegistryContext value={registry}>
        <test.Planner />
      </RegistryContext>,
      { router: "/learn/new" },
    );
    await expect.element(button("Add material")).toBeVisible();
    await pasteFile("Portrait lighting.pdf");
    await expect.element(screen.getByText("Write what you want to learn from this")).toBeVisible();
    await expect.element(button("Send to your tutor")).toBeDisabled();
    draftId = test.ensureDraft.mock.calls[0]![0].draftId!;
    await userEvent.keyboard("Teach me portraits");
    await expect.element(button("Send to your tutor")).toBeEnabled();
  }
  await expect
    .poll(() => test.updateDraft.mock.calls.at(-1)?.[0])
    .toMatchObject({
      unsentTopic: "File 1 Teach me portraits",
      topicText: expect.stringContaining("Portrait lighting.pdf"),
    });
  await using screen = await render(
    <RegistryContext value={registry}>
      <test.Planner />
    </RegistryContext>,
    { router: "/learn/new?draft=" + draftId },
  );
  const input = screen.getByRole("textbox");
  await expect.element(button("Open Portrait lighting.pdf")).toBeVisible();
  await userEvent.click(input);
  await userEvent.keyboard("{Control>}a{/Control}Teach me portraits");
  expect(test.removeMaterial).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => test.planDraftWizard.mock.calls)
    .toEqual([[{ draftId, topic: "Teach me portraits" }]]);
  expect(test.removeMaterial).toHaveBeenCalledExactlyOnceWith({
    owner: { _tag: "Draft", draftId },
    sourceId: "file",
  });
});

it("names a past course and a lesson inline and links their course only once", async () => {
  const test = setup(base, false, true);
  const registry = materialRegistry();
  using _cleanup = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext value={registry}>
      <test.Planner />
    </RegistryContext>,
    { router: "/learn/new" },
  );
  const input = screen.getByRole("textbox");
  await userEvent.click(input);
  await act(() => {
    const model = {
      slug: "course-tutor",
      name: "GPT 6.3 Astra",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            type: "select",
            id: "reasoningEffort",
            role: "reasoning",
            label: "Reasoning",
            currentValue: "medium",
            options: ["Low", "Medium", "High", "Extra High", "Max", "Ultra"].map((label) => ({
              label,
              id: label.toLowerCase(),
            })),
          },
        ],
      }),
    };
    registry
      .ensureNode(providersByEnvironmentIgnoringCheckedAtAtom)
      .setInitialValue(new Map([[env, [{ ...tutor, models: [model] }]]]));
    registry.ensureNode(serverEnvironment.settingsValueAtom(env)).setInitialValue({
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: { instanceId: tutor.instanceId, model: "course-tutor" },
    });
  });
  await userEvent.keyboard("Teach me to shoot portraits in natural light using ");
  await pasteFile("Portrait lighting.pdf");
  await expect.element(button("Send to your tutor")).toBeEnabled();
  await userEvent.keyboard("and build on @");
  await expect.element(page.getByRole("option", { name: /Exposure triangle/ })).toBeVisible();
  await userEvent.keyboard("{Enter}with @exposure");
  await expect.element(page.getByRole("option", { name: /Exposure triangle/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("img", { name: /Exposure triangle/ })).toBeVisible();
  await expect.element(button("Send to your tutor")).toBeEnabled();
  await userEvent.click(page.getByText(/6.3 Astra/).first());
  await expect.element(page.getByText("High", { exact: true })).toBeVisible();
  await userEvent.click(page.getByText("High", { exact: true }));
  await userEvent.keyboard("{Escape}");
  // The first words. A click further on can hit a chip, which opens its file.
  await userEvent.click(input, { position: { x: 8, y: 14 } });
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => test.planDraftWizard.mock.calls.length).toBe(1);
  expect(test.addMaterial).toHaveBeenCalledTimes(2);
  const save = test.updateDraft.mock.calls.at(-1)![0];
  expect(save.topicText).toContain("course_exposure");
  expect(save.topic).toContain('File 1 and build on "Camera basics" with "Exposure triangle"');
  expect(save.brief?.goal).toBe(save.topic);
  expect(JSON.stringify(save.modelSelection?.options)).toContain("high");
});

it("blocks rejected material and waits for explicit consent before sharing", async () => {
  const test = setup(base, false, true);
  const registry = materialRegistry();
  using _cleanup = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext value={registry}>
      <test.Planner />
    </RegistryContext>,
    { router: "/learn/new" },
  );
  await userEvent.click(screen.getByRole("textbox"));
  await userEvent.keyboard("Explain ");
  await pasteFile("large.pdf", 16 * 1024 * 1024 + 1);
  await expect.element(screen.getByText(/Choose a file up to 16 MB/)).toBeVisible();
  await expect.element(button("Send to your tutor")).toBeDisabled();
  expect(test.addMaterial).not.toHaveBeenCalled();
  await click("Remove");
  await pasteFile("secret.pdf");
  await expect.element(button("Use it anyway")).toBeVisible();
  // A refused file leaves the computer at once, not only when the topic is sent.
  await click("Remove");
  await expect.poll(() => test.removeMaterial.mock.calls.length).toBe(1);
  await pasteFile("secret.pdf");
  await expect.element(button("Use it anyway")).toBeVisible();
  await expect.element(button("Send to your tutor")).toBeDisabled();
  await click("Use it anyway");
  await expect.element(button("Send to your tutor")).toBeEnabled();
  expect(test.allowMaterial).toHaveBeenCalledOnce();
});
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
  await heading("Ready to create your course");
  await click("Preview course");
  await expect.element(button("Graph")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Experience Never/ }));
  await click("A little");
  await click("Continue");
  await click("Continue");
  await heading("Ready to create your course");
  await click("Create course");
  expect(test.generateDraft).toHaveBeenCalledWith({
    draftId,
    expectedRevision: 10,
    modelSelection,
  });
  await heading("Creating your course");
  await click("View course plan");
  await heading("Ready to create your course");
  await click("Course status");
  await heading("Creating your course");
  expect(test.generateDraft).toHaveBeenCalledOnce();
});

it("saves typed text as an unsent draft without asking the tutor until it is sent", async () => {
  const test = setup();
  const save = Promise.withResolvers<void>();
  const ensure = test.ensureDraft.getMockImplementation()!;
  test.ensureDraft.mockImplementationOnce(async (input) => {
    await save.promise;
    return ensure(input);
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const input = screen.getByRole("textbox");
  await userEvent.fill(input, "i want to learn type");
  await expect.poll(() => test.ensureDraft.mock.calls.length).toBe(1);
  expect(stageText()).not.toContain("Unsent");
  save.resolve();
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
  await expect.element(button("Continue")).not.toBeInTheDocument();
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
  await expect
    .poll(() => reopened.deleteDraft.mock.calls)
    .toEqual([[{ draftId: "design", onlyIfEmpty: true }]]);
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

it("takes back a file added while editing a sent topic when the learner keeps the old one", async () => {
  const test = setup({ ...base, title: "Design basics", wizard }, false, true);
  await using _screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await click("Step 1");
  await click("Edit your topic");
  await pasteFile("Portrait lighting.pdf");
  await expect.element(button("Open Portrait lighting.pdf")).toBeVisible();
  await expect.element(button("Send to your tutor")).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("Edit your topic")).toBeVisible();
  expect(test.removeMaterial).toHaveBeenCalledExactlyOnceWith({
    owner: { _tag: "Draft", draftId: "design" },
    sourceId: "file",
  });
});

it("keeps a sent topic's web page until a new topic is sent, and never sends one that is still leaving", async () => {
  const test = setup(base, false, true);
  await using screen = await render(<test.Planner />, { router: "/learn/new" });
  const input = screen.getByRole("textbox");
  await userEvent.click(input);
  await userEvent.keyboard("Study https://photos.test/light");
  await click("Add web page");
  await expect.element(button("Open saved text from photos.test")).toBeVisible();
  await click("Send to your tutor");
  await vi.waitFor(() => expect(test.planDraftWizard).toHaveBeenCalledOnce());
  await act(() => test.planned());
  await click("Step 1");
  await click("Edit your topic");
  await userEvent.keyboard("{Control>}a{/Control}Light");
  await expect.element(button("Send to your tutor")).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(button("Edit your topic")).toBeVisible();
  expect(test.removeMaterial).not.toHaveBeenCalled();
  await expect.element(button("Open saved text from photos.test")).toBeVisible();

  await click("Edit your topic");
  await userEvent.keyboard(" and https://second.test/x");
  await click("Add web page");
  await expect.element(button("Open saved text from second.test")).toBeVisible();
  const leaving = Promise.withResolvers<void>();
  const remove = test.removeMaterial.getMockImplementation()!;
  const failure = { ok: false, code: "unavailable", message: "" } as never;
  test.removeMaterial.mockImplementationOnce(async (input) => {
    await leaving.promise;
    await remove(input);
    return failure;
  });
  // The first answer got lost, so the second request finds nothing to remove.
  test.removeMaterial.mockResolvedValueOnce({ ok: false, code: "not_found", message: "" } as never);
  await userEvent.keyboard("{Backspace}{Backspace}x");
  await vi.waitFor(() => expect(test.removeMaterial).toHaveBeenCalledOnce());
  await expect.element(button("Send to your tutor")).toBeEnabled();
  test.updateDraft.mockClear();
  await click("Send to your tutor");
  await expect.element(button("Your tutor is reading this")).toBeVisible();
  expect(test.updateDraft).not.toHaveBeenCalled();
  await act(() => leaving.resolve());
  await vi.waitFor(() => expect(test.updateDraft).toHaveBeenCalledOnce());
  expect(test.removeMaterial).toHaveBeenCalledTimes(2);
  await act(() => test.planned());

  await click("Step 1");
  await click("Edit your topic");
  await userEvent.keyboard(" https://third.test/x");
  await click("Add web page");
  await expect.element(button("Open saved text from third.test")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await click("Edit your topic");
  test.removeMaterial.mockClear();
  await userEvent.keyboard("{Control>}z{/Control}");
  await expect.element(button("Try again")).toBeVisible();
  expect(test.removeMaterial).not.toHaveBeenCalled();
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
  await heading("Ready to create your course");
  await expect.element(screen.getByRole("button", { name: /Experience Figma/ })).toBeVisible();
});

it("clears previous setup answers when switching tools and when going back to skip", async () => {
  const test = setup({
    ...base,
    wizard: { ...wizard, steps: [] },
    brief: { ...base.brief, tool: "Figma", toolFamiliarity: "regular", toolInstalled: true },
  });
  await using screen = await render(<test.Planner />, { router: "/learn/new?draft=design" });
  await heading("Ready to create your course");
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
  await heading("Ready to create your course");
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
  await heading("Ready to create your course");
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
  await heading("Ready to create your course");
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
  await heading("Ready to create your course");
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
