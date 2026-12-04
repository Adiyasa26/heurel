import { EnvironmentId, MessageId, ThreadId, type AssistantCitation } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  assistantCitationFromLocation,
  assistantCitationNavigation,
} from "../../lib/assistantCitationNavigation";
import {
  getAppModalReturnLearnSearch,
  getAppModalReturnPathname,
  isSidebarUtilityPage,
  startMainAppLocationTracking,
  useCloseAppModal,
  useNavigateToLearn,
  useNavigateToMainApp,
} from "./mainAppLocation";

const THREAD_PATH = "/environment-one/thread-one";

const citation: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("environment-one"),
  threadId: ThreadId.make("thread-one"),
  messageId: MessageId.make("assistant-one"),
  text: "quoted reply",
  start: 0,
  end: 12,
  prefix: "",
  suffix: "",
};

function ReturnControls() {
  const closeAppModal = useCloseAppModal();
  const navigateToMainApp = useNavigateToMainApp();
  const navigateToLearn = useNavigateToLearn();
  return (
    <>
      <button type="button" onClick={() => void closeAppModal()}>
        Close modal
      </button>
      <button type="button" onClick={() => void navigateToMainApp()}>
        Back to app
      </button>
      <button type="button" onClick={() => void navigateToLearn()}>
        To Learn
      </button>
      <button
        type="button"
        onClick={() => void navigateToLearn({ env: "environment-one", workspace: "/repo" })}
      >
        To Learn on repo
      </button>
      <button
        type="button"
        onClick={() => void navigateToLearn({ env: "environment-one", workspace: "/other" })}
      >
        To Learn on other
      </button>
    </>
  );
}

// The tracker records on onResolved, which the router emits only once React commits the page.
async function settled(router: AnyRouter, navigation: Promise<void>) {
  await navigation;
  await vi.waitFor(() =>
    expect(router.state.resolvedLocation?.href).toBe(router.state.location.href),
  );
}

describe("main app return location", () => {
  it("closes Usage without leaving the current document when the app started with history", async () => {
    await using screen = await render(<ReturnControls />, { router: "/" });
    const router = screen.router!;
    await settled(router, router.navigate({ href: THREAD_PATH }));
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    using go = vi.spyOn(router.history, "go");

    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
    expect(go).not.toHaveBeenCalled();
  });

  it("returns to the thread without re-opening the quote source it was opened at", async () => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    const returnLocation = async (from: string, control: string) => {
      await settled(router, router.navigate(assistantCitationNavigation(citation, null)));
      expect(assistantCitationFromLocation(router.state.location.href)).toEqual(citation);
      await settled(router, router.navigate({ href: from }));
      await userEvent.click(screen.getByRole("button", { name: control }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
      return router.state.location.href;
    };

    const closingUsage = await returnLocation("/usage", "Close modal");
    const sidebarBack = await returnLocation("/pull-requests", "Back to app");

    expect({ closingUsage, sidebarBack }).toEqual({
      closingUsage: THREAD_PATH,
      sidebarBack: THREAD_PATH,
    });
  });

  it("leaves no stop on Settings for history back after it closes", async () => {
    const otherThreadPath = "/environment-one/thread-two";
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: otherThreadPath }));
    await settled(router, router.navigate({ href: "/settings/general" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));

    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
    router.history.back();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherThreadPath));
  });

  it("keeps the T3 Chat and T3 Learn return locations apart", async () => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    const click = async (name: string, pathname: string) => {
      await userEvent.click(screen.getByRole("button", { name }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(pathname));
      await settled(router, Promise.resolve());
      return { pathname, search: router.state.location.search as Record<string, unknown> };
    };

    const firstLearn = await click("To Learn on repo", "/learn");
    await settled(
      router,
      router.navigate({ to: "/learn", search: { ...firstLearn.search, node: "intro" } }),
    );
    const chat = await click("Back to app", THREAD_PATH);
    const resumedLearn = await click("To Learn", "/learn");
    await click("Back to app", THREAD_PATH);
    const sameWorkspace = await click("To Learn on repo", "/learn");
    await click("Back to app", THREAD_PATH);
    const otherWorkspace = await click("To Learn on other", "/learn");

    expect({
      learnIsUtilityPage: isSidebarUtilityPage("/learn"),
      chat: chat.pathname,
      resumedLearn: resumedLearn.search,
      sameWorkspace: sameWorkspace.search,
      otherWorkspace: otherWorkspace.search,
    }).toEqual({
      learnIsUtilityPage: false,
      chat: THREAD_PATH,
      resumedLearn: { env: "environment-one", workspace: "/repo", node: "intro" },
      sameWorkspace: { env: "environment-one", workspace: "/repo", node: "intro" },
      otherWorkspace: { env: "environment-one", workspace: "/other" },
    });
  });

  it("remembers which page Settings and Usage opened over", async () => {
    await using screen = await render(<ReturnControls />, { router: "/learn" });
    const router = screen.router!;
    await settled(router, Promise.resolve());
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    const returnPathnameAt = async (href: string) => {
      await settled(router, router.navigate({ href }));
      return getAppModalReturnPathname();
    };

    expect({
      learn: await returnPathnameAt("/learn"),
      settingsFromLearn: await returnPathnameAt("/settings/general"),
      usageFromSettings: await returnPathnameAt("/usage"),
      t3code: await returnPathnameAt("/t3code"),
      settingsFromT3Code: await returnPathnameAt("/settings/general"),
      thread: await returnPathnameAt(THREAD_PATH),
      usageFromThread: await returnPathnameAt("/usage"),
    }).toEqual({
      learn: "/learn",
      settingsFromLearn: "/learn",
      usageFromSettings: "/learn",
      t3code: "/t3code",
      settingsFromT3Code: "/t3code",
      thread: THREAD_PATH,
      usageFromThread: THREAD_PATH,
    });
  });

  it("remembers the T3 Learn page Settings and Usage opened over", async () => {
    await using screen = await render(<ReturnControls />, { router: "/learn" });
    const router = screen.router!;
    await settled(router, Promise.resolve());
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    const returnSearchAt = async (href: string) => {
      await settled(router, router.navigate({ href }));
      return getAppModalReturnLearnSearch();
    };
    const learnSearch = { env: "environment-one", workspace: "/repo", node: "intro" };

    expect({
      learn: await returnSearchAt("/learn?env=environment-one&workspace=%2Frepo&node=intro"),
      settingsFromLearn: await returnSearchAt("/settings/general"),
      usageFromSettings: await returnSearchAt("/usage"),
      t3code: await returnSearchAt("/t3code"),
      settingsFromT3Code: await returnSearchAt("/settings/general"),
      learnAgain: await returnSearchAt("/learn?env=environment-one&workspace=%2Frepo&node=intro"),
      thread: await returnSearchAt(THREAD_PATH),
      usageFromThread: await returnSearchAt("/usage"),
    }).toEqual({
      learn: learnSearch,
      settingsFromLearn: learnSearch,
      usageFromSettings: learnSearch,
      t3code: null,
      settingsFromT3Code: null,
      learnAgain: learnSearch,
      thread: null,
      usageFromThread: null,
    });
  });

  it("does not treat the landing redirect as a T3 Code page to return to", async () => {
    await using screen = await render(<ReturnControls />, { router: "/t3code" });
    const router = screen.router!;
    await settled(router, Promise.resolve());
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/" }));
    await settled(router, router.navigate({ href: "/learn" }));
    await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/t3code"));
  });
});
