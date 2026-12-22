import { parseLearningTreeMarkdown, parseLearnTreeJson } from "@t3tools/shared/learnTree";
import { applyEdits, modify as modifyJson } from "jsonc-parser";
import { isMap, parseDocument } from "yaml";

const FRONTMATTER =
  /^(\uFEFF?)---[ \t]*(?:\r\n|\r|\n)(?:([\s\S]*?)(?:\r\n|\r|\n))??(---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/;

const NODE_LINK = /\[([^\]]+)\]\(\s*(?:\.\/)?nodes\/([^/)\s]+)(?:\/[^)\s]*)?\s*\)/;
const SLUG_TITLE = /^`?([a-z0-9]+(?:-[a-z0-9]+)*)`?\s*:\s*(.+)$/;

const isTreeItemHeading = (text: string) => NODE_LINK.test(text) || SLUG_TITLE.test(text);

/**
 * Updates `title` inside `course/tree.json` while keeping key order, indentation, EOL, and all
 * other fields intact. Returns `null` when `rawJson` is not a valid Learn tree JSON object.
 */
export function updateLearnTreeJsonTitle(rawJson: string, title: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (parseLearnTreeJson(parsed) === null) return null;
  const eol = rawJson.includes("\r\n") ? "\r\n" : "\n";
  const hasNewlines = rawJson.includes("\n");
  const indentMatch = /^([ \t]+)(?=")/m.exec(rawJson)?.[1];
  const insertSpaces = indentMatch === undefined ? true : !indentMatch.startsWith("\t");
  const tabSize = indentMatch === undefined ? 2 : insertSpaces ? indentMatch.length : 1;
  const edits = modifyJson(
    rawJson,
    ["title"],
    title,
    hasNewlines
      ? { formattingOptions: { tabSize, insertSpaces, eol }, getInsertionIndex: () => 0 }
      : { getInsertionIndex: () => 0 },
  );
  const next = applyEdits(rawJson, edits);
  try {
    if (parseLearnTreeJson(JSON.parse(next))?.title !== title) return null;
  } catch {
    return null;
  }
  return next;
}

/**
 * Updates the title of a legacy `course/LEARNING_TREE.md`, preserving frontmatter or heading
 * structure and all remaining content.
 */
export function updateLearningTreeMarkdownTitle(markdown: string, title: string): string {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const frontmatter = FRONTMATTER.exec(markdown);
  if (frontmatter !== null) {
    const bom = frontmatter[1] ?? "";
    const yamlSource = frontmatter[2] ?? "";
    const closing = frontmatter[3] ?? "---";
    const doc = parseDocument(yamlSource);
    if (doc.errors.length === 0 && (doc.contents === null || isMap(doc.contents))) {
      doc.set("title", title);
      const renderedYaml = doc
        .toString()
        .trimEnd()
        .replace(/\r\n|\r|\n/g, eol);
      const candidate = `${bom}---${eol}${renderedYaml}${eol}${closing}${markdown.slice(frontmatter[0].length)}`;
      if (parseLearningTreeMarkdown(candidate).title === title) return candidate;
    }
  } else {
    const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = bom ? markdown.slice(1) : markdown;
    const parts = body.split(/(\r\n|\r|\n)/);
    let inFence = false;
    for (let index = 0; index < parts.length; index += 2) {
      const line = parts[index] ?? "";
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const heading = /^(#\s+)(.+?)(\s*#*\s*)$/.exec(line);
      if (heading === null) continue;
      const text = (heading[2] ?? "").trim();
      if (isTreeItemHeading(text)) continue;
      const replaced = [...parts];
      replaced[index] = `${heading[1]}${title}`;
      const candidate = `${bom}${replaced.join("")}`;
      if (parseLearningTreeMarkdown(candidate).title === title) return candidate;
      break;
    }
  }
  const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rest = bom ? markdown.slice(1) : markdown;
  return `${bom}---${eol}title: ${JSON.stringify(title)}${eol}---${eol}${eol}${rest}`;
}
