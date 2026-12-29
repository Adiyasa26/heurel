import type { LearnTarget } from "@heurel/contracts/learn";
import { resolveLearnAppHandoff } from "./learnApps.ts";

const MAX_PRACTICE_URL_LENGTH = 2_048;

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const isPublicIpv4 = (host: string): boolean => {
  const match = IPV4_PATTERN.exec(host);
  if (!match) return false;
  const octets = match.slice(1, 5).map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false;
  return true;
};

const parseIpv6Groups = (raw: string): ReadonlyArray<number> | null => {
  const host = raw.toLowerCase();
  if (host.includes(".")) return null;
  const halves = host.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (part === "") return [];
    const segments = part.split(":");
    const values: number[] = [];
    for (const segment of segments) {
      if (!/^[0-9a-f]{1,4}$/.test(segment)) return null;
      values.push(Number.parseInt(segment, 16));
    }
    return values;
  };
  const left = parsePart(halves[0] ?? "");
  const right = halves.length === 2 ? parsePart(halves[1] ?? "") : [];
  if (left === null || right === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
};

/** Mirrors `publicAddress.ts`: global unicast 2000::/3 minus special-purpose allocations. */
const isPublicIpv6 = (host: string): boolean => {
  const groups = parseIpv6Groups(host);
  if (groups === null) return false;
  const [g0, g1] = groups as [number, number];
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && (g1 & 0xfe00) === 0x0000) return false;
  if (g0 === 0x2001 && g1 === 0x0db8) return false;
  if (g0 === 0x2002) return false;
  if (g0 === 0x3fff && (g1 & 0xf000) === 0x0000) return false;
  return true;
};

/**
 * Pure syntactic check for a learner-only practice URL (usable in web, desktop, and server).
 * Runtime requests still run DNS + IP checks via `publicAddress.ts` to block private DNS and rebinding.
 */
export function parseLearnPracticeUrl(raw: string | undefined): URL | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PRACTICE_URL_LENGTH) return undefined;
  const url = URL.parse(trimmed);
  if (url === null) return undefined;
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  const host = url.hostname
    .replace(/^\[(.*)\]$/, "$1")
    .toLowerCase()
    .replace(/\.+$/, "");
  if (host.length === 0) return undefined;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return undefined;
  }
  if (IPV4_PATTERN.test(host)) return isPublicIpv4(host) ? url : undefined;
  if (host.includes(":")) return isPublicIpv6(host) ? url : undefined;
  // Require a dotted public hostname so single-label local network hosts cannot pass.
  return host.includes(".") ? url : undefined;
}

export function isAllowedLearnPracticeUrlSyntax(raw: string | undefined): boolean {
  return parseLearnPracticeUrl(raw) !== undefined;
}

/**
 * Effective practice URL for a lesson: explicit lesson `practiceUrl`, then `target.practiceUrl`,
 * then the known web app handoff URL (`webNewFileUrl` or `webFilesUrl`) when public.
 */
export function resolveLearnPracticeUrl(input: {
  readonly practiceUrl?: string | undefined;
  readonly target?: LearnTarget | undefined;
  readonly targetApp?: string | undefined;
}): string | undefined {
  const direct =
    parseLearnPracticeUrl(input.practiceUrl) ?? parseLearnPracticeUrl(input.target?.practiceUrl);
  if (direct !== undefined) return direct.href;
  const handoff = resolveLearnAppHandoff({
    appId: input.target?.appId,
    appName: input.targetApp ?? input.target?.displayName,
  });
  const fallback =
    parseLearnPracticeUrl(handoff?.webNewFileUrl) ?? parseLearnPracticeUrl(handoff?.webFilesUrl);
  return fallback?.href;
}
