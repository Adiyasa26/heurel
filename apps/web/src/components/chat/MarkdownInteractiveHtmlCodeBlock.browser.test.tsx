import {
  HTML_RENDER_DEFAULT_FONTS,
  htmlRenderTheme,
  readHtmlRenderContentHeight,
} from "@heurel/shared/htmlRender";
import { HEUREL_DARK_THEME_COLORS, HEUREL_LIGHT_THEME_COLORS } from "@heurel/shared/themePalettes";
import { isMacPlatform } from "@heurel/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

const themes = vi.hoisted(() => ({
  appearance: "light" as "light" | "dark",
  listeners: new Set<() => void>(),
}));
vi.mock(import("~/hooks/useHtmlRenderTheme"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const light = htmlRenderTheme(HEUREL_LIGHT_THEME_COLORS, "light", HTML_RENDER_DEFAULT_FONTS);
  const dark = htmlRenderTheme(HEUREL_DARK_THEME_COLORS, "dark", HTML_RENDER_DEFAULT_FONTS);
  const subscribe = (listener: () => void) => {
    themes.listeners.add(listener);
    return () => themes.listeners.delete(listener);
  };
  return {
    ...(await original()),
    useHtmlRenderTheme: () =>
      useSyncExternalStore(subscribe, () => (themes.appearance === "light" ? light : dark)),
  };
});
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});

import ChatMarkdown from "../ChatMarkdown";
import {
  LearnWidgetResultContext,
  type LearnWidgetResultHandler,
  type LearnWidgetSeed,
} from "../learn/learnWidgetResult";
import { MarkdownInteractiveHtmlCodeBlock } from "./MarkdownInteractiveHtmlCodeBlock";

// Reports each boot and each theme message, so a test can tell a live update from a reload.
// A height message resizes the page, which then reports its new height itself.
const PROBE_HTML = `<button id="count">Count</button><script>
parent.postMessage({ probe: "boot" }, "*");
addEventListener("message", function (event) {
  var data = event.data;
  if (data && data.method === "ui/notifications/host-context-changed") {
    parent.postMessage({ probe: "theme", theme: data.params.theme }, "*");
  }
  if (data && data.type === "heurel-learn:seed") {
    parent.postMessage({ probe: "seed", seed: data.seed }, "*");
  }
  if (data && data.probeHeight) {
    document.documentElement.style.height = data.probeHeight + "px";
  }
});
</script>`;

function setTheme(appearance: "light" | "dark") {
  themes.appearance = appearance;
  for (const listener of themes.listeners) listener();
}

function frame() {
  return document.querySelector<HTMLIFrameElement>(
    "[data-learn-interactive-html] iframe[data-testid=learn-interactive-html-frame]",
  )!;
}

function recordProbes() {
  const probes: Array<{ readonly probe: string; readonly theme?: string }> = [];
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { probe?: unknown; theme?: unknown } | null;
    if (typeof data?.probe === "string") {
      probes.push({
        probe: data.probe,
        ...(typeof data.theme === "string" ? { theme: data.theme } : {}),
      });
    }
  };
  window.addEventListener("message", onMessage);
  return {
    probes,
    boots: () => probes.filter((entry) => entry.probe === "boot").length,
    [Symbol.dispose]: () => window.removeEventListener("message", onMessage),
  };
}

// A made-up report could be overwritten by the page's own first report, so the page sends them all.
async function resizePage(target: HTMLIFrameElement, height: number) {
  const reports: Array<number | undefined> = [];
  const onMessage = (event: MessageEvent) => {
    if (event.source === target.contentWindow) {
      reports.push(readHtmlRenderContentHeight(event.data) ?? reports.at(-1));
    }
  };
  window.addEventListener("message", onMessage);
  try {
    await act(async () => {
      await expect
        .poll(() => {
          target.contentWindow?.postMessage({ probeHeight: height }, "*");
          return reports.at(-1);
        })
        .toBe(height);
    });
  } finally {
    window.removeEventListener("message", onMessage);
  }
}

// Insecure origins (a LAN or tailnet address over plain http) have no async clipboard.
function withoutAsyncClipboard() {
  const original = Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  const execCommand = vi.spyOn(document, "execCommand").mockReturnValue(true);
  return {
    execCommand,
    [Symbol.dispose]() {
      execCommand.mockRestore();
      Reflect.deleteProperty(navigator, "clipboard");
      if (original) Object.defineProperty(Navigator.prototype, "clipboard", original);
    },
  };
}

