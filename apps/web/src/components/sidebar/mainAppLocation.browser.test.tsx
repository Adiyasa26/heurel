import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { useLearnStudioStore } from "../../learnStudioStore";
import {
  getAppModalReturnLearnSearch,
  getAppModalReturnPathname,
  isLearnSidebarPage,
  isSidebarUtilityPage,
  startMainAppLocationTracking,
  useCloseAppModal,
  useNavigateToLearn,
  useNavigateToMainApp,
} from "./mainAppLocation";

const LEARN_REPO_HREF = "/learn?env=environment-one&workspace=%2Frepo&node=intro";
const LEARN_OTHER_HREF = "/learn?env=environment-one&workspace=%2Fother";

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
  it("hides Heurel's left sidebar on the index redirect, Learn Studio and planning while showing it on regular drafts and threads", () => {
    expect({
      root: isLearnSidebarPage("/"),
      learn: isLearnSidebarPage("/learn"),
      learnNew: isLearnSidebarPage("/learn/new"),
      draft: isLearnSidebarPage("/draft/draft-one"),
      thread: isLearnSidebarPage("/environment-one/thread-one"),
      settings: isLearnSidebarPage("/settings/general"),
      usage: isLearnSidebarPage("/usage"),
    }).toEqual({
      root: true,
      learn: true,
      learnNew: true,
      draft: false,
      thread: false,
      settings: true,
      usage: true,
    });
  });

  it("closes Usage back to Heurel without leaving the current document when the app started with history", async () => {
    await using screen = await render(<ReturnControls />, { router: "/" });
    const router = screen.router!;
    await settled(router, router.navigate({ href: LEARN_REPO_HREF }));
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    using go = vi.spyOn(router.history, "go");

    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_REPO_HREF));
    // Only the Learn entry, never the entry before this document.
    expect(go.mock.calls).toEqual([[-1]]);
  });

  it("falls back to Heurel when closing a modal or returning to main app without a prior Learn page", async () => {
    await using screen = await render(<ReturnControls />, { router: "/settings/general" });
    const router = screen.router!;
    await settled(router, Promise.resolve());
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/learn"));

    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/learn"));
  });

  // Client navigation drops the trailing slash; only a page load keeps it in the pathname.
  it("closes Usage loaded at its trailing-slash URL", async () => {
    await using screen = await render(<ReturnControls />, { router: "/usage/" });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).not.toMatch(/^\/usage\/?$/));
  });

  it("does not return Back to a utility page loaded at its trailing-slash URL", async () => {
    await using screen = await render(<ReturnControls />, { router: "/workflows/" });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await settled(router, router.navigate({ href: "/pull-requests" }));

    await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
    await vi.waitFor(() => expect(router.state.location.pathname).not.toBe("/pull-requests"));
    expect(router.state.location.pathname).not.toMatch(/^\/workflows\/?$/);
  });

  it("closes Settings opened over agent sign-in approval to the page before it", async () => {
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/approve-agent" }));
    await settled(router, router.navigate({ href: "/settings/general" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_REPO_HREF));
  });

  it("closes Settings to the page before it after Back from the Settings project importer", async () => {
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/projects" }));
    await settled(router, router.navigate({ href: "/welcome#projects:environment-one" }));
    // The importer's Back, as the /welcome route wires it.
    await settled(router, router.navigate({ to: "/settings/projects", replace: true }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_REPO_HREF));
  });

  it("closes Settings to the page before it after history back from the Settings project importer", async () => {
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/projects" }));
    await settled(router, router.navigate({ href: "/welcome#projects:environment-one" }));
    router.history.back();
    await vi.waitFor(() =>
      expect(router.state.resolvedLocation?.pathname).toBe("/settings/projects"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_REPO_HREF));
  });

  it("leaves no stop on Settings for history back after Start from the Settings importer", async () => {
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/about" }));
    await settled(router, router.navigate({ href: "/welcome#agents:environment-one" }));
    // The importer's Start, as the /welcome route's onDone wires it.
    await settled(router, router.navigate({ to: "/learn", replace: true }));
    router.history.back();
    await vi.waitFor(() => expect(router.state.resolvedLocation?.href).toBe(LEARN_REPO_HREF));
  });

  it("closes Settings after Back from a project importer that has no page before it", async () => {
    await using screen = await render(<ReturnControls />, {
      router: "/welcome#projects:environment-one",
    });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ to: "/settings/projects", replace: true }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/learn"));
  });

  it("closes Settings opened over the Settings project importer back to the importer", async () => {
    const importerHref = "/welcome#projects:environment-one";
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/projects" }));
    await settled(router, router.navigate({ href: importerHref }));
    await settled(router, router.navigate({ href: "/settings/providers" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(importerHref));
  });
  it("leaves no stop on Settings for history back after it closes", async () => {
    await using screen = await render(<ReturnControls />, { router: LEARN_REPO_HREF });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: LEARN_OTHER_HREF }));
    await settled(router, router.navigate({ href: "/settings/general" }));
    await userEvent.click(screen.getByRole("button", { name: "Close modal" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_OTHER_HREF));

    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_OTHER_HREF));
    router.history.back();
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_REPO_HREF));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_OTHER_HREF));
    router.history.forward();
    await vi.waitFor(() => expect(router.state.location.href).toBe(LEARN_OTHER_HREF));
  });

  it("returns to the last Heurel workspace from Settings and Usage", async () => {
    await using screen = await render(<ReturnControls />, { router: "/learn" });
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
    await settled(router, router.navigate({ href: "/settings/general" }));
    const backFromSettings = await click("Back to app", "/learn");
    await settled(router, router.navigate({ href: "/usage" }));
    const resumedLearn = await click("To Learn", "/learn");
    await settled(router, router.navigate({ href: "/usage" }));
    const sameWorkspace = await click("To Learn on repo", "/learn");
    const otherWorkspace = await click("To Learn on other", "/learn");

    expect({
      learnIsUtilityPage: isSidebarUtilityPage("/learn"),
      backFromSettings: backFromSettings.search,
      resumedLearn: resumedLearn.search,
      sameWorkspace: sameWorkspace.search,
      otherWorkspace: otherWorkspace.search,
    }).toEqual({
      learnIsUtilityPage: false,
      backFromSettings: { env: "environment-one", workspace: "/repo", node: "intro" },
      resumedLearn: { env: "environment-one", workspace: "/repo", node: "intro" },
      sameWorkspace: { env: "environment-one", workspace: "/repo", node: "intro" },
      otherWorkspace: { env: "environment-one", workspace: "/other" },
    });
  });

  it("drops the last workspace's Learn selection only when opening another workspace", async () => {
    await using screen = await render(<ReturnControls />, { router: "/learn" });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    using _store = { [Symbol.dispose]: () => useLearnStudioStore.getState().reset() };
    const click = async (name: string, pathname: string) => {
      await userEvent.click(screen.getByRole("button", { name }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(pathname));
      await settled(router, Promise.resolve());
    };
    const learnView = () => {
      const { workspaceRoot, activeSlug, lessonOpen } = useLearnStudioStore.getState();
      return { workspaceRoot, activeSlug, lessonOpen };
    };

    await click("To Learn on repo", "/learn");
    const studio = useLearnStudioStore.getState();
    studio.syncCourseSnapshot({
      environmentId: EnvironmentId.make("environment-one"),
      workspaceRoot: "/repo",
      tree: null,
      activeSlug: "intro",
      loadingTree: false,
      courseMissing: false,
    });
    studio.setLessonOpen(true);
    await settled(router, router.navigate({ href: "/settings/general" }));
    await click("To Learn on repo", "/learn");
    const resumed = learnView();
    await click("To Learn on other", "/learn");

    expect({ resumed, other: learnView() }).toEqual({
      resumed: { workspaceRoot: "/repo", activeSlug: "intro", lessonOpen: true },
      other: { workspaceRoot: null, activeSlug: null, lessonOpen: false },
    });
  });

  it("remembers which Heurel page Settings and Usage opened over", async () => {
    await using screen = await render(<ReturnControls />, { router: "/learn" });
    const router = screen.router!;
    await settled(router, Promise.resolve());
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    const returnStateAt = async (href: string) => {
      await settled(router, router.navigate({ href }));
      return {
        pathname: getAppModalReturnPathname(),
        search: getAppModalReturnLearnSearch(),
      };
    };
    const learnSearch = { env: "environment-one", workspace: "/repo", node: "intro" };

    expect({
      learn: await returnStateAt(LEARN_REPO_HREF),
      settingsFromLearn: await returnStateAt("/settings/general"),
      usageFromSettings: await returnStateAt("/usage"),
      planning: await returnStateAt("/learn/new?env=remote&draft=plan-1"),
      settingsFromPlanning: await returnStateAt("/settings/general"),
      library: await returnStateAt("/learn?env=remote"),
      usageFromLibrary: await returnStateAt("/usage"),
    }).toEqual({
      learn: { pathname: "/learn", search: learnSearch },
      settingsFromLearn: { pathname: "/learn", search: learnSearch },
      usageFromSettings: { pathname: "/learn", search: learnSearch },
      planning: {
        pathname: "/learn/new",
        search: { env: "remote", draft: "plan-1", planning: true },
      },
      settingsFromPlanning: {
        pathname: "/learn/new",
        search: { env: "remote", draft: "plan-1", planning: true },
      },
      library: { pathname: "/learn", search: { env: "remote" } },
      usageFromLibrary: { pathname: "/learn", search: { env: "remote" } },
    });
  });
});
