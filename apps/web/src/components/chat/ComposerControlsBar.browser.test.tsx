import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { compileResolvedKeybindingsConfig } from "@heurel/shared/keybindings";
import { type ComponentProps, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { DraftId } from "../../composerDraftStore";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { type ComposerAmbientMenuItem, ComposerAmbientContext } from "./composerAmbientContext";
import { ComposerControlsBar } from "./ComposerControlsBar";
import { ComposerModelPickerSheetContext } from "./composerModelPickerPresentation";
import { resolveRuntimeModeOptions } from "./runtimeModeConfig";

const ENTRIES = deriveProviderInstanceEntries([
  {
    instanceId: ProviderInstanceId.make("devin"),
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "Devin agent",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [{ slug: "fusion", name: "Fusion", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  },
]);
const ENTRY = ENTRIES[0]!;
const SELECTION: ModelSelection = { instanceId: ENTRY.instanceId, model: "fusion" };

type BarProps = ComponentProps<typeof ComposerControlsBar>;

function Bar(props: {
  readonly sheet: boolean;
  readonly hostItems?: ReadonlyArray<ComposerAmbientMenuItem>;
}) {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const barProps: BarProps = {
    environmentId: EnvironmentId.make("local"),
    workspaceCwd: null,
    routeKind: "draft",
    routeThreadRef: scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("thread-1")),
    draftId: DraftId.make("draft-1"),
    selectedProvider: ENTRY.driverKind,
    selectedInstanceId: ENTRY.instanceId,
    selectedModel: "fusion",
    selectedProviderModels: ENTRY.models,
    composerModelOptions: null,
    reportedModelSelection: null,
    promptUltrathink: "none",
    onPromptEdit: () => {},
    effortDisplay: "label",
    permissionsShownInStrip: false,
    // Differs from the default, so the popover layout shows its Permissions chip.
    compatibleRuntimeMode: "full-access",
    defaultRuntimeMode: "approval-required",
    compatibleRuntimeModeOptions: resolveRuntimeModeOptions(
      ["approval-required", "full-access"],
      undefined,
    ),
    handleRuntimeModeChange: () => {},
    composerControlsCollapsed: false,
    onAddProvider: undefined,
    composerControlsHidden: false,
    restingHiddenBlockCount: 0,
    iconOnlyBlockCount: 0,
    showProviderUnavailable: false,
    providerSetupInstanceId: undefined,
    onOpenProviderSetup: () => {},
    providerCatalogPending: false,
    isSendBusy: false,
    multipleModelsEnabled: false,
    multipleModelSelections: null,
    onMultipleModelSelectionsChange: () => {},
    selectedModelSelection: SELECTION,
    onProviderModelSelect: vi.fn(),
    activeThreadModelSelection: SELECTION,
    selectedModelForPickerWithCustomFallback: "fusion",
    lockedProvider: null,
    lockedContinuationGroupKey: null,
    providerInstanceEntries: ENTRIES,
    keybindings: compileResolvedKeybindingsConfig([]),
    modelOptionsByInstance: new Map([
      [ENTRY.instanceId, [{ slug: "fusion", name: "Fusion", isCustom: false }]],
    ]),
    terminalOpen: false,
    modelPickerOpen: open,
    onModelPickerOpenChange: setOpen,
    modelPickerIconClassName: undefined,
    getModelDisabledReason: () => null,
  };
  return (
    <div ref={setContainer} data-testid="host" className="relative h-[520px] w-[400px]">
      <ComposerModelPickerSheetContext
        value={props.sheet ? { mode: "sheet", portalContainer: container } : { mode: "popover" }}
      >
        <ComposerAmbientContext
          value={props.hostItems ? { readRecord: () => null, menuItems: props.hostItems } : null}
        >
          <div className="flex items-center gap-1">
            <ComposerControlsBar {...barProps} />
          </div>
        </ComposerAmbientContext>
      </ComposerModelPickerSheetContext>
    </div>
  );
}

it("keeps the popover picker and Permissions chip outside a sheet host", async () => {
  await using screen = await render(<Bar sheet={false} />);
  await expect
    .element(screen.getByRole("button", { name: "Fusion" }))
    .toHaveAttribute("data-chat-provider-model-picker", "true");
  expect(screen.container.querySelectorAll("[data-resting-block]")).toHaveLength(1);

  await userEvent.click(screen.getByRole("button", { name: "Fusion" }));
  await expect.poll(() => document.querySelector("[data-model-picker-content]")).not.toBeNull();
  // The popover opens over the page; only the sheet opens inside its host.
  const host = screen.getByTestId("host");
  expect(host.getByRole("dialog", { name: "Choose model" }).elements()).toHaveLength(0);
});

it("drops the Permissions chip and opens the sheet over its host instead", async () => {
  await using screen = await render(<Bar sheet />);
  const trigger = screen.getByRole("button", { name: "Fusion" });
  await expect.element(trigger).toHaveAttribute("data-chat-provider-model-picker", "true");
  expect(screen.container.querySelectorAll("[data-resting-block]")).toHaveLength(0);
  expect(screen.getByRole("button", { name: "More composer controls" }).elements()).toHaveLength(0);

  await userEvent.click(trigger);
  const sheet = page.getByRole("dialog", { name: "Choose model" });
  await expect.element(sheet).toBeVisible();
  expect(sheet.element().parentElement).toBe(screen.getByTestId("host").element());
  await expect.element(sheet.getByRole("button", { name: /Runtime\s*Full access/ })).toBeVisible();
  await userEvent.click(sheet.getByRole("button", { name: "Done" }));
  await expect.element(sheet).not.toBeInTheDocument();
});

it("keeps a host's pinned ⋯ actions beside the sheet trigger, without permissions", async () => {
  const onSelect = vi.fn();
  await using screen = await render(
    <Bar sheet hostItems={[{ id: "host-action", label: "Host action", onSelect }]} />,
  );
  await expect.element(screen.getByRole("button", { name: "Fusion" })).toBeVisible();
  expect(screen.container.querySelectorAll("[data-resting-block]")).toHaveLength(0);
  expect(
    screen.container.querySelector('[data-resting-controls-overflow="pinned"]'),
  ).not.toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "More composer controls" }));
  const item = page.getByRole("menuitem", { name: "Host action" });
  await expect.element(item).toBeVisible();
  expect(page.getByRole("menuitemradio").elements()).toHaveLength(0);
  await userEvent.click(item);
  expect(onSelect).toHaveBeenCalledOnce();
});
