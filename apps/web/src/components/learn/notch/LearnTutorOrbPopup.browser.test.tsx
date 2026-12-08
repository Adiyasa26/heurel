import {
  type DesktopLearnObservationGrantSummary,
  type DesktopLearnPendingObservationRequest,
  EnvironmentId,
  type LearnContextRecord,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type RuntimeMode,
  type ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { createModelCapabilities } from "@t3tools/shared/model";
import { type ComponentType, use, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../index.css";
import { installLearnOverlayBridge } from "../../../../test/learnOverlayBridge";
import { act, render } from "../../../../test/render";
import { DraftId, useComposerDraftStore } from "../../../composerDraftStore";
import {
  desktopLearnOverlay,
  readDesktopLearnOverlayState,
  useDesktopLearnOverlayState,
} from "../../../lib/desktopLearnOverlay";
import { deriveProviderInstanceEntries } from "../../../providerInstances";
import { useProjects } from "../../../state/entities";
import type { Project } from "../../../types";
import { ComposerAmbientContext } from "../../chat/composerAmbientContext";
import { ComposerControlsBar } from "../../chat/ComposerControlsBar";
import { ComposerModelPickerSheetTrigger } from "../../chat/ComposerModelPickerSheet";
import { useComposerModelPickerPresentation } from "../../chat/composerModelPickerPresentation";
import { resolveRuntimeModeOptions } from "../../chat/runtimeModeConfig";
import { SharedTooltipProvider } from "../../ui/shared-tooltip";

import { LearnQuickHelpContext, type LearnQuickHelpControl } from "../learnQuickHelpStore";
import { LEARN_SNAP_PROMPTS } from "../learnTutor.logic";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

const tutor = vi.hoisted(() => ({
  activeTutorThreadId: null as ThreadId | null,
  selectTutorThread: (_threadId: ThreadId | null): void => {},
  startNewTutorThread: async (): Promise<ThreadId | null> => null,
  sendToTutor: async (): Promise<boolean> => true,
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
        startFreshTutorThread: async () => null,
        sendToTutor: () => tutor.sendToTutor(),
        canStartTutorElsewhere: true,
        startTutorThreadIn: async () => null,
      };
    },
    useLearnTutorRotationReason: () => null,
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
      readLearnContext,
    }: {
      readonly threadRef: ScopedThreadRef;
      readonly draftId?: DraftId | null;
      readonly readLearnContext?: (() => LearnContextRecord | null) | undefined;
    }) => {
      const [mount] = useState(() => ++mounts);
      const Probe = chatProbe.Component;
      return (
        <div
          data-testid="learn-chat-room"
          data-route-kind={draftId ? "draft" : "server"}
          data-draft={draftId ?? ""}
          data-mount={mount}
          data-learn={readLearnContext?.()?.label ?? ""}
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

const NODE: LearnNodeDocument = {
  courseId: "flags",
  slug: "bevel",
  title: "Bevel",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "# Bevel", sheet: "- Bevel", cue: "Even chamfers." },
  baseMaterial: "# Bevel",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 2,
  hints: [],
};

function session(
  node: LearnNodeDocument | null = null,
  quickHelp?: LearnQuickHelpControl,
): LearnHandsOnSessionView {
  return {
    quickHelp,
    environmentId: null,
    tree: TREE,
    node,
    loading: false,
    error: null,
    checking: false,
    requestingHint: false,
    startingTwinRep: false,
    canStartTwinRep: false,
    startTwinRep: vi.fn(async () => {}),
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

/** The composer's real control row, with the ⋯ action the tutor chat adds from Quick Help. */
function ControlsBarProbe() {
  const quickHelp = use(LearnQuickHelpContext);
  const [open, setOpen] = useState(false);
  const entry = ENTRIES[0]!;
  const selection = { instanceId: entry.instanceId, model: "fusion" };
  const ambient = {
    readRecord: () => null,
    menuItems:
      quickHelp === null
        ? []
        : [
            {
              id: "learn-quick-help",
              label: "Direct help · marks this step Assisted",
              onSelect: () => void quickHelp.start(),
            },
          ],
  };
  return (
    <ComposerAmbientContext value={ambient}>
      <div className="flex items-center gap-1">
        <ComposerControlsBar
          environmentId={EnvironmentId.make(ENVIRONMENT)}
          workspaceCwd={null}
          routeKind="draft"
          routeThreadRef={scopeThreadRef(EnvironmentId.make(ENVIRONMENT), ThreadId.make("t"))}
          draftId={DraftId.make("orb-draft")}
          selectedProvider={entry.driverKind}
          selectedInstanceId={entry.instanceId}
          selectedModel="fusion"
          selectedProviderModels={entry.models}
          composerModelOptions={null}
          reportedModelSelection={null}
          promptUltrathink="none"
          onPromptEdit={() => {}}
          effortDisplay="label"
          permissionsShownInStrip={false}
          compatibleRuntimeMode="full-access"
          defaultRuntimeMode="full-access"
          compatibleRuntimeModeOptions={RUNTIME_OPTIONS}
          handleRuntimeModeChange={() => {}}
          composerControlsCollapsed={false}
          composerControlsHidden={false}
          restingHiddenBlockCount={0}
          iconOnlyBlockCount={0}
          showProviderUnavailable={false}
          providerSetupInstanceId={undefined}
          onOpenProviderSetup={() => {}}
          providerCatalogPending={false}
          isSendBusy={false}
          multipleModelsEnabled={false}
          multipleModelSelections={null}
          onMultipleModelSelectionsChange={() => {}}
          selectedModelSelection={selection}
          onProviderModelSelect={() => {}}
          activeThreadModelSelection={selection}
          selectedModelForPickerWithCustomFallback="fusion"
          lockedProvider={null}
          lockedContinuationGroupKey={null}
          providerInstanceEntries={ENTRIES}
          keybindings={compileResolvedKeybindingsConfig([])}
          modelOptionsByInstance={
            new Map([[entry.instanceId, [{ slug: "fusion", name: "Fusion", isCustom: false }]]])
          }
          terminalOpen={false}
          modelPickerOpen={open}
          onModelPickerOpenChange={setOpen}
          modelPickerIconClassName={undefined}
          getModelDisabledReason={() => null}
        />
      </div>
    </ComposerAmbientContext>
  );
}

function Harness({
  node = null,
  quickHelp,
  pendingObservationRequest,
  observationGrant,
}: {
  readonly node?: LearnNodeDocument | null;
  readonly quickHelp?: LearnQuickHelpControl;
  readonly pendingObservationRequest?: DesktopLearnPendingObservationRequest;
  readonly observationGrant?: DesktopLearnObservationGrantSummary;
}) {
  const hostOverlay = useDesktopLearnOverlayState();
  const overlay = {
    ...hostOverlay,
    ...(pendingObservationRequest === undefined ? {} : { pendingObservationRequest }),
    ...(observationGrant === undefined ? {} : { observationGrant }),
  };
  return (
    <SharedTooltipProvider>
      <output aria-label="Tutor mode">{overlay.tutorMode}</output>
      <LearnTutorOrbPopup
        overlay={overlay}
        session={session(node, quickHelp)}
        positionSpace="client"
      />
    </SharedTooltipProvider>
  );
}

async function reset() {
  tutor.activeTutorThreadId = null;
  tutor.selectTutorThread = () => {};
  tutor.startNewTutorThread = async () => null;
  tutor.sendToTutor = async () => true;
  chatProbe.Component = null;
  vi.mocked(useProjects).mockReturnValue([PROJECT_ROW]);
  await desktopLearnOverlay.startHandsOn({
    workspaceRoot: "/workspace/flags",
    environmentId: ENVIRONMENT,
    projectId: PROJECT,
    targetLock: { appName: "Blender" },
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
    await expect.poll(() => readDesktopLearnOverlayState().tutorThreadId).toBe(draft!.threadId);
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

  it("keeps the composer's ⋯ menu beside the sheet picker, so Quick Help stays reachable", async () => {
    using _drafts = await reset();
    tutor.activeTutorThreadId = ThreadId.make("remembered-thread");
    chatProbe.Component = ControlsBarProbe;
    const start = vi.fn(async () => {});
    const quickHelp = { active: false, blocked: null, pending: false, start, stop: vi.fn() };
    await using _screen = await render(<Harness node={NODE} quickHelp={quickHelp} />, {
      router: "/learn-tutor-orb",
    });
    const popup = page.getByRole("region", { name: "Tutor" });

    await expect
      .element(popup.getByRole("button", { name: /^Fusion/ }))
      .toHaveAttribute("data-chat-provider-model-picker", "true");
    await userEvent.click(popup.getByRole("button", { name: "More composer controls" }));
    const item = page.getByRole("menuitem", { name: "Direct help · marks this step Assisted" });
    await expect.element(item).toBeVisible();
    await userEvent.click(item);
    expect(start).toHaveBeenCalledOnce();
  });

  it("lands a snap in the open chat's draft without sending it, beside the module's learn record", async () => {
    using _drafts = await reset();
    const remembered = ThreadId.make("remembered-thread");
    tutor.activeTutorThreadId = remembered;
    const sendToTutor = vi.fn(async () => true);
    tutor.sendToTutor = sendToTutor;
    using _capture = vi.spyOn(desktopLearnOverlay, "captureTargetContext").mockResolvedValue({
      captured: true,
      appName: "Blender",
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      mimeType: "image/jpeg",
      source: {
        kind: "snap-shot",
        capturedAt: "2026-12-06T00:00:00.000Z",
        appName: "Blender",
        windowTitle: "cube.blend",
      },
    });
    await using _screen = await render(<Harness node={NODE} />, { router: "/learn-tutor-orb" });
    const room = page.getByTestId("learn-chat-room");
    await expect.element(room).toHaveAttribute("data-learn", "Bevel · rung 2");

    const header = page.getByTestId("learn-tutor-popup-header");
    await userEvent.click(header.getByRole("button", { name: "Snap target window" }));
    const images = () =>
      useComposerDraftStore
        .getState()
        .getComposerDraft(scopeThreadRef(EnvironmentId.make(ENVIRONMENT), remembered))?.images ??
      [];
    await vi.waitFor(() => expect(images()).toHaveLength(1));
    expect(images()[0]).toMatchObject({
      name: "Blender.jpg",
      mimeType: "image/jpeg",
      source: { kind: "snap-shot", appName: "Blender" },
    });
    // The snap is claimed once, and never sends on its own.
    expect(await desktopLearnOverlay.takeSnap()).toBeNull();
    expect(sendToTutor).not.toHaveBeenCalled();
    expect(page.getByTestId("learn-tutor-capture-preview").elements()).toHaveLength(0);
  });

  it("stages Check this step beside a snap the learner took with Check", async () => {
    using _drafts = await reset();
    const remembered = ThreadId.make("remembered-thread");
    tutor.activeTutorThreadId = remembered;
    const sendToTutor = vi.fn(async () => true);
    tutor.sendToTutor = sendToTutor;
    using _capture = vi.spyOn(desktopLearnOverlay, "captureTargetContext").mockResolvedValue({
      captured: true,
      appName: "Blender",
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      mimeType: "image/jpeg",
      source: {
        kind: "snap-shot",
        capturedAt: "2026-12-06T00:00:00.000Z",
        appName: "Blender",
        windowTitle: "cube.blend",
      },
    });
    await using _screen = await render(<Harness node={NODE} />, { router: "/learn-tutor-orb" });
    await expect.element(page.getByTestId("learn-chat-room")).toBeVisible();

    await desktopLearnOverlay.snapToTutor({ checkStep: true });
    const draft = () =>
      useComposerDraftStore
        .getState()
        .getComposerDraft(scopeThreadRef(EnvironmentId.make(ENVIRONMENT), remembered));
    await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));
    expect(draft()?.prompt).toBe(LEARN_SNAP_PROMPTS.check);
    // Staged, not sent: the learner sends it, and a second Check does not stage it twice.
    expect(sendToTutor).not.toHaveBeenCalled();
    await desktopLearnOverlay.snapToTutor({ checkStep: true });
    await vi.waitFor(() => expect(draft()?.images).toHaveLength(2));
    expect(draft()?.prompt).toBe(LEARN_SNAP_PROMPTS.check);
  });

  it("offers Snap region in the header only where the desktop host can capture a region", async () => {
    using _drafts = await reset();
    tutor.activeTutorThreadId = ThreadId.make("remembered-thread");
    using snapRegionSpy = vi.spyOn(desktopLearnOverlay, "snapRegion").mockResolvedValue({
      captured: true,
      appName: "Blender",
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      mimeType: "image/jpeg",
      imageSize: { width: 800, height: 600 },
      source: {
        kind: "snap-shot",
        capturedAt: "2026-12-06T00:00:00.000Z",
        appName: "Blender",
        windowTitle: "Selected region",
      },
    });
    const header = page.getByTestId("learn-tutor-popup-header");
    for (const platform of [null, "linux", "darwin"] as const) {
      using _bridge = platform === null ? null : installLearnOverlayBridge(platform);
      await using _screen = await render(<Harness node={NODE} />, { router: "/learn-tutor-orb" });
      await expect.element(header.getByRole("button", { name: "Close tutor" })).toBeVisible();
      if (platform !== "darwin") {
        expect(header.getByRole("button", { name: "Snap region" }).query()).toBeNull();
        continue;
      }
      await userEvent.click(header.getByRole("button", { name: "Snap region" }));
      expect(snapRegionSpy).toHaveBeenCalledOnce();
    }
  });

  // W-U1
  it("asks above the tutor chat and stops sharing from the popup header", async () => {
    using _drafts = await reset();
    using resolveSpy = vi
      .spyOn(desktopLearnOverlay, "resolveObservationRequest")
      .mockResolvedValue(undefined);
    using revokeSpy = vi
      .spyOn(desktopLearnOverlay, "revokeObservationGrant")
      .mockResolvedValue(undefined);
    const request: DesktopLearnPendingObservationRequest = {
      requestId: "orb-1",
      askReason: "foreground-unknown",
      liveTitle: "scene.blend - Blender",
      appName: "Blender",
      canGrantSession: false,
    };
    await using screen = await render(<Harness pendingObservationRequest={request} />, {
      router: "/learn-tutor-orb",
    });

    const chip = page.getByTestId("learn-observation-consent");
    await expect
      .poll(() => chip.element().textContent)
      .toContain("Tutor wants to look at scene.blend - Blender");
    await expect.poll(() => chip.element().textContent).toContain("Foreground window unavailable");
    const header = page.getByTestId("learn-tutor-popup-header").element();
    expect(header.contains(chip.element())).toBe(false);
    expect(page.getByRole("button", { name: "For this session" }).query()).toBeNull();
    await expect.element(page.getByRole("button", { name: "Allow once" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "orb-1", decision: "allow-once" });
    await userEvent.click(page.getByRole("button", { name: "Deny" }));
    expect(resolveSpy).toHaveBeenLastCalledWith({ requestId: "orb-1", decision: "deny" });

    await screen.rerender(
      <Harness observationGrant={{ appName: "Blender", title: "scene.blend - Blender" }} />,
    );
    expect(page.getByTestId("learn-observation-consent").query()).toBeNull();
    const dot = page
      .getByTestId("learn-tutor-popup-header")
      .getByRole("button", { name: "Stop sharing with tutor" });
    await userEvent.click(dot);
    expect(revokeSpy).toHaveBeenCalledOnce();
    await expect.element(page.getByLabelText("Tutor mode")).toHaveTextContent("popup");
  });

  it("marks the collapsed orb with a static dot while sharing or asking", async () => {
    using _drafts = await reset();
    await desktopLearnOverlay.setTutorMode("orb");
    await using screen = await render(<Harness />, { router: "/learn-tutor-orb" });
    await expect.element(page.getByRole("button", { name: "Open tutor" })).toBeVisible();
    expect(page.getByTestId("learn-tutor-orb-share-indicator").query()).toBeNull();

    await screen.rerender(
      <Harness observationGrant={{ appName: "Blender", title: "scene.blend - Blender" }} />,
    );
    const shareDot = page.getByTestId("learn-tutor-orb-share-indicator");
    await expect.element(shareDot).toBeInTheDocument();
    expect(getComputedStyle(shareDot.element()).animationName).toBe("none");

    await screen.rerender(
      <Harness
        observationGrant={{ appName: "Blender", title: "scene.blend - Blender" }}
        pendingObservationRequest={{
          requestId: "orb-2",
          askReason: "document-changed",
          liveTitle: "other.blend - Blender",
          appName: "Blender",
          canGrantSession: true,
        }}
      />,
    );
    const askDot = page.getByTestId("learn-tutor-orb-consent-indicator");
    await expect.element(askDot).toBeInTheDocument();
    expect(getComputedStyle(askDot.element()).animationName).toBe("none");
    expect(page.getByTestId("learn-tutor-orb-share-indicator").query()).toBeNull();
  });
});
