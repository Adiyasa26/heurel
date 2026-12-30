import {
  LEARN_SLUG_PATTERN,
  type LearnJournalEntry,
  LearnJournalEntryKind,
} from "@heurel/contracts/learn";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { LEGACY_LEARN_JOURNAL_MARKER } from "./legacyNames.ts";

const ENTRY_MAX_CHARS = 2_000;
const JOURNAL_HEADER = "# Learning Journal";
const ENTRY_MARKER = new RegExp(
  String.raw`^<!--\s*(?:heurel-learn:entry|${LEGACY_LEARN_JOURNAL_MARKER})\s+([^>]*?)\s*-->[ \t]*$`,
);
const ENTRY_ATTR = /([a-zA-Z]+)="([^"]*)"/g;
const GENERATED_HEADING = /^##\s+(?:Mission|Handoff|Insight)(?:\s+·\s+[^\n]+)?$/;

const decodeKind = Schema.decodeUnknownOption(LearnJournalEntryKind);

const KIND_HEADING: Record<LearnJournalEntry["kind"], string> = {
  mission: "Mission",
  handoff: "Handoff",
  insight: "Insight",
};

const isValidSlug = (value: string | undefined): value is string =>
  value !== undefined && value.length > 0 && value.length <= 64 && LEARN_SLUG_PATTERN.test(value);

const sanitizeAttr = (value: string): string => value.replace(/["<>]/g, "").trim();

const sanitizeBody = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => (ENTRY_MARKER.test(line.trim()) ? line.replace("<!--", "\\<!--") : line))
    .join("\n")
    .trim();

const formatDateLabel = (iso: string): string => {
  const day = iso.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : iso;
};

/** Formats one journal entry as a human-editable Markdown section with its metadata comment. */
function formatLearnJournalEntry(entry: LearnJournalEntry): string {
  const attrs = [
    `id="${sanitizeAttr(entry.id)}"`,
    `kind="${entry.kind}"`,
    ...(entry.nodeSlug === undefined ? [] : [`node="${sanitizeAttr(entry.nodeSlug)}"`]),
    `createdAt="${sanitizeAttr(entry.createdAt)}"`,
  ];
  const headingParts = [
    KIND_HEADING[entry.kind],
    ...(entry.nodeSlug === undefined ? [] : [entry.nodeSlug]),
    formatDateLabel(entry.createdAt),
  ];
  return [
    `<!-- heurel-learn:entry ${attrs.join(" ")} -->`,
    `## ${headingParts.join(" · ")}`,
    sanitizeBody(entry.text),
  ].join("\n");
}

/** Formats all Soft Learning Journal entries into a plain, human-editable `.heurel-learn/journal.md`. */
export function formatLearnJournalMarkdown(entries: ReadonlyArray<LearnJournalEntry>): string {
  if (entries.length === 0) return `${JOURNAL_HEADER}\n`;
  return `${JOURNAL_HEADER}\n\n${entries.map(formatLearnJournalEntry).join("\n\n")}\n`;
}

interface JournalEntryMarker {
  readonly id: string;
  readonly kind: LearnJournalEntry["kind"];
  readonly nodeSlug?: string | undefined;
  readonly createdAt: string;
}

const readEntryMarker = (line: string): JournalEntryMarker | undefined => {
  const marker = ENTRY_MARKER.exec(line.trim());
  if (marker === null) return undefined;
  const attrs: Record<string, string> = {};
  for (const match of (marker[1] ?? "").matchAll(ENTRY_ATTR)) {
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) attrs[key] = value;
  }
  const id = attrs.id?.trim();
  const kind = Option.getOrUndefined(decodeKind(attrs.kind));
  const createdAt = attrs.createdAt?.trim();
  if (!id || kind === undefined || !createdAt || Number.isNaN(Date.parse(createdAt))) {
    return undefined;
  }
  const nodeSlug = isValidSlug(attrs.node) ? attrs.node : undefined;
  return { id: id.slice(0, 128), kind, ...(nodeSlug === undefined ? {} : { nodeSlug }), createdAt };
};

const splitJournalLines = (markdown: string): ReadonlyArray<string> =>
  markdown
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");

/**
 * Rewrites `.heurel-learn/journal.md` to hold `entries` while keeping what the learner wrote by hand:
 * the preamble, freeform notes, and kept entries stay verbatim; only removed entries' sections are
 * dropped, and new entries are appended.
 */
