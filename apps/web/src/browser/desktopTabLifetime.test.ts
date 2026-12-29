import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@heurel/contracts/settings";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { closeDevTools, closeTab, createTab, stopBrowserRecording } = vi.hoisted(() => ({
  closeDevTools: vi.fn(async () => undefined),
  closeTab: vi.fn<(tabId: string) => Promise<void>>(async () => undefined),
  createTab: vi.fn<(tabId: string, defaults?: Record<string, unknown>) => Promise<void>>(),
  stopBrowserRecording: vi.fn(async () => null),
}));

vi.mock("~/components/preview/previewBridge", () => ({
  previewBridge: { closeDevTools, closeTab, createTab, openDevTools: async () => undefined },
}));

vi.mock("./browserRecording", () => ({
  stopBrowserRecording,
}));

import { acquireDesktopTab, toggleDesktopTabDevTools } from "./desktopTabLifetime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentShell } from "~/state/shell";
import { environmentThreadShells } from "~/state/threads";
import { __setClientSettingsForTests } from "~/hooks/useSettings";

describe("desktopTabLifetime", () => {
  beforeEach(() => {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    closeTab.mockClear();
    createTab.mockClear();
    stopBrowserRecording.mockClear();
    vi.stubGlobal("window", globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("closes DevTools for a removed thread but not for one whose row is only unlisted", async () => {
    const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("subagent") };
    const shell = Atom.make<object | null>({ archivedAt: null, settledOverride: null });
    const state = Atom.make({ removedAt: new Map<ThreadId, number>() });
    vi.spyOn(environmentThreadShells, "quietThreadShellAtom").mockReturnValue(shell as never);
    vi.spyOn(environmentShell, "stateValueAtom").mockReturnValue(state as never);
    await toggleDesktopTabDevTools(ref, "tab-devtools");

    appAtomRegistry.set(shell, null);
    expect(closeDevTools).not.toHaveBeenCalled();

    appAtomRegistry.set(state, { removedAt: new Map([[ref.threadId, 1]]) });
    await vi.waitFor(() => expect(closeDevTools).toHaveBeenCalledWith("tab-devtools"));
  });

  it("waits for an in-flight close before recreating a reacquired tab", async () => {
    vi.useFakeTimers();
    let resolveClose: (() => void) | undefined;
    createTab.mockResolvedValue(undefined);
    closeTab.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveClose = resolve;
      }),
    );

    const initial = acquireDesktopTab("tab_close_reacquire");
    await initial.ready;
    initial.release();
    await vi.advanceTimersByTimeAsync(0);

    expect(closeTab).toHaveBeenCalledWith("tab_close_reacquire");

    const reacquired = acquireDesktopTab("tab_close_reacquire");
    expect(createTab).toHaveBeenCalledTimes(1);

    resolveClose?.();
    await reacquired.ready;
    expect(createTab).toHaveBeenCalledTimes(2);
  });

  it("omits serverTab and sets learnerOnly when acquiring a learner-only practice tab", async () => {
    createTab.mockResolvedValue(undefined);
    const lease = acquireDesktopTab(
      "tab_practice_learner_only",
      { threadId: "learn-practice:course-1", tabId: "tab-1" },
      true,
    );
    await lease.ready;
    expect(createTab).toHaveBeenCalledWith(
      "tab_practice_learner_only",
      expect.objectContaining({ learnerOnly: true }),
    );
    expect(createTab.mock.calls[0]?.[1]).not.toHaveProperty("serverTab");
    lease.release();
  });
});
