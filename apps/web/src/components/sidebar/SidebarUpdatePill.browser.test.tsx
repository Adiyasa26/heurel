import type { DesktopUpdateState } from "@heurel/contracts/ipc";
import { WRAPPED_ENABLED } from "@heurel/shared/wrappedEnabled";
import { getMessages } from "gt-react";
import type { CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { setUpdateEverythingRun } from "./updateEverythingRun";
import type { UpdateEverythingRow } from "./updateEverything.logic";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePullRequestsSupported: () => true,
  useIssuesSupported: () => true,
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useUpdateEverything: () => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        version: null,
        providerCount: 0,
        rows: mocks.rows,
        machines: [],
        restarts: [],
      };
    },
  };
});

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

const RELEASE_NOTES: DesktopUpdateState["releaseNotes"] = [
  { version: "0.0.50-nightly.2", items: ["Faster sidebar."], totalItems: 1 },
];

const releaseNotes = () => document.querySelector('[aria-label="Update release notes"]');

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
}

describe("SidebarUpdatePill update everything", () => {
  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("avoids an empty 0-machine table and disables Update when only skipped machines remain", async () => {
    setup(null, {
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "not connected",
          providers: [],
        },
      ],
    });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("1 skipped")).toBeVisible();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await expect.element(page.getByRole("table")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });

  it("still surfaces the update button for remote or provider updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, { isElectron: true, hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);

    const button = screen.getByRole("button", { name: "Update everything" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it("sits in a top bar without a sidebar list item and opens its popups below", async () => {
    setup(nightlyUpdate(RELEASE_NOTES));
    await using screen = await render(<SidebarUpdatePill placement="topbar" />);
    expect(screen.container.querySelector("li")).toBeNull();
    await userEvent.tab();
    await vi.waitFor(() => expect(releaseNotes()).not.toBeNull());
    expect(releaseNotes()!.closest("[data-side]")?.getAttribute("data-side")).toBe("bottom");
  });

  it("opens an active run's capsule below a top bar, on the top bar's surface", async () => {
    setup(null, { hasUpdates: true });
    setUpdateEverythingRun(() => ({
      localVersion: "0.0.50-nightly.2",
      phase: "updating",
      restartAt: null,
      machines: [],
    }));
    try {
      await using screen = await render(
        <AppAtomRegistryProvider>
          <SidebarUpdatePill placement="topbar" />
        </AppAtomRegistryProvider>,
      );
      expect(screen.container.querySelector("li")).toBeNull();
      const capsule = screen.container.querySelector(".bg-accent");
      expect(capsule).not.toBeNull();
      expect(screen.container.querySelector(".bg-sidebar-control-surface")).toBeNull();

      await userEvent.click(capsule!.querySelector("button")!);
      const thisApp = page.getByText("This app");
      await expect.element(thisApp).toBeVisible();
      expect(thisApp.element().closest("[data-side]")?.getAttribute("data-side")).toBe("bottom");
    } finally {
      setUpdateEverythingRun(() => null);
    }
  });
});

describe("SidebarUpdatePill install", () => {
  it("moves the release notes into the install dialog when a screen reader opens it", async () => {
    using _bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
    setup({
      ...nightlyUpdate([
        { version: "0.0.50-nightly.2", items: ["Faster sidebar scrolling."], totalItems: 1 },
      ]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
    });
    await using screen = await render(
      <>
        <SidebarUpdatePill />
        <ConfirmDialogHost />
      </>,
    );
    // Already loaded in the running app, where the dialog takes focus right after the press.
    await getMessages();
    await userEvent.tab();
    await expect.element(page.getByText("Faster sidebar scrolling.")).toBeVisible();

    // Screen readers turn Enter into a whole pointer press. Base UI ignores focus moves until its
    // 0 ms pointerdown timer fires, and in the app the dialog takes focus before that.
    const setTimeout = window.setTimeout;
    using _timers = vi
      .spyOn(window, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms || 250)) as typeof window.setTimeout);
    const button = screen.getByRole("button", { name: /restart and install/ }).element();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

    await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
    const notes = page.getByText("Faster sidebar scrolling.");
    await expect
      .element(
        page
          .getByRole("region", { name: "Update release notes" })
          .getByText("Faster sidebar scrolling."),
      )
      .toBeVisible();
    await expect.element(notes).toHaveLength(1);
  });
});

describe("SidebarChromeFooter at the narrowest sidebar", () => {
  it.each([
    ["one update button", "up-to-date", 3],
    ["the manual update notice and Update everything", "manual", 4],
  ] as const)("keeps every button inside with %s", async (_, status, count) => {
    await page.viewport(1280, 800);
    setup({ ...nightlyUpdate([]), status }, { hasUpdates: true });
    await using screen = await render(
      <SidebarProvider style={{ "--sidebar-width": "13rem" } as CSSProperties}>
        <Sidebar>
          <SidebarChromeFooter isElectron />
        </Sidebar>
      </SidebarProvider>,
    );
    const last = screen.getByRole("button", { name: "Update everything" });
    await expect.element(last).toBeVisible();
    const footer = last.element().closest('[data-sidebar="footer"]')!;
    expect(footer.querySelectorAll("button")).toHaveLength(count + (WRAPPED_ENABLED ? 1 : 0));
    expect(last.element().getBoundingClientRect().right).toBeLessThanOrEqual(
      footer.getBoundingClientRect().right,
    );
  });
});
