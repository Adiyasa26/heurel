import type { ChatImageAttachment } from "@heurel/contracts/chatAttachment";
import type { DesktopBridge } from "@heurel/contracts/ipc";
import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { parseLearnLook } from "@heurel/shared/learnLook";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";

const state = vi.hoisted(() => ({
  attachments: [] as ReadonlyArray<unknown>,
  projectionLoaded: true,
  url: null as string | null,
}));

vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadProjection: (() =>
    state.projectionLoaded
      ? {
          projection: {
            messages: [{ role: "user", attachments: state.attachments }],
            turnItems: [],
          },
        }
      : null) as never,
}));
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: ((_environmentId: unknown, resource: unknown) =>
    resource === null
      ? { _tag: "Loading" }
      : state.url === null
        ? { _tag: "Failure" }
        : { _tag: "Success", url: state.url }) as never,
}));

import { LearnLookBeaconActions } from "./LearnLookBeaconActions";
import { LearnLookActionsContext, LearnLookCard, type LearnLookTarget } from "./LearnLookCard";

// 200×100, so the crop math has a known aspect.
const IMAGE_URL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='200' height='100'><rect width='200' height='100' fill='teal'/></svg>",
  );
const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("tutor") };

function snapAttachment(source?: ChatImageAttachment["source"]): ChatImageAttachment {
  return {
    type: "image",
    id: "snap-1" as ChatImageAttachment["id"],
    name: "snap.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 10,
    ...(source === undefined ? {} : { source }),
  };
}

const look = parseLearnLook(
  JSON.stringify({
    attachmentId: "snap-1",
    box: [0.4, 0.4, 0.5, 0.5],
    label: "Render",
    path: ["Render", "Render Image"],
    shortcut: "F12",
    rung: 3,
  }),
);

function reset(overrides: Partial<typeof state> = {}) {
  state.attachments = [snapAttachment()];
  state.projectionLoaded = true;
  state.url = IMAGE_URL;
  Object.assign(state, overrides);
}

