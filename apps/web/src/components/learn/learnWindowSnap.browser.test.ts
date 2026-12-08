import { describe, expect, it, vi } from "vite-plus/test";

import { fakeTimers } from "../../../test/render";
import {
  fitLearnWindowSnapSize,
  LEARN_WINDOW_SNAP_MAX_EDGE,
  LEARN_WINDOW_SNAP_TIMEOUT_MS,
  snapBrowserWindow,
} from "./learnWindowSnap";

/** Creates a synthetic canvas-backed MediaStream with real decoded video frames at `width`x`height`. */
function createSyntheticCanvasStream(input: {
  readonly width: number;
  readonly height: number;
  readonly displaySurface?: string;
  readonly extraTrackCount?: number;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = input.width;
  canvas.height = input.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("2D canvas context unavailable");
  ctx.fillStyle = "#2b6cb0";
  ctx.fillRect(0, 0, input.width, input.height);
  ctx.fillStyle = "#f6ad55";
  ctx.fillRect(40, 40, Math.floor(input.width / 2), Math.floor(input.height / 2));

  const stream = canvas.captureStream(30);
  const [videoTrack] = stream.getVideoTracks();
  if (!videoTrack) throw new Error("Canvas stream produced no video track");
  const stopSpies = [vi.spyOn(videoTrack, "stop")];

  if (input.displaySurface !== undefined) {
    const originalSettings = videoTrack.getSettings.bind(videoTrack);
    vi.spyOn(videoTrack, "getSettings").mockImplementation(
      () =>
        ({
          ...originalSettings(),
          displaySurface: input.displaySurface,
        }) as MediaTrackSettings,
    );
  }

  const extraTracks: MediaStreamTrack[] = [];
  for (let i = 0; i < (input.extraTrackCount ?? 0); i += 1) {
    const stop = vi.fn();
    const fakeTrack = {
      kind: "audio",
      stop,
      getSettings: () => ({}),
    } as unknown as MediaStreamTrack;
    extraTracks.push(fakeTrack);
    stopSpies.push(stop);
  }

  if (extraTracks.length > 0) {
    const realGetTracks = stream.getTracks.bind(stream);
    vi.spyOn(stream, "getTracks").mockImplementation(() => [...realGetTracks(), ...extraTracks]);
  }

  return { stream, stopSpies };
}

function createStubTrack(displaySurface?: string) {
  const stop = vi.fn();
  const track = {
    kind: "video",
    stop,
    getSettings: () =>
      (displaySurface === undefined ? {} : { displaySurface }) as MediaTrackSettings,
  } as unknown as MediaStreamTrack;
  return { track, stop };
}

function createStubStream(tracks: ReadonlyArray<MediaStreamTrack>): MediaStream {
  const stream = new MediaStream();
  vi.spyOn(stream, "getTracks").mockReturnValue([...tracks]);
  vi.spyOn(stream, "getVideoTracks").mockReturnValue(
    tracks.filter((track) => track.kind === "video"),
  );
  return stream;
}

function spyCreatedVideos(onCreate?: (video: HTMLVideoElement) => void) {
  const videos: HTMLVideoElement[] = [];
  const originalCreateElement = document.createElement.bind(document);
  const spy = vi.spyOn(document, "createElement").mockImplementation(((
    tagName: string,
    options?: ElementCreationOptions,
  ) => {
    const element = originalCreateElement(tagName, options);
    if (tagName.toLowerCase() === "video") {
      const video = element as HTMLVideoElement;
      videos.push(video);
      onCreate?.(video);
    }
    return element;
  }) as typeof document.createElement);
  return {
    videos,
    [Symbol.dispose]: () => spy.mockRestore(),
  };
}

function stubGetDisplayMedia(impl: (options?: DisplayMediaStreamOptions) => Promise<MediaStream>) {
  const spy = vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockImplementation(impl);
  return {
    spy,
    [Symbol.dispose]: () => spy.mockRestore(),
  };
}

describe("fitLearnWindowSnapSize", () => {
  it("caps the long edge at 1600 px while preserving aspect ratio and never upscaling", () => {
    expect(fitLearnWindowSnapSize(3200, 1800)).toEqual({ width: 1600, height: 900 });
    expect(fitLearnWindowSnapSize(1200, 2400)).toEqual({ width: 800, height: 1600 });
    expect(fitLearnWindowSnapSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitLearnWindowSnapSize(0, 600)).toEqual({ width: 0, height: 0 });
  });
});

describe("snapBrowserWindow", () => {
  // W2 + W3 (success path)
  it("captures a frame resized to <= 1600 px JPEG q80 with honest dimensions and stops every track", async () => {
    const { stream, stopSpies } = createSyntheticCanvasStream({
      width: 3200,
      height: 1800,
      displaySurface: "window",
      extraTrackCount: 1,
    });
    using created = spyCreatedVideos();
    using _media = stubGetDisplayMedia(async () => stream);

    const result = await snapBrowserWindow();
    expect(result.kind).toBe("captured");
    if (result.kind !== "captured") throw new Error("Expected captured result");

    expect(result.mimeType).toBe("image/jpeg");
    expect(result.file.type).toBe("image/jpeg");
    expect(result.dataUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(result.imageSize).toEqual({ width: LEARN_WINDOW_SNAP_MAX_EDGE, height: 900 });
    expect(result.displaySurface).toBe("window");
    expect(result.isMonitorSurface).toBe(false);

    // Honest dimensions: the actual encoded JPEG decodes to the reported imageSize.
    const bitmap = await createImageBitmap(result.file);
    try {
      expect({ width: bitmap.width, height: bitmap.height }).toEqual(result.imageSize);
    } finally {
      bitmap.close();
    }

    // W3: every track is stopped and video.srcObject is cleared.
    expect(stopSpies).toHaveLength(2);
    for (const stop of stopSpies) {
      expect(stop).toHaveBeenCalledTimes(1);
    }
    expect(created.videos).toHaveLength(1);
    expect(created.videos[0]?.muted).toBe(true);
    expect(created.videos[0]?.playsInline).toBe(true);
    expect(created.videos[0]?.autoplay).toBe(true);
    expect(created.videos[0]?.srcObject).toBeNull();
  });

  // W3'
  it("calls CaptureController.setFocusBehavior('no-focus-change') strictly before getDisplayMedia", async () => {
    const callOrder: string[] = [];
    let constructedController: unknown = null;
    class FakeCaptureController {
      constructor() {
        constructedController = this;
      }
      setFocusBehavior(behavior: string) {
        callOrder.push(`setFocusBehavior:${behavior}`);
      }
    }

    const originalController = Reflect.get(globalThis, "CaptureController");
    Reflect.set(globalThis, "CaptureController", FakeCaptureController);
    using _restoreController = {
      [Symbol.dispose]: () => Reflect.set(globalThis, "CaptureController", originalController),
    };

    const { stream } = createSyntheticCanvasStream({
      width: 640,
      height: 480,
      displaySurface: "window",
    });
    let receivedOptions: Record<string, unknown> | undefined;
    using _media = stubGetDisplayMedia(async (options) => {
      callOrder.push("getDisplayMedia");
      receivedOptions = options as Record<string, unknown> | undefined;
      return stream;
    });

    const result = await snapBrowserWindow();
    expect(result.kind).toBe("captured");
    expect(callOrder).toEqual(["setFocusBehavior:no-focus-change", "getDisplayMedia"]);
    expect(receivedOptions?.controller).toBe(constructedController);
  });

  // W4
  it("handles user cancellation (NotAllowedError and AbortError) silently", async () => {
    for (const name of ["NotAllowedError", "AbortError"] as const) {
      using _media = stubGetDisplayMedia(async () => {
        throw new DOMException("User dismissed picker", name);
      });
      const result = await snapBrowserWindow();
      expect(result).toEqual({ kind: "cancelled" });
    }
  });

  // W3 (frame error path)
  it("stops every track and clears video.srcObject when the video stream errors", async () => {
    const primary = createStubTrack("window");
    const secondary = createStubTrack();
    const stream = createStubStream([primary.track, secondary.track]);

    using created = spyCreatedVideos((video) => {
      vi.spyOn(video, "play").mockImplementation(() => {
        queueMicrotask(() => video.dispatchEvent(new Event("error")));
        return Promise.resolve();
      });
    });
    using _media = stubGetDisplayMedia(async () => stream);

    const result = await snapBrowserWindow();
    expect(result.kind).toBe("error");
    expect(primary.stop).toHaveBeenCalledTimes(1);
    expect(secondary.stop).toHaveBeenCalledTimes(1);
    expect(created.videos[0]?.srcObject).toBeNull();
  });

  // W5 (loadeddata + rAF fallback when requestVideoFrameCallback is absent)
  it("falls back to loadeddata + videoWidth > 0 + requestAnimationFrame when rVFC is absent", async () => {
    const { stream, stopSpies } = createSyntheticCanvasStream({
      width: 800,
      height: 600,
      displaySurface: "window",
    });
    using rafSpy = vi.spyOn(window, "requestAnimationFrame");
    using created = spyCreatedVideos((video) => {
      Object.defineProperty(video, "requestVideoFrameCallback", {
        value: undefined,
        configurable: true,
      });
    });
    using _media = stubGetDisplayMedia(async () => stream);

    const result = await snapBrowserWindow();
    expect(result.kind).toBe("captured");
    if (result.kind !== "captured") throw new Error("Expected captured result");
    expect(result.imageSize).toEqual({ width: 800, height: 600 });
    expect(rafSpy).toHaveBeenCalled();
    expect(stopSpies[0]).toHaveBeenCalledTimes(1);
    expect(created.videos[0]?.srcObject).toBeNull();
  });

  // W5 + W3 (2,000 ms timeout cap & full cleanup)
  it("times out after 2,000 ms when no frame arrives, stopping every track and clearing timers", async () => {
    using _timers = fakeTimers();

    const primary = createStubTrack("window");
    const secondary = createStubTrack();
    const stream = createStubStream([primary.track, secondary.track]);
    const cancelRvfc = vi.fn();

    using created = spyCreatedVideos((video) => {
      Object.defineProperty(video, "requestVideoFrameCallback", {
        value: () => 42,
        configurable: true,
      });
      Object.defineProperty(video, "cancelVideoFrameCallback", {
        value: cancelRvfc,
        configurable: true,
      });
      vi.spyOn(video, "play").mockResolvedValue(undefined);
    });
    using _media = stubGetDisplayMedia(async () => stream);

    const pending = snapBrowserWindow();
    await vi.advanceTimersByTimeAsync(LEARN_WINDOW_SNAP_TIMEOUT_MS);
    const result = await pending;

    expect(result.kind).toBe("error");
    expect(cancelRvfc).toHaveBeenCalledWith(42);
    expect(primary.stop).toHaveBeenCalledTimes(1);
    expect(secondary.stop).toHaveBeenCalledTimes(1);
    expect(created.videos[0]?.srcObject).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  // W7
  it("reports isMonitorSurface=true when track.getSettings().displaySurface is 'monitor'", async () => {
    const { stream, stopSpies } = createSyntheticCanvasStream({
      width: 1920,
      height: 1080,
      displaySurface: "monitor",
    });
    using _media = stubGetDisplayMedia(async () => stream);

    const result = await snapBrowserWindow();
    expect(result.kind).toBe("captured");
    if (result.kind !== "captured") throw new Error("Expected captured result");
    expect(result.displaySurface).toBe("monitor");
    expect(result.isMonitorSurface).toBe(true);
    expect(result.imageSize).toEqual({ width: 1600, height: 900 });
    expect(stopSpies[0]).toHaveBeenCalledTimes(1);
  });
});
