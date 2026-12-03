import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type RuntimeMode,
  type ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import type { LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { createModelCapabilities } from "@t3tools/shared/model";
import { type ComponentType, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { act, render } from "../../../../test/render";
import { type DraftId, useComposerDraftStore } from "../../../composerDraftStore";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "../../../lib/desktopLearnOverlay";
import { deriveProviderInstanceEntries } from "../../../providerInstances";
import { useProjects } from "../../../state/entities";
import type { Project } from "../../../types";
import { ComposerModelPickerSheetTrigger } from "../../chat/ComposerModelPickerSheet";
import { useComposerModelPickerPresentation } from "../../chat/composerModelPickerPresentation";
import { resolveRuntimeModeOptions } from "../../chat/runtimeModeConfig";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";

import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

const tutor = vi.hoisted(() => ({
  activeTutorThreadId: null as ThreadId | null,
  selectTutorThread: (_threadId: ThreadId | null): void => {},
  startNewTutorThread: async (): Promise<ThreadId | null> => null,
}));
// The tutor drives real threads; these tests cover the popup around it.
vi.mock(import("../useLearnTutor"), async () => {
  const { useReducer } = await import("react");
  return {
    useLearnTutor: () => {
      const [, rerender] = useReducer((count: number) => count + 1, 0);
      return {
        canUseTutor: true,
        activeTutorThreadId: tutor.activeTutorThreadId,
        recentProjectThreads: [],
        busy: false,
        error: null,
        clearError: () => {},
        isLiveThread: () => true,
        selectTutorThread: (threadId: ThreadId | null) => {
          tutor.selectTutorThread(threadId);
          tutor.activeTutorThreadId = threadId;
          rerender();
        },
        startNewTutorThread: () => tutor.startNewTutorThread(),
        sendToTutor: async () => true,
      };
    },
  };
});
const chatProbe = vi.hoisted(() => ({ Component: null as ComponentType | null }));
// The real chat loads the whole thread view; this room stands in with the composer's model picker.
vi.mock(import("../LearnTutorPane"), async () => {
  const { useState } = await import("react");
  let mounts = 0;
  return {
    LearnTutorThread: ({
      threadRef,
      draftId,
    }: {
      readonly threadRef: ScopedThreadRef;
      readonly draftId?: DraftId | null;
    }) => {
      const [mount] = useState(() => ++mounts);
      const Probe = chatProbe.Component;
      return (
        <div
          data-testid="learn-chat-room"
          data-route-kind={draftId ? "draft" : "server"}
          data-draft={draftId ?? ""}
          data-mount={mount}
        >
          <span data-testid="learn-chat-thread">{threadRef.threadId}</span>
          {Probe ? <Probe /> : null}
        </div>
      );
    },
    useLearnTutorTurnSettled: () => {},
  };
});
vi.mock("../../../state/entities", { spy: true });
vi.mock("../../sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => <div data-testid="app-sidebar-chrome" />,
  SidebarChromeFooter: () => <div data-testid="app-sidebar-chrome" />,
}));

import { LearnTutorOrbPopup } from "./LearnTutorOrbPopup";

const ENVIRONMENT = "learn-env";
const PROJECT = "learn-project";

const PROJECT_ROW: Project = {
  id: PROJECT as Project["id"],
  environmentId: ENVIRONMENT as Project["environmentId"],
  title: "Flags",
  workspaceRoot: "/workspace/flags",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};

const TREE: LearnTreeSnapshot = {
  courseId: "flags",
  title: "CLI Flags",
  workspaceRoot: "/workspace/flags",
  courseDir: "/workspace/flags/course",
  updatedAt: "2026-11-28T00:00:00.000Z",
  nodes: [],
};

function session(): LearnHandsOnSessionView {
  return {
    environmentId: null,
    tree: TREE,
    node: null,
    loading: false,
    error: null,
    checking: false,
    requestingHint: false,
    canRunCheck: true,
    canRequestHint: true,
    refresh: vi.fn(async () => {}),
    runCheck: vi.fn(async () => {}),
    requestHint: vi.fn(async () => {}),
  };
}

