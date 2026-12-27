import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const WINDOWS = [
  ["Google", "Chrome", "Application", "chrome.exe"],
  ["Microsoft", "Edge", "Application", "msedge.exe"],
  ["Chromium", "Application", "chrome.exe"],
];
const MAC = [
  ["Google Chrome.app", "Contents", "MacOS", "Google Chrome"],
  ["Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"],
  ["Chromium.app", "Contents", "MacOS", "Chromium"],
];
const LINUX = [
  "google-chrome-stable",
  "google-chrome",
  "microsoft-edge-stable",
  "microsoft-edge",
  "chromium",
  "chromium-browser",
];

/** A Chrome or Edge of this computer, at the places their installers use. Nothing is started. */
export const findBrowser = Effect.fn("findBrowser")(function* (host: {
  readonly platform: NodeJS.Platform;
  readonly environment: NodeJS.ProcessEnv;
  readonly home: string | undefined;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { environment, home, platform } = host;
  const under = (folders: ReadonlyArray<string | undefined>, places: string[][]) =>
    places.flatMap((place) =>
      folders.flatMap((folder) => (folder ? [path.join(folder, ...place)] : [])),
    );
  const candidates =
    platform === "win32"
      ? under(
          [
            environment.ProgramFiles,
            environment["ProgramFiles(x86)"],
            home && path.join(home, "AppData", "Local"),
          ],
          WINDOWS,
        )
      : platform === "darwin"
        ? under(["/Applications", home && path.join(home, "Applications")], MAC)
        : LINUX.map((name) => `/usr/bin/${name}`);
  for (const candidate of candidates) {
    const info = yield* fileSystem.stat(candidate).pipe(Effect.orElseSucceed(() => undefined));
    if (info?.type === "File") return candidate;
  }
  return undefined;
});