describe("LearnLookCard", () => {
  it("shows the minimap, a zoomed crop, the breadcrumb, shortcut, and an Approximate badge", async () => {
    reset();
    await using screen = await render(<LearnLookCard look={look} threadRef={threadRef} />);

    const card = screen.getByTestId("learn-look-card");
    await expect.element(card).toHaveAttribute("data-precision", "approximate");
    await expect.element(screen.getByText("Approximate")).toBeVisible();
    await expect.element(screen.getByText("F12")).toBeVisible();
    await expect
      .element(screen.getByRole("list", { name: "Menu path" }))
      .toHaveTextContent("RenderRender ImageRender");
    await expect
      .element(screen.getByRole("img", { name: "Screenshot with Render outlined" }))
      .toBeVisible();

    const crop = screen.getByRole("img", { name: "Zoomed view of Render" });
    // The crop waits for the image's natural size, then zooms 2–3× around the box.
    await expect.poll(() => crop.element().style.backgroundSize).toBe("300% auto");
    expect(crop.element().style.backgroundImage).toContain("data:image/svg+xml");
  });

  it("snaps to the accessibility element and says Exact", async () => {
    reset({
      attachments: [
        snapAttachment({
          kind: "snap-shot",
          capturedAt: "2026-12-06T00:00:00.000Z",
          appName: "Blender",
          windowTitle: "scene.blend",
          accessibility: {
            format: "element-tree",
            coordinateSpace: "captured-image",
            imageSize: { width: 200, height: 100 },
            truncated: false,
            root: {
              role: "button",
              name: "render",
              bounds: { x: 20, y: 10, width: 20, height: 10 },
              children: [],
            },
          },
        }),
      ],
    });
    await using screen = await render(<LearnLookCard look={look} threadRef={threadRef} />);

    await expect
      .element(screen.getByTestId("learn-look-card"))
      .toHaveAttribute("data-precision", "exact");
    await expect.element(screen.getByText("Exact")).toBeVisible();
  });

  it("falls back cleanly when the attachment is not in the thread", async () => {
    reset({ attachments: [] });
    await using screen = await render(<LearnLookCard look={look} threadRef={threadRef} />);

    await expect
      .element(screen.getByText("The screenshot for this pointer is not available."))
      .toBeVisible();
    // The words still help without the picture.
    await expect.element(screen.getByText("F12")).toBeVisible();
    expect(screen.container.querySelector("img")).toBeNull();
  });

  it("falls back when the image cannot be resolved", async () => {
    reset({ url: null });
    await using screen = await render(<LearnLookCard look={look} threadRef={threadRef} />);

    await expect
      .element(screen.getByText("The screenshot for this pointer is not available."))
      .toBeVisible();
  });

  it("explains an invalid pointer instead of rendering a card", async () => {
    reset();
    await using screen = await render(<LearnLookCard look={null} threadRef={threadRef} />);

    await expect.element(screen.getByText("This pointer could not be shown.")).toBeVisible();
    expect(screen.container.querySelector("[data-testid='learn-look-card']")).toBeNull();
  });

  it("keeps the measured size when the image reports no natural size of its own", async () => {
    const sizeless =
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' width='0' height='0'><rect width='200' height='100' fill='teal'/></svg>",
      );
    reset({
      url: sizeless,
      attachments: [
        snapAttachment({
          kind: "snap-shot",
          capturedAt: "2026-12-06T00:00:00.000Z",
          appName: "Blender",
          windowTitle: "scene.blend",
          accessibility: {
            format: "element-tree",
            coordinateSpace: "captured-image",
            imageSize: { width: 200, height: 100 },
            truncated: false,
            root: { role: "window", name: "Blender", bounds: null, children: [] },
          },
        }),
      ],
    });
    const renderActions = vi.fn((_target: LearnLookTarget) => null);
    await using screen = await render(
      <LearnLookActionsContext value={renderActions}>
        <LearnLookCard look={look} threadRef={threadRef} />
      </LearnLookActionsContext>,
    );

    const image = screen.getByRole("img", { name: "Screenshot with Render outlined" });
    await expect.poll(() => (image.element() as HTMLImageElement).complete).toBe(true);
    expect((image.element() as HTMLImageElement).naturalWidth).toBe(0);
    const crop = screen.getByRole("img", { name: "Zoomed view of Render" });
    expect(crop.element().style.backgroundSize).toBe("300% auto");
    expect(renderActions).toHaveBeenLastCalledWith(
      expect.objectContaining({ imageSize: { width: 200, height: 100 } }),
    );
  });

  it("mounts host actions with the resolved box", async () => {
    reset();
    const renderActions = vi.fn(() => <button type="button">Show me where</button>);
    await using screen = await render(
      <LearnLookActionsContext value={renderActions}>
        <LearnLookCard look={look} threadRef={threadRef} />
      </LearnLookActionsContext>,
    );

    await expect.element(screen.getByRole("button", { name: "Show me where" })).toBeVisible();
    expect(renderActions).toHaveBeenLastCalledWith(
      expect.objectContaining({
        resolved: { box: [0.4, 0.4, 0.5, 0.5], precision: "approximate" },
      }),
    );
  });
});

