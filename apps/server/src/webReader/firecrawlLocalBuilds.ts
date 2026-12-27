export const FIRECRAWL_LOCAL_VERSION = "0.1.1";

export type FirecrawlLocalPlatform =
  | "windows-x64"
  | "macos-arm64"
  | "macos-x64"
  | "linux-x64"
  | "linux-arm64";

export interface FirecrawlLocalBuild {
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
}

/** Made by `.github/workflows/firecrawl-local.yml`. Empty until a person publishes its release. */
export const FIRECRAWL_LOCAL_BUILDS: Partial<Record<FirecrawlLocalPlatform, FirecrawlLocalBuild>> =
  {};

/** The glibc of the machine that makes the Linux builds. */
const OLDEST_GLIBC = [2, 35] as const;

export function firecrawlLocalPlatform(host: {
  readonly platform: NodeJS.Platform;
  readonly architecture: NodeJS.Architecture;
  readonly glibc: string | undefined;
}): FirecrawlLocalPlatform | undefined {
  const architecture = host.architecture === "arm64" || host.architecture === "x64";
  if (!architecture) return undefined;
  if (host.platform === "win32") return "windows-x64";
  if (host.platform === "darwin")
    return host.architecture === "arm64" ? "macos-arm64" : "macos-x64";
  if (host.platform !== "linux") return undefined;
  const [major = 0, minor = 0] = (host.glibc ?? "").split(".").map(Number);
  const isNewEnough =
    major > OLDEST_GLIBC[0] || (major === OLDEST_GLIBC[0] && minor >= OLDEST_GLIBC[1]);
  if (!isNewEnough) return undefined;
  return host.architecture === "arm64" ? "linux-arm64" : "linux-x64";
}