const ENTRIES = deriveProviderInstanceEntries(
  [
    {
      id: "devin",
      name: "Devin agent",
      models: [
        {
          slug: "fusion",
          name: "Fusion",
          isCustom: false,
          isDefault: true,
          capabilities: createModelCapabilities({
            optionDescriptors: [
              {
                id: "thought_level",
                label: "Thinking Level",
                type: "select",
                role: "reasoning",
                currentValue: "medium",
                options: [
                  { id: "low", label: "Low" },
                  { id: "medium", label: "Medium", isDefault: true },
                  { id: "high", label: "High" },
                ],
              },
              { id: "fastMode", label: "Fast mode", type: "boolean", currentValue: false },
            ],
          }),
        },
        { slug: "swe-1", name: "SWE-1", isCustom: false, isLegacy: true, capabilities: null },
      ],
    },
    {
      id: "second",
      name: "Second agent",
      models: [{ slug: "second", name: "Second model", isCustom: false, capabilities: null }],
    },
  ].map((provider) => ({
    instanceId: ProviderInstanceId.make(provider.id),
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: provider.name,
    enabled: true,
    installed: true,
    version: null,
    status: "ready" as const,
    auth: { status: "authenticated" as const },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: provider.models,
    slashCommands: [],
    skills: [],
  })),
);
const OPTIONS = new Map(ENTRIES.map((entry) => [entry.instanceId, entry.models]));
const RUNTIME_OPTIONS = resolveRuntimeModeOptions(["approval-required", "full-access"], undefined);

/** Stands in for the composer's model control, as ComposerControlsBar draws it for a sheet host. */
function ModelPickerProbe() {
  const presentation = useComposerModelPickerPresentation();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState({
    instanceId: ENTRIES[0]!.instanceId,
    model: "fusion",
  });
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("full-access");
  if (presentation.mode !== "sheet") return <span data-testid="model-picker-popover" />;
  const entry = ENTRIES.find((candidate) => candidate.instanceId === selection.instanceId)!;
  return (
    <>
      <output aria-label="Selected model">{`${selection.instanceId}/${selection.model}`}</output>
      <output aria-label="Runtime mode">{runtimeMode}</output>
      <ComposerModelPickerSheetTrigger
        environmentId={null}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        lockedContinuationGroupKey={null}
        instanceEntries={ENTRIES}
        modelOptionsByInstance={OPTIONS}
        onSelectModel={(instanceId, model) => setSelection({ instanceId, model })}
        traits={{
          provider: entry.driverKind,
          instanceId: entry.instanceId,
          models: entry.models,
          model: selection.model,
          modelOptions: options,
          onModelOptionsChange: (next) => setOptions(next ?? []),
        }}
        runtimeMode={runtimeMode}
        runtimeModeOptions={RUNTIME_OPTIONS}
        onRuntimeModeChange={setRuntimeMode}
        portalContainer={presentation.portalContainer}
        open={open}
        onOpenChange={setOpen}
        disabled={false}
        size="sm"
        triggerSuffix={null}
        triggerDetail={null}
      />
    </>
  );
}

function Harness() {
  const overlay = useDesktopLearnOverlayState();
  return (
    <SharedTooltipProvider>
      <output aria-label="Tutor mode">{overlay.tutorMode}</output>
      <LearnTutorOrbPopup overlay={overlay} session={session()} positionSpace="client" />
    </SharedTooltipProvider>
  );
}

async function reset() {
  tutor.activeTutorThreadId = null;
  tutor.selectTutorThread = () => {};
  tutor.startNewTutorThread = async () => null;
  chatProbe.Component = null;
  vi.mocked(useProjects).mockReturnValue([PROJECT_ROW]);
  await desktopLearnOverlay.startHandsOn({
    workspaceRoot: "/workspace/flags",
    environmentId: ENVIRONMENT,
    projectId: PROJECT,
  });
  await desktopLearnOverlay.setTutorMode("popup");
  const initialDrafts = useComposerDraftStore.getState();
  return {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initialDrafts, true),
  };
}

