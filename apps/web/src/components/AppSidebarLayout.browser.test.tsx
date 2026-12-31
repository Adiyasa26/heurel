import { createRootRoute, createRoute, type AnyRouter } from "@tanstack/react-router";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render, stubGlobal } from "../../test/render";
import { SidebarFooter, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./ui/sidebar";
import { __setClientSettingsForTests } from "../hooks/useSettings";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@heurel/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The real sidebars need live environments; these tests cover the shell around them.
vi.mock(import("./Sidebar"), () => ({
  default: (() => <div data-testid="thread-sidebar" />) as never,
}));

import { AppSidebarLayout } from "./AppSidebarLayout";
import { startMainAppLocationTracking } from "./sidebar/mainAppLocation";

// The shell reads the rendered route, and the test router has only a root route.
async function matchEveryPath(router: AnyRouter) {
  const root = createRootRoute({ component: router.options.routeTree!.options.component });
  router.update({
    ...router.options,
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "$" })]),
  });
  await act(() => router.load());
}

// The tracker records on onResolved, which the router emits only once React commits the page.
async function settled(router: AnyRouter, navigation: Promise<void>) {
  await navigation;
  await vi.waitFor(() =>
    expect(router.state.resolvedLocation?.href).toBe(router.state.location.href),
  );
}

async function renderedSidebar(path: string, modalPath?: string) {
  await page.viewport(1280, 800);
  await using screen = await render(<AppSidebarLayout>{null}</AppSidebarLayout>, {
    router: path,
  });
  const router = screen.router!;
  await matchEveryPath(router);
  await settled(router, Promise.resolve());
  using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
  if (modalPath !== undefined) await settled(router, router.navigate({ href: modalPath }));
  const sidebar = screen.container.querySelector('[data-app-sidebar=""]');
  return {
    label: sidebar?.getAttribute("aria-label") ?? null,
    threads: screen.container.querySelector('[data-testid="thread-sidebar"]') !== null,
    toggle:
      screen.container.querySelector(
        '[data-sidebar-control=""] [aria-label="Toggle main sidebar"]',
      ) !== null,
  };
}

describe("app sidebar mode", () => {
  it("keeps the thread sidebar off Learn, with a toggle only where Learn has a sidebar of its own", async () => {
    const hidden = { label: null, threads: false, toggle: false };
    // Courses and planning render their own sidebar, so the shell keeps only the toggle.
    const learnSidebar = { label: null, threads: false, toggle: true };
    const threadSidebar = { label: "Threads", threads: true, toggle: true };

    expect({
      index: await renderedSidebar("/"),
      library: await renderedSidebar("/learn"),
      course: await renderedSidebar("/learn?course=music"),
      learnPlanning: await renderedSidebar("/learn/new"),
      heurel: await renderedSidebar("/heurel"),
      thread: await renderedSidebar("/environment-one/thread-one"),
      settingsFromLibrary: await renderedSidebar("/learn", "/settings/general"),
      settingsFromCourse: await renderedSidebar("/learn?course=music", "/settings/general"),
      settingsFromPlanning: await renderedSidebar("/learn/new", "/settings/general"),
      usageFromIndex: await renderedSidebar("/", "/usage"),
      settingsFromHeurel: await renderedSidebar("/heurel", "/settings/general"),
      settingsFromThread: await renderedSidebar("/environment-one/thread-one", "/settings/general"),
    }).toEqual({
      index: hidden,
      library: hidden,
      course: learnSidebar,
      learnPlanning: learnSidebar,
      heurel: threadSidebar,
      thread: threadSidebar,
      settingsFromLibrary: hidden,
      settingsFromCourse: learnSidebar,
      settingsFromPlanning: learnSidebar,
      usageFromIndex: hidden,
      settingsFromHeurel: threadSidebar,
      settingsFromThread: threadSidebar,
    });
  });

  it("leaves the stored sidebar state alone when its shortcut is pressed without a sidebar", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <button type="button">Learn page</button>
      </AppSidebarLayout>,
      { router: "/" },
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const before = wrapper.getAttribute("data-sidebar-state");

    await userEvent.click(screen.getByRole("button", { name: "Learn page" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe(before);
    expect(screen.container.querySelector('[data-app-sidebar=""]')).toBeNull();
  });

  it("aligns the sidebar toggle icon with the sidebar icon column on Linux", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    document.documentElement.classList.add("wco");
    const previousFontSize = document.documentElement.style.fontSize;
    try {
      await using screen = await render(
        <AppSidebarLayout>
          <div className="fixed bottom-0 left-0 w-64">
            <SidebarFooter>
              <SidebarMenu className="flex-row items-center">
                <SidebarMenuItem>
                  <SidebarMenuButton aria-label="Settings" size="icon">
                    <svg className="size-4" data-testid="footer-icon" />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </div>
        </AppSidebarLayout>,
        { router: "/heurel" },
      );
      await matchEveryPath(screen.router!);

      // The trigger swaps its icon at the mobile breakpoint, so each read queries it afresh.
      const triggerIcon = () =>
        screen.container.querySelector<SVGElement>('[data-sidebar="trigger"] svg')!;
      const footerIcon = screen.container.querySelector<SVGElement>('[data-testid="footer-icon"]')!;

      for (const fontSize of [16, 18]) {
        document.documentElement.style.fontSize = `${fontSize}px`;
        await vi.waitFor(() => {
          const triggerRect = triggerIcon().getBoundingClientRect();
          const footerRect = footerIcon.getBoundingClientRect();
          expect(triggerRect.left + triggerRect.width / 2).toBeCloseTo(
            footerRect.left + footerRect.width / 2,
            1,
          );
        });
      }

      document.documentElement.style.fontSize = "16px";
      await page.viewport(375, 800);
      await vi.waitFor(() => {
        const mobileTriggerRect = triggerIcon().getBoundingClientRect();
        const mobileFooterRect = footerIcon.getBoundingClientRect();
        expect(mobileTriggerRect.left + mobileTriggerRect.width / 2).toBeCloseTo(
          mobileFooterRect.left + mobileFooterRect.width / 2,
          1,
        );
      });
    } finally {
      document.documentElement.classList.remove("wco");
      document.documentElement.style.fontSize = previousFontSize;
    }
  });
});

// regression: #19079
it("disables macOS window dragging in native fullscreen and restores it on exit", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  let setFullscreen: (fullscreen: boolean) => void;
  using _bridge = stubGlobal("desktopBridge", {
    getWindowFullscreenState: () => true,
    onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void) => {
      setFullscreen = listener;
      return () => {};
    },
    onMenuAction: () => () => {},
  });
  await using screen = await render(
    <AppSidebarLayout>
      <header className="drag-region" />
    </AppSidebarLayout>,
  );
  const titlebar = screen.getByRole("banner").element();
  const region = () => getComputedStyle(titlebar).getPropertyValue("-webkit-app-region");
  expect(region()).not.toBe("drag");
  await act(() => setFullscreen(false));
  expect(region()).toBe("drag");
});
