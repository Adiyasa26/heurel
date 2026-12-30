import type { LearnJournalEntry } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  formatLearnJournalMarkdown,
  isLearnJournalEntryWhole,
  parseLearnJournalMarkdown,
  updateLearnJournalMarkdown,
} from "./learnJournal.ts";
import { LEGACY_LEARN_JOURNAL_MARKER } from "./legacyNames.ts";

describe("learnJournal", () => {
  it("round-trips journal entries cleanly in human-editable markdown", () => {
    const entries = [
      {
        id: "journal-1",
        kind: "mission" as const,
        text: "Ship a type-safe billing state machine by Friday.",
        createdAt: "2026-12-07T09:00:00.000Z",
      },
      {
        id: "journal-2",
        kind: "insight" as const,
        nodeSlug: "type-narrowing",
        text: "Arrays are objects in JS, so check Array.isArray first.\nKeep narrowers exhaustive.",
        createdAt: "2026-12-07T09:30:00.000Z",
      },
    ];
    const markdown = formatLearnJournalMarkdown(entries);
    expect(markdown).toContain("# Learning Journal");
    expect(markdown).toContain("## Mission · 2026-12-07");
    expect(markdown).toContain("## Insight · type-narrowing · 2026-12-07");
    expect(parseLearnJournalMarkdown(markdown)).toEqual(entries);
  });

  it("preserves human edits and skips malformed markers or empty entries", () => {
    const edited = [
      "# Learning Journal",
      "",
      `<!-- ${LEGACY_LEARN_JOURNAL_MARKER} id="journal-1" kind="handoff" node="type-narrowing" createdAt="2026-12-07T10:00:00.000Z" -->`,
      "## Handoff · type-narrowing · 2026-12-07",
      "Learner edited this note directly in their editor.",
      "",
      '<!-- heurel-learn:entry id="bad" kind="unknown" createdAt="2026-12-07T10:00:00.000Z" -->',
      "Should be skipped.",
      "",
      '<!-- heurel-learn:entry id="empty" kind="insight" createdAt="2026-12-07T10:00:00.000Z" -->',
      "## Insight · 2026-12-07",
      "",
    ].join("\n");

    expect(parseLearnJournalMarkdown(edited)).toEqual([
      {
        id: "journal-1",
        kind: "handoff",
        nodeSlug: "type-narrowing",
        text: "Learner edited this note directly in their editor.",
        createdAt: "2026-12-07T10:00:00.000Z",
      },
    ]);
  });

  it("escapes spoofed entry markers inside entry text", () => {
    const markdown = formatLearnJournalMarkdown([
      {
        id: "journal-1",
        kind: "insight",
        text: 'Line one\n<!-- heurel-learn:entry id="spoof" kind="mission" createdAt="2026-12-07T00:00:00.000Z" -->\nLine two',
        createdAt: "2026-12-07T10:00:00.000Z",
      },
    ]);
    const parsed = parseLearnJournalMarkdown(markdown);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe("journal-1");
  });

  it("keeps freeform notes and kept entries verbatim when appending and removing entries", () => {
    const kept = {
      id: "journal-1",
      kind: "mission" as const,
      text: "Ship billing.",
      createdAt: "2026-12-07T09:00:00.000Z",
    };
    const added = {
      id: "journal-2",
      kind: "insight" as const,
      text: "Narrow arrays first.",
      createdAt: "2026-12-07T10:00:00.000Z",
    };
    const existing = [
      "# Learning Journal",
      "",
      "My preamble notes.",
      "",
      `<!-- heurel-learn:entry id="journal-1" kind="mission" createdAt="${kept.createdAt}" -->`,
      "## Mission · 2026-12-07",
      "Ship billing.",
      "",
      `<!-- heurel-learn:entry id="bad" kind="unknown" createdAt="${kept.createdAt}" -->`,
      "Scratch notes under a broken marker.",
      "",
    ].join("\n");

    const appended = updateLearnJournalMarkdown(existing, [kept, added]);
    expect(appended.startsWith(existing.trimEnd())).toBe(true);
    expect(parseLearnJournalMarkdown(appended)).toEqual([kept, added]);

    const removed = updateLearnJournalMarkdown(appended, [added]);
    expect(removed).toContain("My preamble notes.");
    expect(removed).toContain("Scratch notes under a broken marker.");
    expect(removed).not.toContain("Ship billing.");
    expect(parseLearnJournalMarkdown(removed)).toEqual([added]);
  });

  it("knows an entry with a copied marker is not whole, and fills a marker without text", () => {
    const entry: LearnJournalEntry = {
      id: "journal-1",
      kind: "insight",
      text: "First",
      createdAt: "2026-12-30T10:00:00.000Z",
    };
    const first = formatLearnJournalMarkdown([entry]);
    expect(isLearnJournalEntryWhole(first, entry.id)).toBe(true);
    const copied = `${first}\n${first.slice(first.indexOf("<!--")).replace("First", "Second")}`;
    expect(parseLearnJournalMarkdown(copied)).toHaveLength(1);
    expect(isLearnJournalEntryWhole(copied, entry.id)).toBe(false);

    const emptied = first.replace("First", "");
    expect(parseLearnJournalMarkdown(updateLearnJournalMarkdown(emptied, [entry]))).toEqual([
      entry,
    ]);
  });

  it("writes a fresh journal with its header and adds one above a blank preamble", () => {
    const entry = {
      id: "journal-1",
      kind: "mission" as const,
      text: "Ship billing.",
      createdAt: "2026-12-07T09:00:00.000Z",
    };
    const fresh = formatLearnJournalMarkdown([entry]);
    expect(updateLearnJournalMarkdown(undefined, [entry])).toBe(fresh);
    const headerless = fresh.replace("# Learning Journal\n\n", "");
    expect(updateLearnJournalMarkdown(headerless, [])).toBe("# Learning Journal\n");
  });
});
