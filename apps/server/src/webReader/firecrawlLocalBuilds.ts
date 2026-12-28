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

/** Built by `.github/workflows/firecrawl-local.yml`. */
export const FIRECRAWL_LOCAL_BUILDS: Partial<Record<FirecrawlLocalPlatform, FirecrawlLocalBuild>> =
  {
    "windows-x64": {
      url: "https://github.com/Adiyasa26/heurel/releases/download/firecrawl-local-0.1.1/firecrawl-local-0.1.1-windows-x64.exe",
      size: 25_102_848,
      sha256: "d2f4c02c300d07387a2d0598b54b9f0d3bbbd8a80cdf64f8894c5deef1d6a424",
    },
    "macos-arm64": {
      url: "https://github.com/Adiyasa26/heurel/releases/download/firecrawl-local-0.1.1/firecrawl-local-0.1.1-macos-arm64",
      size: 19_774_352,
      sha256: "8cf1d70abd4c454defa8cd66dcf9bb8eb02797463b63827f7e3180d410c6a3b4",
    },
    "macos-x64": {
      url: "https://github.com/Adiyasa26/heurel/releases/download/firecrawl-local-0.1.1/firecrawl-local-0.1.1-macos-x64",
      size: 22_302_072,
      sha256: "07dc2500681ea0ae85a105b922a73e9cf77fe478c35231848a66bb0989b05465",
    },
    "linux-x64": {
      url: "https://github.com/Adiyasa26/heurel/releases/download/firecrawl-local-0.1.1/firecrawl-local-0.1.1-linux-x64",
      size: 23_882_768,
      sha256: "eb2cb13d362a9d0c65acb626844a9aa88602517ab637fe668d3a9067cba948c9",
    },
    "linux-arm64": {
      url: "https://github.com/Adiyasa26/heurel/releases/download/firecrawl-local-0.1.1/firecrawl-local-0.1.1-linux-arm64",
      size: 20_377_904,
      sha256: "af96eca5d921aae4263aee67583a5ace2eb8b5d1176e4e4267411dd10bd05088",
    },
  };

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
