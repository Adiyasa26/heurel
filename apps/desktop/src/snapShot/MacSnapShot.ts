// oxlint-disable effecttsgo/node-builtin-import -- This macOS platform boundary spawns native capture tools and reads their temporary output with Node.

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";

import * as Electron from "electron";
import { macCapturedWindow, type ActiveWindow } from "./ActiveWindow.ts";

const MAC_SCREEN_CAPTURE_PATH = "/usr/sbin/screencapture";
const MAC_SCREEN_CAPTURE_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type MacSnapShotSource = {
  readonly appIcon?: Electron.NativeImage;
  readonly name: string;
};

function macSnapShotArguments(windowId: number, outputPath: string): string[] {
  return ["-l", String(windowId), "-o", "-x", "-t", "png", outputPath];
}

function runMacSnapShot(windowId: number, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      MAC_SCREEN_CAPTURE_PATH,
      macSnapShotArguments(windowId, outputPath),
      { timeout: MAC_SCREEN_CAPTURE_TIMEOUT_MS },
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });
}

function runMacRegionSnapShot(region: Electron.Rectangle, outputPath: string): Promise<void> {
  const rect = `${Math.round(region.x)},${Math.round(region.y)},${Math.max(1, Math.round(region.width))},${Math.max(1, Math.round(region.height))}`;
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      MAC_SCREEN_CAPTURE_PATH,
      ["-R", rect, "-x", "-t", "png", outputPath],
      { timeout: MAC_SCREEN_CAPTURE_TIMEOUT_MS },
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });
}

/** Captures a desktop rectangle on macOS into a PNG buffer, removing the temp file afterward. */
export async function captureMacRegionSnapshot(
  region: Electron.Rectangle,
  outputPath: string,
): Promise<{ readonly width: number; readonly height: number; readonly png: Buffer }> {
  try {
    await runMacRegionSnapShot(region, outputPath);
    const png = await NodeFSP.readFile(outputPath);
    if (
      png.length < PNG_SIGNATURE.length ||
      !png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
    ) {
      throw new Error("macOS returned an invalid region snapshot.");
    }
    const image = Electron.nativeImage.createFromBuffer(png);
    if (image.isEmpty()) throw new Error("macOS returned an invalid region snapshot.");
    const { width, height } = image.getSize();
    return { width, height, png };
  } finally {
    await NodeFSP.rm(outputPath, { force: true }).catch(() => undefined);
  }
}

export async function captureMacWindowSnapshot(
  requested: ActiveWindow,
  outputPath: string,
  maxSize: Electron.Size,
): Promise<{
  readonly active: ActiveWindow;
  readonly source: MacSnapShotSource;
  readonly png: Buffer;
}> {
  await runMacSnapShot(requested.id, outputPath);
  const capturedPng = await NodeFSP.readFile(outputPath);
  if (
    capturedPng.length < PNG_SIGNATURE.length ||
    !capturedPng.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    throw new Error("macOS returned an invalid snapshot.");
  }
  const image = Electron.nativeImage.createFromBuffer(capturedPng);
  if (image.isEmpty()) throw new Error("macOS returned an invalid snapshot.");
  const size = image.getSize();
  const scaleFactorAt = (bounds: Electron.Rectangle) =>
    Electron.screen.getDisplayMatching(bounds).scaleFactor;
  const active = macCapturedWindow(requested, size, scaleFactorAt);
  const scale = Math.min(
    1 / scaleFactorAt(active.bounds),
    maxSize.width / size.width,
    maxSize.height / size.height,
    1,
  );
  const png =
    scale < 1
      ? image
          .resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
            quality: "best",
          })
          .toPNG()
      : capturedPng;
  if (png !== capturedPng) await NodeFSP.writeFile(outputPath, png);
  return {
    active,
    source: {
      name: active.title.trim() || active.owner.name.trim() || "Window",
    },
    png,
  };
}