describe("LearnLookBeaconActions", () => {
  const exactSource = (imageSize = { width: 200, height: 100 }): ChatImageAttachment["source"] => ({
    kind: "snap-shot",
    capturedAt: "2026-12-06T00:00:00.000Z",
    appName: "Blender",
    windowTitle: "scene.blend",
    accessibility: {
      format: "element-tree",
      coordinateSpace: "captured-image",
      imageSize,
      truncated: false,
      root: {
        role: "button",
        name: "render",
        bounds: { x: 20, y: 10, width: 20, height: 10 },
        children: [],
      },
    },
  });

  function withDesktopBridge(platform: string, shown = true) {
    const showBeacon = vi.fn(async () =>
      shown ? { shown: true } : { shown: false, reason: "minimized" as const },
    );
    window.desktopBridge = {
      getClientPlatform: () => platform,
      learnOverlay: { showBeacon },
    } as unknown as DesktopBridge;
    return {
      showBeacon,
      [Symbol.dispose]: () => {
        delete window.desktopBridge;
      },
    };
  }

  function lookAt(rung: number, label = "Render") {
    return parseLearnLook(
      JSON.stringify({ attachmentId: "snap-1", box: [0.4, 0.4, 0.5, 0.5], label, rung }),
    );
  }

  it("offers no Show me where without a desktop host that can measure the window", async () => {
    reset();
    await using screen = await render(
      <LearnLookBeaconActions autoFire>
        <LearnLookCard look={look} threadRef={threadRef} />
      </LearnLookBeaconActions>,
    );
    await expect.element(screen.getByTestId("learn-look-card")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Show me where");

    using _mac = withDesktopBridge("darwin");
    await using macScreen = await render(
      <LearnLookBeaconActions autoFire>
        <LearnLookCard look={look} threadRef={threadRef} />
      </LearnLookBeaconActions>,
    );
    await expect.element(macScreen.getByTestId("learn-look-card")).toBeVisible();
    expect(macScreen.container.textContent).not.toContain("Show me where");
  });

  it("flashes an approximate pointer only when asked, and says when it could not", async () => {
    reset();
    using bridge = withDesktopBridge("win32", false);
    await using screen = await render(
      <LearnLookBeaconActions autoFire>
        <LearnLookCard look={lookAt(4, "Approximate one")} threadRef={threadRef} />
      </LearnLookBeaconActions>,
    );

    const button = screen.getByRole("button", { name: "Show me where" });
    await expect.element(button).toBeEnabled();
    expect(bridge.showBeacon).not.toHaveBeenCalled();
    await button.click();
    expect(bridge.showBeacon).toHaveBeenCalledExactlyOnceWith({
      box: [0.4, 0.4, 0.5, 0.5],
      imageWidth: 200,
      imageHeight: 100,
    });
    await expect
      .element(screen.getByText("Bring the window into view, then try again."))
      .toBeVisible();
  });

  it("flashes an exact pointer at rung 3 by itself once, even across remounts", async () => {
    reset({ attachments: [snapAttachment(exactSource())] });
    using bridge = withDesktopBridge("win32");
    const card = (
      <LearnLookBeaconActions autoFire>
        <LearnLookCard look={lookAt(3)} threadRef={threadRef} />
      </LearnLookBeaconActions>
    );
    {
      // It arrives in a streaming reply; the finished reply then remounts it.
      await using screen = await render(
        <LearnLookBeaconActions autoFire>
          <LearnLookCard look={lookAt(3)} threadRef={threadRef} isStreaming />
        </LearnLookBeaconActions>,
      );
      await expect
        .element(screen.getByTestId("learn-look-card"))
        .toHaveAttribute("data-precision", "exact");
      await expect.poll(() => bridge.showBeacon.mock.calls.length).toBe(1);
      expect(bridge.showBeacon).toHaveBeenCalledWith({
        box: [0.1, 0.1, 0.2, 0.2],
        imageWidth: 200,
        imageHeight: 100,
      });
      await screen.rerender(card);
    }
    await using again = await render(card);
    await expect.element(again.getByRole("button", { name: "Show me where" })).toBeVisible();
    expect(bridge.showBeacon).toHaveBeenCalledOnce();
  });

  it("never flashes a pointer from scrollback that was already there when the thread opened", async () => {
    // Its own image size, so no earlier test has already flashed the same beacon.
    reset({ attachments: [snapAttachment(exactSource({ width: 600, height: 300 }))] });
    using bridge = withDesktopBridge("win32");
    await using screen = await render(
      <LearnLookBeaconActions autoFire>
        <LearnLookCard
          // Its own box, so no earlier test has seen this pointer stream in.
          look={parseLearnLook(
            JSON.stringify({
              attachmentId: "snap-1",
              box: [0.05, 0.05, 0.25, 0.25],
              label: "Render",
              rung: 4,
            }),
          )}
          threadRef={threadRef}
        />
      </LearnLookBeaconActions>,
    );
    await expect
      .element(screen.getByTestId("learn-look-card"))
      .toHaveAttribute("data-precision", "exact");
    await expect.element(screen.getByRole("button", { name: "Show me where" })).toBeEnabled();
    expect(bridge.showBeacon).not.toHaveBeenCalled();
  });

  it("never flashes an exact pointer below rung 3, nor where the host only shows the button", async () => {
    reset({ attachments: [snapAttachment(exactSource({ width: 400, height: 200 }))] });
    using bridge = withDesktopBridge("win32");
    await using screen = await render(
      <>
        <LearnLookBeaconActions autoFire>
          <LearnLookCard look={lookAt(2)} threadRef={threadRef} isStreaming />
        </LearnLookBeaconActions>
        <LearnLookBeaconActions autoFire={false}>
          <LearnLookCard look={lookAt(4, "Render")} threadRef={threadRef} />
        </LearnLookBeaconActions>
      </>,
    );
    await expect
      .element(screen.getByRole("button", { name: "Show me where" }).first())
      .toBeVisible();
    expect(bridge.showBeacon).not.toHaveBeenCalled();
  });
});