describe("LearnTutorOrbPopup", () => {
  it("keeps its own chrome and switches between the thread list and a chat in place", async () => {
    using _drafts = await reset();
    const remembered = ThreadId.make("remembered-thread");
    tutor.activeTutorThreadId = remembered;
    await using screen = await render(<Harness />, { router: "/learn-tutor-orb" });
    const navigate = vi.spyOn(screen.router!, "navigate");

    const popup = page.getByRole("region", { name: "Tutor" });
    const header = page.getByTestId("learn-tutor-popup-header");
    await expect.element(header.getByRole("button", { name: "Minimize to orb" })).toBeVisible();
    await expect.element(header.getByRole("button", { name: "Close tutor" })).toBeVisible();
    await expect.element(popup).not.toMatchTextContent(/On-demand/);

    // A remembered chat opens straight to it, with only a way back to the list.
    const room = page.getByTestId("learn-chat-room");
    await expect.element(room).toHaveAttribute("data-route-kind", "server");
    await expect.element(page.getByTestId("learn-chat-thread")).toHaveTextContent(remembered);
    const breadcrumb = page.getByRole("navigation", { name: "Thread breadcrumb" });
    await expect.element(breadcrumb).toHaveTextContent("ThreadsNew thread");
    expect(page.getByRole("button", { name: "Open in T3 Chat" }).elements()).toHaveLength(0);
    expect(page.getByTestId("app-sidebar-chrome").elements()).toHaveLength(0);

    await userEvent.click(popup.getByRole("button", { name: "Back" }));
    await expect.element(room).not.toBeInTheDocument();
    await expect.element(popup.getByRole("combobox", { name: "Search threads" })).toBeVisible();
    await expect
      .element(popup.getByRole("button", { name: "New thread", exact: true }))
      .toBeEnabled();
    expect(popup.getByRole("button", { name: /^Projects/ }).elements()).toHaveLength(0);
    expect(page.getByTestId("app-sidebar-chrome").elements()).toHaveLength(0);
    expect(breadcrumb.elements()).toHaveLength(0);

    await userEvent.click(header.getByRole("button", { name: "Minimize to orb" }));
    await expect.element(page.getByLabelText("Tutor mode")).toHaveTextContent("orb");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts New thread as a client draft that lists once typed and becomes its thread when sent", async () => {
    using _drafts = await reset();
    const startNewTutorThread = vi.fn(async () => null);
    tutor.startNewTutorThread = startNewTutorThread;
    const selectTutorThread = vi.fn();
    tutor.selectTutorThread = selectTutorThread;
    await using screen = await render(<Harness />, { router: "/learn-tutor-orb" });
    const navigate = vi.spyOn(screen.router!, "navigate");
    const popup = page.getByRole("region", { name: "Tutor" });
    const room = page.getByTestId("learn-chat-room");
    const shownDraft = () => room.query()?.getAttribute("data-draft") ?? "";

    await userEvent.click(popup.getByRole("button", { name: "New thread", exact: true }));
    await expect.element(room).toHaveAttribute("data-route-kind", "draft");
    const draftId = shownDraft() as DraftId;
    const draft = useComposerDraftStore.getState().getDraftSession(draftId);
    expect(draft).toMatchObject({ environmentId: ENVIRONMENT, projectId: PROJECT });
    expect(startNewTutorThread).not.toHaveBeenCalled();

    // An untouched draft leaves no row behind, and New thread opens it again.
    const draftRows = popup.getByTestId("sidebar-draft-row");
    await userEvent.click(popup.getByRole("button", { name: "Back" }));
    await expect.element(popup.getByRole("combobox", { name: "Search threads" })).toBeVisible();
    expect(draftRows.elements()).toHaveLength(0);
    await userEvent.click(popup.getByRole("button", { name: "New thread", exact: true }));
    await expect.poll(shownDraft).toBe(draftId);

    // A typed draft is listed at the top of the threads and opens again from there.
    await act(() => useComposerDraftStore.getState().setPrompt(draftId, "Explain parseFlag"));
    const breadcrumb = page.getByRole("navigation", { name: "Thread breadcrumb" });
    await expect.element(breadcrumb).toHaveTextContent("ThreadsExplain parseFlag");
    await userEvent.click(popup.getByRole("button", { name: "Back" }));
    const typedRow = draftRows.filter({ hasText: "Explain parseFlag" });
    await expect.element(typedRow).toBeVisible();
    await userEvent.click(typedRow);
    await expect.poll(shownDraft).toBe(draftId);

    // Sending promotes the draft in place: the same room now shows its thread.
    const mountBefore = room.element().getAttribute("data-mount");
    await act(() => {
      const store = useComposerDraftStore.getState();
      store.markDraftThreadPromoting(draftId);
      store.finalizePromotedDraftThread(draftId);
    });
    await expect.poll(shownDraft).toBe("");
    await expect.element(page.getByTestId("learn-chat-thread")).toHaveTextContent(draft!.threadId);
    expect(room.element().getAttribute("data-mount")).toBe(mountBefore);
    expect(selectTutorThread).toHaveBeenCalledWith(draft!.threadId);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("opens the composer's model picker as a sheet over the whole popup", async () => {
    using _drafts = await reset();
    tutor.activeTutorThreadId = ThreadId.make("remembered-thread");
    chatProbe.Component = ModelPickerProbe;
    await using _screen = await render(<Harness />, { router: "/learn-tutor-orb" });
    const popup = page.getByRole("region", { name: "Tutor" });

    await userEvent.click(popup.getByRole("button", { name: "Fusion" }));
    const sheet = page.getByRole("dialog", { name: "Choose model" });
    await expect.element(sheet).toBeVisible();
    // The sheet fills the popup it is portaled into rather than floating beside the trigger.
    expect(sheet.element().parentElement).toBe(popup.element());
    const popupBox = popup.element();
    const sheetRect = sheet.element().getBoundingClientRect();
    expect(Math.abs(sheetRect.width - popupBox.clientWidth)).toBeLessThan(1);
    expect(Math.abs(sheetRect.height - popupBox.clientHeight)).toBeLessThan(1);
    expect(page.getByTestId("model-picker-popover").elements()).toHaveLength(0);

    // Providers group their models; the selected provider opens and the others show a count.
    const devin = sheet.getByRole("radiogroup", { name: "Devin agent" });
    await expect.element(devin.getByRole("radio", { name: /Fusion/ })).toBeChecked();
    await expect.element(devin.getByText("Default")).toBeVisible();
    await expect
      .element(devin.getByRole("button", { name: "Add to favorites" }).first())
      .toBeVisible();
    expect(sheet.getByRole("radio", { name: "SWE-1" }).elements()).toHaveLength(0);
    const second = sheet.getByRole("button", { name: /Second agent/ });
    await expect.element(second).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(second);
    await userEvent.click(sheet.getByRole("radio", { name: "Second model" }));
    await expect.element(page.getByLabelText("Selected model")).toHaveTextContent("second/second");
    await expect.element(sheet).toBeVisible();

    // Search ranks across every provider; filters narrow to favorites or show legacy models.
    await userEvent.fill(sheet.getByRole("searchbox", { name: "Search models" }), "fusion");
    await expect.element(sheet.getByRole("radio", { name: /Fusion/ })).toBeVisible();
    expect(sheet.getByRole("radio", { name: "Second model" }).elements()).toHaveLength(0);
    await userEvent.click(sheet.getByRole("button", { name: "Clear search" }));
    await userEvent.click(sheet.getByRole("button", { name: "Filter models" }));
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Show legacy models" }));
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet.getByRole("radio", { name: "SWE-1" })).toBeVisible();
    await expect.element(sheet).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Filter models" }));
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Favorites only" }));
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet.getByText("No models found")).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Filter models" }));
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Favorites only" }));
    await userEvent.keyboard("{Escape}");

    // Options: the level opens its own screen, Fast mode flips in place, Runtime has a screen.
    await userEvent.click(sheet.getByRole("radio", { name: /Fusion/ }));
    await userEvent.click(sheet.getByRole("button", { name: /Thinking Level\s*Medium/ }));
    await expect.element(sheet.getByRole("heading", { name: "Thinking Level" })).toBeVisible();
    await userEvent.click(sheet.getByRole("radio", { name: "High" }));
    await expect
      .element(sheet.getByRole("button", { name: /Thinking Level\s*High/ }))
      .toBeVisible();
    const fast = sheet.getByRole("switch", { name: "Fast mode" });
    await userEvent.click(fast);
    await expect.element(fast).toHaveAttribute("aria-checked", "true");
    await userEvent.click(sheet.getByRole("button", { name: /Runtime\s*Full access/ }));
    await userEvent.click(sheet.getByRole("radio", { name: /Supervised/ }));
    await expect
      .element(page.getByLabelText("Runtime mode"))
      .toHaveTextContent("approval-required");

    // Escape steps back out of a screen first, then closes; Done closes from anywhere.
    await userEvent.click(sheet.getByRole("button", { name: /Runtime\s*Supervised/ }));
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet.getByRole("button", { name: /Runtime\s*Supervised/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(sheet).not.toBeInTheDocument();
    await userEvent.click(popup.getByRole("button", { name: "Fusion" }));
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Done" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});
