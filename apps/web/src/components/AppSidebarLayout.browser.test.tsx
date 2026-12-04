import type { AnyRouter } from "@tanstack/react-router";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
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

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
      { router: "/t3code" },
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });
});

describe("app sidebar mode", () => {
  it("drops the sidebar and its toggle on T3 Learn and keeps both on T3 Code pages", async () => {
    const learn = { label: null, threads: false, toggle: false };
    const threads = { label: "Threads", threads: true, toggle: true };

    expect({
      index: await renderedSidebar("/"),
      learn: await renderedSidebar("/learn"),
      t3code: await renderedSidebar("/t3code"),
      thread: await renderedSidebar("/environment-one/thread-one"),
      settingsFromLearn: await renderedSidebar("/learn", "/settings/general"),
      usageFromIndex: await renderedSidebar("/", "/usage"),
      settingsFromT3Code: await renderedSidebar("/t3code", "/settings/general"),
      settingsFromThread: await renderedSidebar("/environment-one/thread-one", "/settings/general"),
    }).toEqual({
      index: learn,
      learn,
      t3code: threads,
      thread: threads,
      settingsFromLearn: learn,
      usageFromIndex: learn,
      settingsFromT3Code: threads,
      settingsFromThread: threads,
    });
  });

  it("leaves the stored sidebar state alone when its shortcut is pressed on T3 Learn", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <button type="button">Learn page</button>
      </AppSidebarLayout>,
      { router: "/learn" },
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    const before = wrapper.getAttribute("data-sidebar-state");

    await userEvent.click(screen.getByRole("button", { name: "Learn page" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe(before);
    expect(screen.container.querySelector('[data-app-sidebar=""]')).toBeNull();
  });
});
