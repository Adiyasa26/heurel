import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

/** Whether `[start, end)` holds prose only: no code block, HTML, picture or formula, nor a part of a link. */
export function isMarkdownProseRange(markdown: string, start: number, end: number): boolean {
  const isProse = (node: Nodes): boolean => {
    const from = node.position?.start.offset ?? 0;
    const to = node.position?.end.offset ?? markdown.length;
    if (to <= start || from >= end) return true;
    switch (node.type) {
      case "code":
      case "definition":
      case "html":
      case "image":
      case "imageReference":
      case "inlineMath":
      case "math":
        return false;
      case "inlineCode":
      case "link":
      case "linkReference":
        if (from < start || to > end) return false;
        break;
    }
    return !("children" in node) || node.children.every(isProse);
  };
  return isProse(parser.parse(markdown));
}
