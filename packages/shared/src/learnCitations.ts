import {
  LEARN_SLUG_PATTERN,
  LearnMaterialId,
  type LearnSelectionAnchor,
} from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";

import { isLearnBeatSeparator } from "./learnBeats.ts";

export const LEARN_CITATION_PROTOCOL = "heurel-learn";

/** A place in the course of the chat that links to it. */
export type LearnCitation =
  | { readonly kind: "lesson"; readonly slug: string; readonly passage?: number }
  | { readonly kind: "note"; readonly noteId: string }
  | { readonly kind: "source"; readonly sourceId: string; readonly page?: number };

const HREF = /^heurel-learn:\/\/(lesson|note|source)\/([\w.~%-]{1,800})(?:\?p=([1-9]\d{0,5}))?$/;
const isMaterialId = Schema.is(LearnMaterialId);

export function parseLearnCitationHref(href: string): LearnCitation | null {
  const match = HREF.exec(href);
  if (match === null) return null;
  const [, kind, id = "", at] = match;
  const place = at === undefined ? undefined : Number(at);
  if (kind === "lesson") {
    if (id.length > 64 || !LEARN_SLUG_PATTERN.test(id)) return null;
    return { kind, slug: id, ...(place === undefined ? {} : { passage: place }) };
  }
  if (kind === "source") {
    if (!isMaterialId(id)) return null;
    return { kind, sourceId: id, ...(place === undefined ? {} : { page: place }) };
  }
  if (place !== undefined) return null;
  try {
    return { kind: "note", noteId: decodeURIComponent(id) };
  } catch {
    return null;
  }
}

/** A learner can write any id in the journal file, and Markdown ends a link at its bracket. */
const encodeNoteId = (id: string) =>
  encodeURIComponent(id).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export function formatLearnCitationHref(citation: LearnCitation): string {
  const at = (place: number | undefined) => (place === undefined ? "" : `?p=${place}`);
  switch (citation.kind) {
    case "lesson":
      return `${LEARN_CITATION_PROTOCOL}://lesson/${citation.slug}${at(citation.passage)}`;
    case "note":
      return `${LEARN_CITATION_PROTOCOL}://note/${encodeNoteId(citation.noteId)}`;
    case "source":
      return `${LEARN_CITATION_PROTOCOL}://source/${citation.sourceId}${at(citation.page)}`;
  }
}

export interface LearnPassage {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly headingPath: string;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w-]*)/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*$/;
const NO_PROSE = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|<!--.*-->)$/;
/** Drawings and stages are instructions to the app, and the learner never sees their text. */
const HIDDEN_FENCE = /^(?:stage|learn-.*|mermaid|html)$/;

/**
 * The paragraphs, lists, tables and code of a lesson. Their order is the `p` of a citation, so the
 * search on the server and the jump in the app both count with this.
 */
export function learnPassages(material: string): ReadonlyArray<LearnPassage> {
  const passages: LearnPassage[] = [];
  const trail: Array<{ readonly level: number; readonly text: string }> = [];
  let block: { start: number; end: number } | undefined;
  let fence: { marker: string; hidden: boolean; start: number; end: number } | undefined;
  const add = ({ start, end }: { readonly start: number; readonly end: number }) => {
    const text = material.slice(start, end);
    if (text.trim() === "") return;
    const headingPath = trail.map((heading) => heading.text).join(" > ");
    passages.push({ text, start, end, headingPath });
  };
  const close = () => {
    if (block !== undefined) add(block);
    block = undefined;
  };
  let at = 0;
  for (const raw of material.split("\n")) {
    const start = at;
    at += raw.length + 1;
    const line = raw.replace(/\r$/, "");
    const end = start + line.length;
    const opened = FENCE.exec(line);
    if (fence !== undefined) {
      const closes = opened?.[1]?.startsWith(fence.marker) === true && line.trim() === opened[1];
      if (!closes) {
        fence.end = end;
        continue;
      }
      if (!fence.hidden) add(fence);
      fence = undefined;
      continue;
    }
    if (opened !== null) {
      close();
      const [, marker = "", language = ""] = opened;
      fence = { marker, hidden: HIDDEN_FENCE.test(language), start: at, end: at };
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      close();
      const [, { length: level } = "", text = ""] = heading;
      while ((trail.at(-1)?.level ?? 0) >= level) trail.pop();
      trail.push({ level, text });
      continue;
    }
    if (line.trim() === "" || isLearnBeatSeparator(line) || NO_PROSE.test(line.trim())) {
      close();
      continue;
    }
    block = { start: block?.start ?? start, end };
  }
  close();
  return passages;
}

/** The passage that a citation names, as an anchor that a lesson can show. */
export function learnPassageAnchor(
  material: string,
  passage: number,
): LearnSelectionAnchor | undefined {
  const found = learnPassages(material)[passage - 1];
  return found && { text: found.text, start: found.start, end: found.end, prefix: "", suffix: "" };
}