export function updateLearnJournalMarkdown(
  existing: string | undefined,
  entries: ReadonlyArray<LearnJournalEntry>,
): string {
  if (existing === undefined || existing.trim().length === 0) {
    return formatLearnJournalMarkdown(entries);
  }
  const keptIds = new Set(entries.map((entry) => entry.id));
  const removedIds = new Set(
    parseLearnJournalMarkdown(existing)
      .map((entry) => entry.id)
      .filter((id) => !keptIds.has(id)),
  );
  const sections: Array<{ readonly id: string | undefined; readonly lines: string[] }> = [
    { id: undefined, lines: [] },
  ];
  for (const line of splitJournalLines(existing)) {
    // A malformed marker ends the entry above it, as in the parser, so its notes stay freeform.
    if (ENTRY_MARKER.test(line.trim())) sections.push({ id: readEntryMarker(line)?.id, lines: [] });
    sections.at(-1)?.lines.push(line);
  }
  const presentIds = new Set(parseLearnJournalMarkdown(existing).map((entry) => entry.id));
  const addedEntries = entries.filter((entry) => !presentIds.has(entry.id));
  // An added entry also takes the place of a marker that was left with no text.
  const droppedIds = new Set([...removedIds, ...addedEntries.map((entry) => entry.id)]);
  const kept = sections
    .filter((section) => section.id === undefined || !droppedIds.has(section.id))
    .map((section) => section.lines.join("\n").trimEnd())
    .filter((text) => text.trim().length > 0);
  const added = addedEntries.map(formatLearnJournalEntry);
  const preambleBlank = sections[0]?.lines.join("\n").trim().length === 0;
  return `${[...(preambleBlank ? [JOURNAL_HEADER] : []), ...kept, ...added].join("\n\n")}\n`;
}

/**
 * Whether {@link parseLearnJournalMarkdown} returns all text of an entry. It does not when the text
 * is too long, or when a copy of the marker starts a second section. Removing the entry loses both.
 */
export const isLearnJournalEntryWhole = (markdown: string, entryId: string): boolean => {
  const sections = parseSections(markdown).filter(({ id }) => id === entryId);
  return sections.length <= 1 && sections.every(({ text }) => text.length <= ENTRY_MAX_CHARS);
};

/**
 * Parses `.heurel-learn/journal.md` into structured journal entries. Human edits to an entry's prose
 * are preserved; malformed markers or empty entries are skipped rather than failing the load.
 */
export function parseLearnJournalMarkdown(markdown: string): ReadonlyArray<LearnJournalEntry> {
  const seenIds = new Set<string>();
  return parseSections(markdown).flatMap((entry) => {
    if (seenIds.has(entry.id)) return [];
    seenIds.add(entry.id);
    return [{ ...entry, text: entry.text.slice(0, ENTRY_MAX_CHARS) }];
  });
}

function parseSections(markdown: string): ReadonlyArray<LearnJournalEntry> {
  const lines = splitJournalLines(markdown);
  const entries: LearnJournalEntry[] = [];

  let current: {
    readonly id: string;
    readonly kind: LearnJournalEntry["kind"];
    readonly nodeSlug?: string | undefined;
    readonly createdAt: string;
    readonly bodyLines: string[];
    sawHeading: boolean;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    const text = current.bodyLines.join("\n").trim();
    if (text.length > 0) {
      entries.push({
        id: current.id,
        kind: current.kind,
        text,
        ...(current.nodeSlug === undefined ? {} : { nodeSlug: current.nodeSlug }),
        createdAt: current.createdAt,
      });
    }
    current = null;
  };

  for (const line of lines) {
    if (ENTRY_MARKER.test(line.trim())) {
      flush();
      const marker = readEntryMarker(line);
      if (marker !== undefined) current = { ...marker, bodyLines: [], sawHeading: false };
      continue;
    }
    if (current === null) continue;
    if (!current.sawHeading && current.bodyLines.length === 0) {
      if (line.trim().length === 0) continue;
      if (GENERATED_HEADING.test(line.trim())) {
        current.sawHeading = true;
        continue;
      }
    }
    current.bodyLines.push(line);
  }
  flush();
  return entries;
}