function widget(props: {
  readonly title?: string | null;
  readonly heightHint?: number | null;
  readonly seed?: LearnWidgetSeed;
}) {
  return (
    <SharedTooltipProvider>
      <MarkdownInteractiveHtmlCodeBlock
        code={PROBE_HTML}
        title={props.title ?? null}
        heightHint={props.heightHint ?? null}
        seed={props.seed}
      >
        <pre>
          <code>{PROBE_HTML}</code>
        </pre>
      </MarkdownInteractiveHtmlCodeBlock>
    </SharedTooltipProvider>
  );
}

describe("MarkdownInteractiveHtmlCodeBlock", () => {
  it("sandboxes the widget without same-origin access and blocks the network with a CSP", async () => {
    setTheme("light");
    await using _screen = await render(widget({ title: "Slider demo" }));

    const card = document.querySelector("[data-learn-interactive-html]")!;
    expect(card.hasAttribute("data-thread-find-ignore")).toBe(true);
    await expect.element(page.getByText("Slider demo")).toBeVisible();
    const iframe = frame();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("allow")).toBe("fullscreen");
    const srcDoc = iframe.getAttribute("srcdoc") ?? "";
    expect(srcDoc).toContain('http-equiv="Content-Security-Policy"');
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain('data-contain-scroll="true"');
    expect(srcDoc).toContain("color-scheme:light");
  });

  it("falls back to an Interactive title", async () => {
    await using _screen = await render(widget({}));
    await expect.element(page.getByText("Interactive", { exact: true })).toBeVisible();
  });

  it("follows a theme switch by message, without reloading the widget", async () => {
    setTheme("light");
    using recorder = recordProbes();
    await using _screen = await render(widget({}));
    const iframe = frame();
    const srcDoc = iframe.getAttribute("srcdoc");
    await expect.poll(recorder.boots).toBe(1);

    await act(() => setTheme("dark"));
    await expect
      .poll(() =>
        recorder.probes.some((entry) => entry.probe === "theme" && entry.theme === "dark"),
      )
      .toBe(true);
    expect(frame()).toBe(iframe);
    expect(iframe.getAttribute("srcdoc")).toBe(srcDoc);
    expect(recorder.boots()).toBe(1);
    setTheme("light");
  });

  it("resets the widget to a fresh frame", async () => {
    setTheme("light");
    using recorder = recordProbes();
    await using _screen = await render(widget({}));
    const iframe = frame();
    await expect.poll(recorder.boots).toBe(1);

    await userEvent.click(page.getByRole("button", { name: "Reset" }));
    await expect.poll(recorder.boots).toBe(2);
    expect(frame()).not.toBe(iframe);
  });

  it("shows the source and back, keeping the same live frame", async () => {
    await using _screen = await render(widget({}));
    const iframe = frame();

    await userEvent.click(page.getByRole("button", { name: "Show code" }));
    await expect.element(page.getByTestId("learn-interactive-html-source")).toBeVisible();
    expect(iframe.isConnected).toBe(true);
    expect(iframe.checkVisibility()).toBe(false);

    await userEvent.click(page.getByRole("button", { name: "Show interactive" }));
    await expect.element(page.getByTestId("learn-interactive-html-source")).not.toBeInTheDocument();
    expect(frame()).toBe(iframe);
    expect(iframe.checkVisibility()).toBe(true);
  });

  it("fits the inline frame to the page between 140 and 680px, starting at the author's height", async () => {
    await using screen = await render(widget({}));
    await resizePage(frame(), 5000);
    expect(frame().style.height).toBe("680px");
    await resizePage(frame(), 20);
    expect(frame().style.height).toBe("140px");
    await resizePage(frame(), 300);
    expect(frame().style.height).toBe("300px");

    // Messages from other windows never resize the frame.
    await act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            jsonrpc: "2.0",
            method: "ui/notifications/size-changed",
            params: { height: 600 },
          },
        }),
      );
    });
    expect(frame().style.height).toBe("300px");

    // The author's height is the floor; wrapped content taller than it still shows.
    await screen.rerender(widget({ heightHint: 420 }));
    await resizePage(frame(), 200);
    expect(frame().style.height).toBe("420px");
    await resizePage(frame(), 520);
    expect(frame().style.height).toBe("520px");
    await resizePage(frame(), 900);
    expect(frame().style.height).toBe("680px");
  });

  it("shows a thin scrollbar for a page taller than the frame's cap", async () => {
    await using _screen = await render(widget({}));
    expect(frame().srcdoc).toContain("<style>html{scrollbar-width:thin;");
  });

  it("replays an app view shortcut the focused page reports, and nothing else", async () => {
    await using _screen = await render(widget({}));
    const target = frame();
    const replayed: string[] = [];
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target === target) replayed.push(event.key);
    };
    const mac = isMacPlatform(navigator.platform);
    const report = (key: string, code: string, mod: boolean) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: target.contentWindow,
            data: {
              jsonrpc: "2.0",
              method: "heurel/notifications/keydown",
              params: {
                key,
                code,
                metaKey: mod && mac,
                ctrlKey: mod && !mac,
                shiftKey: false,
                altKey: false,
                repeat: false,
              },
            },
          }),
        );
      });
    window.addEventListener("keydown", onKeyDown);
    try {
      await userEvent.click(target);
      expect(document.activeElement).toBe(target);
      await report("q", "KeyQ", false);
      await report("b", "KeyB", true);
      expect(replayed).toEqual(["b"]);
    } finally {
      window.removeEventListener("keydown", onKeyDown);
    }
  });

  it("expands into a zoomable dialog", async () => {
    await using _screen = await render(widget({ title: "Slider demo" }));

    await userEvent.click(page.getByRole("button", { name: "Expand" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    const zoom = page.getByTestId("learn-interactive-html-zoom");
    const expandedFrame = zoom.element().querySelector("iframe")!;
    expect(expandedFrame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    await resizePage(expandedFrame, 5000);
    expect(expandedFrame.style.height).toBe("2000px");

    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    await expect
      .element(page.getByRole("button", { name: "Reset zoom" }))
      .toHaveTextContent("125%");
    expect((zoom.element() as HTMLElement).style.zoom).toBe("1.25");
    for (let step = 0; step < 3; step++) {
      await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    }
    await expect.element(page.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    await userEvent.click(page.getByRole("button", { name: "Reset zoom" }));
    for (let step = 0; step < 2; step++) {
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    }
    await expect.element(page.getByRole("button", { name: "Reset zoom" })).toHaveTextContent("50%");
    await expect.element(page.getByRole("button", { name: "Zoom out" })).toBeDisabled();

    await userEvent.click(page.getByRole("button", { name: "Close" }));
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("copies the raw HTML", async () => {
    using clipboard = withoutAsyncClipboard();
    await using _screen = await render(widget({}));

    await userEvent.click(page.getByRole("button", { name: "Copy code" }));
    await expect.element(page.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(clipboard.execCommand).toHaveBeenCalledWith("copy");
  });
});

const RESULT = {
  type: "heurel-learn:result",
  passed: true,
  summary: "All three rows balance.",
  criteria: [{ label: "Row totals match", passed: true }],
};

function learnWidget(confirm: LearnWidgetResultHandler) {
  return <LearnWidgetResultContext value={confirm}>{widget({})}</LearnWidgetResultContext>;
}

function resultChip() {
  return document.querySelector<HTMLElement>("[data-testid=learn-widget-result]");
}

async function postFromFrame(
  data: unknown,
  source: MessageEventSource | null = frame().contentWindow,
) {
  await act(() => {
    window.dispatchEvent(new MessageEvent("message", { source, data }));
  });
}

describe("MarkdownInteractiveHtmlCodeBlock Learn result bridge", () => {
  it("stages a focused widget's result and never records it until confirmed", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(learnWidget(confirm));
    await userEvent.click(frame());
    await postFromFrame(RESULT);

    const chip = page.getByTestId("learn-widget-result");
    await expect.element(chip).toBeVisible();
    await expect.element(chip.getByText("All three rows balance.")).toBeVisible();
    await expect.element(chip).toHaveAttribute("data-phase", "staged");
    expect(confirm).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Dismiss result" }));
    await expect.element(chip).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("records a confirmed result with widget provenance", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(learnWidget(confirm));
    await userEvent.click(frame());
    await postFromFrame(RESULT);

    await userEvent.click(page.getByRole("button", { name: "Record result" }));
    await expect.poll(() => confirm.mock.calls.length).toBe(1);
    expect(confirm).toHaveBeenCalledWith({
      passed: true,
      summary: "All three rows balance.",
      criteria: [{ label: "Row totals match", passed: true }],
      verifier: "widget",
    });
    await expect
      .element(page.getByTestId("learn-widget-result"))
      .toHaveAttribute("data-phase", "recorded");
  });

  it("keeps the result staged when recording fails", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => false);
    await using _screen = await render(learnWidget(confirm));
    await userEvent.click(frame());
    await postFromFrame({ ...RESULT, passed: false, summary: "Row 2 is off by 4." });

    await userEvent.click(page.getByRole("button", { name: "Record result" }));
    await expect.poll(() => confirm.mock.calls.length).toBe(1);
    const chip = page.getByTestId("learn-widget-result");
    await expect.element(chip).toHaveAttribute("data-phase", "staged");
    await expect.element(chip).toHaveAttribute("data-passed", "false");
  });

  it("ignores unfocused, inactive, foreign, malformed and oversized results", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(learnWidget(confirm));

    await postFromFrame(RESULT);
    expect(resultChip()).toBeNull();

    await userEvent.click(frame());
    await postFromFrame(RESULT, window);
    expect(resultChip()).toBeNull();

    const inactive = vi.spyOn(UserActivation.prototype, "isActive", "get").mockReturnValue(false);
    try {
      await postFromFrame(RESULT);
      expect(resultChip()).toBeNull();
    } finally {
      inactive.mockRestore();
    }

    await postFromFrame({ ...RESULT, passed: "yes" });
    await postFromFrame({ ...RESULT, summary: "   " });
    await postFromFrame({ ...RESULT, summary: "x".repeat(501) });
    await postFromFrame({ ...RESULT, type: "heurel-learn:results" });
    expect(resultChip()).toBeNull();

    // Each field is in bounds, but the whole message is over 2 KB.
    const criteria = Array.from({ length: 12 }, (_, index) => ({
      label: `Criterion ${index} ${"y".repeat(180)}`,
      passed: true,
    }));
    await postFromFrame({ ...RESULT, criteria });
    expect(resultChip()).toBeNull();

    await postFromFrame(RESULT);
    await expect.element(page.getByTestId("learn-widget-result")).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("never stages a result outside Learn", async () => {
    await using _screen = await render(widget({}));
    await userEvent.click(frame());
    await postFromFrame(RESULT);
    expect(resultChip()).toBeNull();
  });

  it("clears a staged result when the widget is reset", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(learnWidget(confirm));
    await userEvent.click(frame());
    await postFromFrame(RESULT);
    await expect.element(page.getByTestId("learn-widget-result")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByTestId("learn-widget-result")).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("reloads the expanded frame on Try again in the dialog", async () => {
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(learnWidget(confirm));
    await userEvent.click(page.getByRole("button", { name: "Expand" }));
    const dialog = page.getByRole("dialog");
    const expandedFrame = () =>
      page.getByTestId("learn-interactive-html-zoom").element().querySelector("iframe")!;
    const before = expandedFrame();
    await userEvent.click(before);
    await postFromFrame(RESULT, before.contentWindow);
    await expect.element(dialog.getByTestId("learn-widget-result")).toBeVisible();

    await userEvent.click(dialog.getByRole("button", { name: "Try again" }));
    await expect.element(dialog.getByTestId("learn-widget-result")).not.toBeInTheDocument();
    expect(expandedFrame()).not.toBe(before);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("posts the seed down after the page loads", async () => {
    const seeds: unknown[] = [];
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { probe?: unknown; seed?: unknown } | null;
      if (data?.probe === "seed") seeds.push(data.seed);
    };
    window.addEventListener("message", onMessage);
    try {
      await using _screen = await render(widget({ seed: { rows: 3, target: 120 } }));
      await expect.poll(() => seeds).toEqual([{ rows: 3, target: 120 }]);
    } finally {
      window.removeEventListener("message", onMessage);
    }
  });
});

describe("ChatMarkdown interactive HTML", () => {
  const text = [
    "```html-interactive",
    "<p>Widget</p>",
    "```",
    "",
    '```html live title="Live demo"',
    "<p>Second</p>",
    "```",
    "",
    "```html",
    "<p>Plain</p>",
    "```",
  ].join("\n");

  it("renders interactive fences as widgets only where allowed, and keeps plain html as code", async () => {
    await using screen = await render(<ChatMarkdown cwd={undefined} text={text} />);
    await expect.element(page.getByText("<p>Plain</p>")).toBeVisible();
    expect(document.querySelectorAll("[data-learn-interactive-html]")).toHaveLength(0);

    await screen.rerender(<ChatMarkdown cwd={undefined} text={text} allowInteractiveHtml />);
    await expect
      .poll(() => document.querySelectorAll("[data-learn-interactive-html]").length)
      .toBe(2);
    await expect.element(page.getByText("Live demo")).toBeVisible();
    await expect.element(page.getByText("<p>Plain</p>")).toBeVisible();
    expect(document.querySelector('[data-language="html"]')).not.toBeNull();
  });
});
