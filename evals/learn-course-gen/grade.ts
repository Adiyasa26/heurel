// An eval grader running directly against generated course workspaces on disk.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, heurel/no-global-process-runtime -- The grader reads generated course workspaces on disk and bounds verifier commands outside an Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  LEARN_SLUG_PATTERN,
  LearnLegacyNodeKind,
  LearnNodeKind,
  LearnNodeRole,
} from "@heurel/contracts/learn";
import {
  collectLearnGlossaryTerms,
  parseLearnGlossary,
  resolveLearnGlossaryTerm,
} from "@heurel/shared/learnBeats";
import { compileLearnCourseBlueprint } from "@heurel/shared/learnCompiler";
import {
  type LearnNodeSource,
  normalizeLearnNodeKind,
  parseLearnNodeMarkdown,
  readVisualPrimitives,
} from "@heurel/shared/learnTree";
import { fromYaml } from "@heurel/shared/schemaYaml";
import * as Schema from "effect/Schema";

import {
  buildSanitizedCheckEnv,
  parseSafeCheckArgv,
} from "../../apps/server/src/learn/LearnVerifierRunner.ts";
import type { LearnCourseGenCase } from "./cases.ts";

export type LearnCourseDimensionId =
  | "schema-and-parser"
  | "dag-and-graph"
  | "node-variety-and-pacing"
  | "formatting-and-visual-craft"
  | "pedagogy-and-domain"
  | "interactive-quiz"
  | "verifier-and-hygiene"
  | "learn-v3-mechanics";

export interface LearnCourseEvalCheck {
  readonly name: string;
  readonly passed: boolean;
  readonly points: number;
  readonly maxPoints: number;
  readonly detail?: string | undefined;
}

export interface LearnCourseEvalDimension {
  readonly id: LearnCourseDimensionId;
  readonly name: string;
  readonly score: number;
  readonly maxScore: number;
  readonly checks: ReadonlyArray<LearnCourseEvalCheck>;
}

export interface LearnCourseEvalStats {
  readonly nodeCount: number;
  readonly clusterCount: number;
  readonly kindCounts: Readonly<Record<string, number>>;
  readonly distinctKinds: number;
  readonly articleMedianWords: number;
  readonly mermaidDiagramCount: number;
  readonly validMermaidCount: number;
  readonly dataFigureCount: number;
  readonly peleAvailable: boolean;
  readonly gfmAlertCount: number;
  readonly detailsBlockCount: number;
  readonly quizNodeCount: number;
  readonly totalQuizQuestions: number;
  readonly exerciseCount: number;
  readonly shellCheckCount: number;
  readonly dryRunChecksPassed: number;
  readonly dryRunChecksTotal: number;
  readonly learningTasteWords: number;
}

export interface LearnCourseEvalResult {
  readonly caseId: string;
  readonly model: string;
  readonly courseRoot: string;
  readonly totalScore: number;
  readonly maxScore: 100;
  readonly passed: boolean;
  readonly dimensions: ReadonlyArray<LearnCourseEvalDimension>;
  readonly criticalFailures: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly stats: LearnCourseEvalStats;
}

export interface GradeGeneratedCourseOptions {
  readonly dryRunChecks?: boolean | undefined;
  readonly model?: string | undefined;
  readonly checkTimeoutMs?: number | undefined;
}

const ALLOWED_CLUSTER_COLORS = new Set([
  "blue",
  "amber",
  "emerald",
  "violet",
  "rose",
  "cyan",
  "orange",
  "teal",
]);

const isCanonicalNodeKind = Schema.is(LearnNodeKind);
const isLegacyNodeKind = Schema.is(LearnLegacyNodeKind);
const isNodeRole = Schema.is(LearnNodeRole);
const CANONICAL_NODE_KINDS: ReadonlyArray<LearnNodeKind> = ["article", "quiz", "hands-on"];
const ARTICLE_MAX_WORDS = 420;
const NODE_TITLE_MAX_CHARS = 32;
const COMPOUND_TITLE_REGEX = /\band\b|&/i;
const ALLOWED_VERIFIER_KINDS = new Set(["shell", "visual-uia", "file", "hybrid"]);
const ALLOWED_QUIZ_QUESTION_KINDS = new Set(["single-choice", "multi-choice", "short-answer"]);

const FRONTMATTER_REGEX =
  /^\uFEFF?---[ \t]*(?:\r\n|\r|\n)(?:([\s\S]*?)(?:\r\n|\r|\n))??(?:---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/;

const BOX_DRAWING_REGEX = /[┌│└─┐┘├┤┬┴┼╔║╚═╗╝╠╣╦╩╬]/;
const GFM_ALERT_REGEX = /^>\s*\[!(WARNING|IMPORTANT|TIP|NOTE|CAUTION)\]/;
const PLAIN_TRAP_BLOCKQUOTE_REGEX = /^>\s*\*\*[^*\n]+:\*\*/;
const MERMAID_HTML_TAG_REGEX = /<\/?(?:br|b|i|strong|em|span|div|p|font)\b[^>]*>/i;
const MERMAID_HEX_COLOR_REGEX =
  /(?:fill|stroke|color)\s*:\s*#[0-9a-f]{3,8}\b|\bstyle\s+\S+[^;\n]*#[0-9a-f]{3,8}\b/i;
const NEXT_FOOTER_REGEX = /^\s*(?:\*\*)?Next(?:\*\*)?\s*:\s*\[/i;
const YOUR_TASK_HEADING_REGEX = /^##\s+Your task\b/i;
const BROKEN_DOC_URL_REGEX = /\bdoc\.[a-z0-9-]+(?:\.[a-z0-9-]+)*/i;
const PREMATURE_MISCONCEPTION_REGEX = /(?:^|\r?\n)\s*misconception:\s*\S+/i;
const CRASH_OUTPUT_PATTERNS = [
  /\bENOENT\b/,
  /Cannot find module/i,
  /\bERR_MODULE_NOT_FOUND\b/,
  /\bSyntaxError:/,
  /\bReferenceError:/,
  /\bModuleNotFoundError:/,
  /Traceback \(most recent call last\):/,
  /is not recognized as an internal or external command/i,
  /command not found/i,
  /No such file or directory/i,
  /\bUnhandled(?:Promise)?Rejection\b/i,
];

const decodeYamlUnknown = Schema.decodeUnknownSync(fromYaml(Schema.Unknown));

interface PeleModule {
  readonly parse: (text: string) => unknown;
}

let cachedPelePromise: Promise<PeleModule | null> | undefined;

async function loadPele(): Promise<PeleModule | null> {
  if (cachedPelePromise !== undefined) return cachedPelePromise;
  cachedPelePromise = (async () => {
    const candidates = [
      NodePath.resolve(import.meta.dirname, "../../apps/web/node_modules/pele/dist/pele.js"),
      NodePath.resolve(import.meta.dirname, "../../node_modules/pele/dist/pele.js"),
    ];
    for (const candidate of candidates) {
      if (!NodeFS.existsSync(candidate)) continue;
      try {
        const mod: unknown = await import(NodeURL.pathToFileURL(candidate).href);
        if (
          typeof mod === "object" &&
          mod !== null &&
          typeof (mod as { parse?: unknown }).parse === "function"
        ) {
          return mod as PeleModule;
        }
      } catch {
        // Fall through to graceful static validation when pele cannot load in this runtime.
      }
    }
    return null;
  })();
  return cachedPelePromise;
}

interface ParsedCluster {
  readonly id: string;
  readonly label?: string | undefined;
  readonly color?: string | undefined;
}

interface ParsedTreeNode {
  readonly slug: string;
  readonly title?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: string | undefined;
  readonly kind?: string | undefined;
  readonly landmark: boolean;
  readonly cluster?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: string | undefined;
}

interface ParsedStep {
  readonly id?: string | undefined;
  readonly title: string;
  readonly detail?: string | undefined;
}

interface ParsedCheck {
  readonly command: string;
  readonly cwd?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly misconceptionRulesCount: number;
}

interface ParsedTwinRep {
  readonly prompt: string;
  readonly conceptTag?: string | undefined;
  readonly check?: ParsedCheck | undefined;
}

interface ParsedMaterialNode {
  readonly slug: string;
  readonly treeNode: ParsedTreeNode;
  readonly materialPath: string;
  readonly exists: boolean;
  readonly rawMarkdown: string;
  readonly frontmatter: Record<string, unknown> | null;
  readonly frontmatterError?: string | undefined;
  readonly body: string;
  readonly hasH1: boolean;
  readonly title: string;
  /** The kind as written; legacy kinds read through `normalizeLearnNodeKind`. */
  readonly authoredKind?: string | undefined;
  readonly kind: LearnNodeKind;
  readonly role: string;
  readonly landmark: boolean;
  readonly hasCheck: boolean;
  readonly h2Count: number;
  readonly cluster?: string | undefined;
  readonly prerequisites: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<ParsedStep>;
  readonly hints: ReadonlyArray<string>;
  readonly twinRep?: ParsedTwinRep | undefined;
  readonly exercise?: string | undefined;
  readonly check?: ParsedCheck | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: string | undefined;
  readonly quiz?: Record<string, unknown> | undefined;
  readonly cognitiveType?: string | undefined;
  readonly summary?: string | undefined;
  readonly cue?: string | undefined;
  readonly wordCount: number;
}

interface CodeFence {
  readonly lang: string;
  readonly info: string;
  readonly content: string;
}

function readAuthoredKind(value: string | undefined) {
  return isCanonicalNodeKind(value) || isLegacyNodeKind(value) ? value : undefined;
}

function roundScore(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isValidSlug(value: string, maxLength = 64): boolean {
  return value.length > 0 && value.length <= maxLength && LEARN_SLUG_PATTERN.test(value);
}

/** A mention of the node alone is insufficient. Require a filled row in the authoring form. */
function readExperiencePlan(learningTaste: string): ReadonlySet<string> {
  const heading = /^#{2,3}\s+Experience plan\b.*$/im.exec(learningTaste);
  if (heading === null) return new Set();
  const rest = learningTaste.slice(heading.index + heading[0].length);
  const end = rest.search(/^#{1,3}\s/m);
  const section = (end === -1 ? rest : rest.slice(0, end)).toLowerCase();
  const planned = new Set<string>();
  for (const line of section.split("\n")) {
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.replaceAll("`", "").trim());
    // Authors annotate the slug: "log-report (capstone, v3)", "event-finder · design v4".
    const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])/.exec(cells[0] ?? "")?.[0];
    if (!slug || slug === "node" || cells.length !== 6) continue;
    if (cells.every((cell) => /[\p{L}\p{N}]/u.test(cell) && !/^(?:todo|tbd|n\/a)$/i.test(cell)))
      planned.add(slug);
  }
  return planned;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (cleaned.length === 0) return 0;
  return cleaned.split(/\s+/).filter((token) => token.length > 0).length;
}

function median(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = NodePath.resolve(rootDir);
  const resolvedTarget = NodePath.resolve(targetPath);
  const rel = NodePath.relative(resolvedRoot, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
}

function isInsideOrEqualRoot(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = NodePath.resolve(rootDir);
  const resolvedTarget = NodePath.resolve(targetPath);
  const rel = NodePath.relative(resolvedRoot, resolvedTarget);
  return rel === "" || (!rel.startsWith("..") && !NodePath.isAbsolute(rel));
}

function splitStrictFrontmatter(markdown: string): {
  readonly data: Record<string, unknown> | null;
  readonly body: string;
  readonly error?: string | undefined;
} {
  const normalized = markdown.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---")) {
    return {
      data: null,
      body: normalized,
      error: "Missing leading YAML frontmatter block (`---`).",
    };
  }
  const match = FRONTMATTER_REGEX.exec(markdown);
  if (match === null) {
    return {
      data: null,
      body: normalized,
      error: "Unterminated YAML frontmatter block (missing closing `---`).",
    };
  }
  const yamlSource = match[1] ?? "";
  const body = markdown.slice(match[0].length).replace(/^(?:\r\n|\r|\n)+/, "");
  if (yamlSource.trim().length === 0) {
    return { data: null, body, error: "YAML frontmatter block is empty." };
  }
  try {
    const parsed: unknown = decodeYamlUnknown(yamlSource);
    if (!isRecord(parsed)) {
      return { data: null, body, error: "YAML frontmatter must decode to a mapping object." };
    }
    return { data: parsed, body };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { data: null, body, error: `YAML frontmatter parse error: ${message}` };
  }
}

function parseStepsFromUnknown(value: unknown): ReadonlyArray<ParsedStep> {
  if (!Array.isArray(value)) return [];
  const steps: ParsedStep[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0) {
      steps.push({ title: item.trim() });
    } else if (isRecord(item)) {
      const title = asNonEmptyString(item.title);
      if (title !== undefined) {
        steps.push({
          id: asNonEmptyString(item.id),
          title,
          detail: asNonEmptyString(item.detail),
        });
      }
    }
  }
  return steps;
}

function parseCheckFromUnknown(value: unknown): ParsedCheck | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return { command: value.trim(), misconceptionRulesCount: 0 };
  }
  if (!isRecord(value)) return undefined;
  const command = asNonEmptyString(value.command);
  if (command === undefined) return undefined;
  const misconceptionRulesCount = Array.isArray(value.misconceptionRules)
    ? value.misconceptionRules.filter(
        (rule) =>
          isRecord(rule) &&
          asNonEmptyString(rule.pattern) !== undefined &&
          asNonEmptyString(rule.tag) !== undefined &&
          asNonEmptyString(rule.feedback) !== undefined,
      ).length
    : 0;
  return {
    command,
    cwd: asNonEmptyString(value.cwd),
    timeoutMs: typeof value.timeoutMs === "number" ? value.timeoutMs : undefined,
    misconceptionRulesCount,
  };
}

function parseTwinRepFromUnknown(value: unknown): ParsedTwinRep | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return { prompt: value.trim() };
  }
  if (!isRecord(value)) return undefined;
  const prompt = asNonEmptyString(value.prompt);
  if (prompt === undefined) return undefined;
  return {
    prompt,
    conceptTag: asNonEmptyString(value.conceptTag),
    check: parseCheckFromUnknown(value.check),
  };
}

function parseStringArray(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0) {
      result.push(item.trim());
    }
  }
  return result;
}

function extractFencesAndOutsideLines(markdown: string): {
  readonly fences: ReadonlyArray<CodeFence>;
  readonly outsideLines: ReadonlyArray<string>;
} {
  const lines = markdown.split(/\r\n|\r|\n/);
  const fences: CodeFence[] = [];
  const outsideLines: string[] = [];
  let inFence = false;
  let fenceMarker = "";
  let fenceInfo = "";
  let fenceBuffer: string[] = [];

  for (const line of lines) {
    if (!inFence) {
      const open = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (open !== null) {
        inFence = true;
        fenceMarker = open[1] ?? "```";
        fenceInfo = (open[2] ?? "").trim();
        fenceBuffer = [];
        continue;
      }
      outsideLines.push(line);
    } else {
      const closeChar = fenceMarker[0] ?? "`";
      const closeRegex = new RegExp(`^\\s*${closeChar}{${fenceMarker.length},}[ \\t]*$`);
      if (closeRegex.test(line)) {
        const lang = fenceInfo.split(/\s+/)[0]?.toLowerCase() ?? "";
        fences.push({ lang, info: fenceInfo, content: fenceBuffer.join("\n") });
        inFence = false;
        fenceMarker = "";
        fenceInfo = "";
        fenceBuffer = [];
      } else {
        fenceBuffer.push(line);
      }
    }
  }
  if (inFence) {
    const lang = fenceInfo.split(/\s+/)[0]?.toLowerCase() ?? "";
    fences.push({ lang, info: fenceInfo, content: fenceBuffer.join("\n") });
  }
  return { fences, outsideLines };
}

function findUnquotedMermaidLabelProblems(diagram: string): ReadonlyArray<string> {
  const problems: string[] = [];
  const lines = diagram.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (
      trimmed.length === 0 ||
      trimmed.startsWith("%%") ||
      /^(?:flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram|subgraph|end|direction|classDef|style|linkStyle|click|participant|actor)\b/i.test(
        trimmed,
      )
    ) {
      continue;
    }

    // Scan nodeId[...] labels while ignoring double-bracket, cylinder, parallelogram, and quoted labels.
    for (let idx = 0; idx < rawLine.length; idx += 1) {
      if (rawLine[idx] !== "[") continue;
      const prev = rawLine[idx - 1] ?? "";
      if (!/[A-Za-z0-9_]/.test(prev)) continue;
      const next = rawLine[idx + 1] ?? "";
      if (next === "[" || next === "(" || next === "/" || next === "\\" || next === '"') {
        continue;
      }
      // Find matching end before edge arrow / separator / EOL.
      let end = idx + 1;
      let depth = 1;
      let lastClose = -1;
      while (end < rawLine.length) {
        const ch = rawLine[end];
        if (ch === "[") {
          depth += 1;
        } else if (ch === "]") {
          lastClose = end;
          depth -= 1;
          if (depth === 0) break;
        }
        // Stop scanning if we hit an edge arrow after seeing a closing bracket.
        if (
          lastClose !== -1 &&
          (rawLine.slice(end, end + 3) === "-->" ||
            rawLine.slice(end, end + 3) === "---" ||
            rawLine.slice(end, end + 3) === "==>")
        ) {
          break;
        }
        end += 1;
      }
      if (lastClose === -1) continue;
      const inner = rawLine.slice(idx + 1, lastClose);
      if (/[&()[\]]/.test(inner)) {
        problems.push(
          `Line ${i + 1}: unquoted special character inside node label [${inner.slice(0, 40)}]`,
        );
      }
      idx = lastClose;
    }
  }
  return problems;
}

function validateMermaidDiagram(
  diagram: string,
  pele: PeleModule | null,
): { readonly valid: boolean; readonly issues: ReadonlyArray<string> } {
  const issues: string[] = [];
  const trimmed = diagram.trim();
  if (trimmed.length === 0) {
    return { valid: false, issues: ["Empty Mermaid diagram."] };
  }
  if (MERMAID_HTML_TAG_REGEX.test(trimmed)) {
    issues.push("Contains HTML tag (e.g. <br/> or <b>) inside Mermaid diagram.");
  }
  if (MERMAID_HEX_COLOR_REGEX.test(trimmed)) {
    issues.push("Contains hardcoded hex color fill/stroke in Mermaid diagram.");
  }
  issues.push(...findUnquotedMermaidLabelProblems(trimmed));

  if (pele !== null) {
    try {
      pele.parse(trimmed);
    } catch (error) {
      const msg = error instanceof Error ? error.message.split(/\r?\n/)[0] : String(error);
      issues.push(`pele parse error: ${msg}`);
    }
  } else {
    const firstNonComment = trimmed
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("%%"));
    if (
      firstNonComment === undefined ||
      !/^(?:flowchart|graph|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|mindmap|timeline|xychart-beta|quadrantChart|pie|gitGraph)\b/.test(
        firstNonComment,
      )
    ) {
      issues.push("Missing recognized Mermaid diagram header.");
    }
  }

  return { valid: issues.length === 0, issues };
}

function findBareUrls(line: string): ReadonlyArray<string> {
  // Remove inline code spans and markdown links/autolinks before looking for bare URLs.
  const stripped = line
    .replace(/`[^`]*`/g, " ")
    .replace(/\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/<https?:\/\/[^>\s]+>/g, " ");
  const matches = stripped.match(/\bhttps?:\/\/[^\s)>"']+/g) ?? [];
  const brokenDoc = stripped.match(BROKEN_DOC_URL_REGEX) ?? [];
  return [...matches, ...brokenDoc];
}

function checkDetailsBlocks(outsideLines: ReadonlyArray<string>): {
  readonly count: number;
  readonly balanced: boolean;
} {
  const text = outsideLines.join("\n").replace(/`[^`]*`/g, "");
  const openDetails = (text.match(/<details\b[^>]*>/gi) ?? []).length;
  const closeDetails = (text.match(/<\/details>/gi) ?? []).length;
  const openSummary = (text.match(/<summary\b[^>]*>/gi) ?? []).length;
  const closeSummary = (text.match(/<\/summary>/gi) ?? []).length;
  const balanced = openDetails === closeDetails && openSummary === closeSummary;
  const wellFormedMatches = text.match(
    /<details\b[^>]*>[\s\S]*?<summary\b[^>]*>[\s\S]*?<\/summary>[\s\S]*?<\/details>/gi,
  );
  return {
    count: wellFormedMatches?.length ?? 0,
    balanced,
  };
}

function countMathBlocks(outsideLines: ReadonlyArray<string>): {
  readonly blockCount: number;
  readonly balanced: boolean;
} {
  let delimiterCount = 0;
  let inlineDisplayCount = 0;
  for (const line of outsideLines) {
    const withoutCode = line.replace(/`[^`]*`/g, "");
    const trimmed = withoutCode.trim();
    if (trimmed === "$$") {
      delimiterCount += 1;
      continue;
    }
    const inlineMatches = withoutCode.match(/\$\$[^$]+\$\$/g);
    if (inlineMatches !== null) {
      inlineDisplayCount += inlineMatches.length;
    } else if (withoutCode.includes("$$")) {
      const count = (withoutCode.match(/\$\$/g) ?? []).length;
      delimiterCount += count;
    }
  }
  return {
    blockCount: Math.floor(delimiterCount / 2) + inlineDisplayCount,
    balanced: delimiterCount % 2 === 0,
  };
}

function tokenizeShellCommand(command: string): ReadonlyArray<string> {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? "";
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

const PATH_EXT_REGEX =
  /\.(?:mjs|cjs|js|ts|mts|py|sh|ps1|bat|cmd|json|csv|tsv|xlsx|xlsm|ods|blend|fig|svg|txt|md|sql|yaml|yml)$/i;

/**
 * `go -C dir run ./x` and `go run -C dir ./x` run in `dir`, so the command's other paths resolve
 * from there. A trailing `/...` is Go's "every package below", not a file.
 */
function splitGoChangeDir(tokens: ReadonlyArray<string>): {
  readonly dir: string | undefined;
  readonly tokens: ReadonlyArray<string>;
} {
  if (!/^go(?:\.exe)?$/i.test(tokens[0] ?? "")) return { dir: undefined, tokens };
  const paths = tokens.map((token) => token.replace(/\/\.\.\.$/, ""));
  const at = paths.findIndex((token, index) => index <= 2 && /^--?C(?:=|$)/.test(token));
  if (at === -1) return { dir: undefined, tokens: paths };
  const flag = paths[at] ?? "";
  const inline = flag.includes("=");
  return {
    dir: inline ? flag.slice(flag.indexOf("=") + 1) : paths[at + 1],
    tokens: paths.toSpliced(at, inline ? 1 : 2),
  };
}

function extractReferencedCommandFiles(tokens: ReadonlyArray<string>): ReadonlyArray<string> {
  const refs: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? "";
    if (i === 0 && !token.includes("/") && !token.includes("\\") && !PATH_EXT_REGEX.test(token)) {
      continue;
    }
    if (
      token.startsWith("-") ||
      token.startsWith("http://") ||
      token.startsWith("https://") ||
      token === "&&" ||
      token === "||" ||
      token === ";" ||
      token === "|"
    ) {
      continue;
    }
    if (token.includes("/") || token.includes("\\") || PATH_EXT_REGEX.test(token)) {
      refs.push(token);
    }
  }
  return refs;
}

interface SubprocessRunResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly output: string;
  readonly spawnError?: string | undefined;
}

const WINDOWS_SHIM_UNSAFE = /["%^!]/;

/**
 * Runs a check the way the app does: one allowlisted program with parsed arguments, no shell, and
 * an environment holding only PATH, locale, and a scratch home, never the grader's own secrets.
 */
function runCommandBounded(
  command: string,
  cwd: string,
  timeoutMs: number,
): Promise<SubprocessRunResult> {
  const parsed = parseSafeCheckArgv(command);
  if (!parsed.ok) {
    return Promise.resolve({
      exitCode: null,
      timedOut: false,
      output: "",
      spawnError: `check command refused (${parsed.reason}): ${command}`,
    });
  }
  const [executable, ...args] = parsed.argv;
  // Windows starts npx/pnpm/tsc shims only through cmd.exe, so their line is rebuilt from argv.
  const viaShell =
    process.platform === "win32" &&
    !/^node(?:\.exe)?$/i.test(executable) &&
    !/\.exe$/i.test(executable);
  if (viaShell && args.some((arg) => WINDOWS_SHIM_UNSAFE.test(arg))) {
    return Promise.resolve({
      exitCode: null,
      timedOut: false,
      output: "",
      spawnError: `check arguments cannot pass through cmd.exe safely: ${command}`,
    });
  }
  const tempHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-learn-eval-check-"));
  const env = buildSanitizedCheckEnv(tempHome, process.env, process.platform);
  const removeHome = () => NodeFS.rmSync(tempHome, { recursive: true, force: true });
  return new Promise<SubprocessRunResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const quote = (arg: string) => (/[\s"]/.test(arg) || arg.length === 0 ? `"${arg}"` : arg);
    const child = viaShell
      ? NodeChildProcess.spawn([executable, ...args].map(quote).join(" "), {
          cwd,
          env,
          shell: true,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        })
      : NodeChildProcess.spawn(executable, args, {
          cwd,
          env,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 32_000) stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 32_000) stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: null,
        timedOut,
        output: `${stdout}\n${stderr}`.trim(),
        spawnError: error.message,
      });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code,
        timedOut,
        output: `${stdout}\n${stderr}`.trim(),
      });
    });
  }).finally(removeHome);
}

function detectCycles(
  slugs: ReadonlyArray<string>,
  prereqsBySlug: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyArray<ReadonlyArray<string>> {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: Array<ReadonlyArray<string>> = [];

  const dfs = (slug: string) => {
    color.set(slug, 1);
    stack.push(slug);
    for (const dep of prereqsBySlug.get(slug) ?? []) {
      if (!prereqsBySlug.has(dep)) continue;
      const depColor = color.get(dep) ?? 0;
      if (depColor === 1) {
        const startIndex = stack.indexOf(dep);
        if (startIndex !== -1) {
          cycles.push([...stack.slice(startIndex), dep]);
        }
      } else if (depColor === 0) {
        dfs(dep);
      }
    }
    stack.pop();
    color.set(slug, 2);
  };

  for (const slug of slugs) {
    if ((color.get(slug) ?? 0) === 0) {
      dfs(slug);
    }
  }
  return cycles;
}

function collectAncestors(
  startSlug: string,
  prereqsBySlug: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlySet<string> {
  const visited = new Set<string>();
  const stack = [...(prereqsBySlug.get(startSlug) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || current === startSlug || visited.has(current)) continue;
    visited.add(current);
    for (const next of prereqsBySlug.get(current) ?? []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return visited;
}

function jaccardSimilarity(a: string, b: string): number {
  const wordsA = new Set(
    a
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
  const wordsB = new Set(
    b
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let intersection = 0;
  for (const word of wordsA) {
    if (wordsB.has(word)) intersection += 1;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function makeDimension(
  id: LearnCourseDimensionId,
  name: string,
  maxScore: number,
  checks: ReadonlyArray<LearnCourseEvalCheck>,
): LearnCourseEvalDimension {
  const rawSum = checks.reduce((sum, item) => sum + item.points, 0);
  return {
    id,
    name,
    score: roundScore(clamp(rawSum, 0, maxScore)),
    maxScore,
    checks,
  };
}

export async function gradeGeneratedCourse(
  courseRoot: string,
  evalCase: LearnCourseGenCase,
  options?: GradeGeneratedCourseOptions,
): Promise<LearnCourseEvalResult> {
  const resolvedRoot = NodePath.resolve(courseRoot);
  const model = options?.model ?? "unknown";
  const dryRunChecks = options?.dryRunChecks === true;
  const checkTimeoutMs = Math.min(options?.checkTimeoutMs ?? 10_000, 10_000);

  const criticalFailures: string[] = [];
  const warnings: string[] = [];

  const agentsMdPath = NodePath.join(resolvedRoot, "AGENTS.md");
  const hasAgentsMd = NodeFS.existsSync(agentsMdPath);

  if (hasAgentsMd) {
    criticalFailures.push("Workspace hygiene violated: AGENTS.md was created in course root.");
  }

  const learningTastePath = NodePath.join(resolvedRoot, "course", "LEARNING_TASTE.md");
  let learningTasteText = "";
  let learningTasteWords = 0;
  let learningTasteMatchedKeywords: string[] = [];
  const hasLearningTaste = NodeFS.existsSync(learningTastePath);
  if (!hasLearningTaste) {
    criticalFailures.push("Missing required file: course/LEARNING_TASTE.md.");
  } else {
    learningTasteText = NodeFS.readFileSync(learningTastePath, "utf8");
    learningTasteWords = countWords(learningTasteText);
    const lowerTaste = learningTasteText.toLowerCase();
    learningTasteMatchedKeywords = evalCase.domainKeywords.filter((kw) =>
      lowerTaste.includes(kw.toLowerCase()),
    );
  }

  const treeJsonPath = NodePath.join(resolvedRoot, "course", "tree.json");
  let treeRaw: Record<string, unknown> | null = null;
  let treeParseError: string | undefined;
  if (!NodeFS.existsSync(treeJsonPath)) {
    treeParseError = "Missing course/tree.json.";
    criticalFailures.push(treeParseError);
  } else {
    try {
      const parsed: unknown = JSON.parse(NodeFS.readFileSync(treeJsonPath, "utf8"));
      if (isRecord(parsed)) {
        treeRaw = parsed;
      } else {
        treeParseError = "course/tree.json must be a JSON object.";
        criticalFailures.push(treeParseError);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      treeParseError = `course/tree.json JSON parse error: ${msg}`;
      criticalFailures.push(treeParseError);
    }
  }

  const treeId = treeRaw ? asNonEmptyString(treeRaw.id) : undefined;
  const treeTitle = treeRaw ? asNonEmptyString(treeRaw.title) : undefined;
  const treeGoal = treeRaw ? asNonEmptyString(treeRaw.goal) : undefined;
  const treeRecommendedGoal = treeRaw ? asNonEmptyString(treeRaw.recommendedGoal) : undefined;
  const treeTargetApp = treeRaw ? asNonEmptyString(treeRaw.targetApp) : undefined;
  const treeVerifierKind = treeRaw ? asNonEmptyString(treeRaw.verifierKind) : undefined;

  const clusters: ParsedCluster[] = [];
  const invalidClusterIssues: string[] = [];
  const clusterIds = new Set<string>();
  if (treeRaw && Array.isArray(treeRaw.clusters)) {
    for (const item of treeRaw.clusters) {
      if (!isRecord(item)) {
        invalidClusterIssues.push("Non-object entry in tree.json clusters.");
        continue;
      }
      const id = asNonEmptyString(item.id);
      const color = asNonEmptyString(item.color);
      const label = asNonEmptyString(item.label) ?? asNonEmptyString(item.title);
      if (id === undefined || !isValidSlug(id)) {
        invalidClusterIssues.push(`Invalid cluster id: ${String(item.id)}`);
        continue;
      }
      if (clusterIds.has(id)) {
        invalidClusterIssues.push(`Duplicate cluster id: ${id}`);
        continue;
      }
      if (color === undefined || !ALLOWED_CLUSTER_COLORS.has(color)) {
        invalidClusterIssues.push(`Cluster "${id}" has disallowed color "${String(item.color)}".`);
      }
      clusterIds.add(id);
      clusters.push({ id, label, color });
    }
  } else if (treeRaw !== null) {
    invalidClusterIssues.push("tree.json is missing a clusters array.");
  }

  const treeNodes: ParsedTreeNode[] = [];
  const seenTreeSlugs = new Set<string>();
  const invalidTreeNodeSlugs: string[] = [];
  const visitTreeNodes = (rawNodes: ReadonlyArray<unknown>, inheritedParent?: string) => {
    for (const rawNode of rawNodes) {
      if (!isRecord(rawNode)) continue;
      const slug = asNonEmptyString(rawNode.slug);
      if (slug === undefined || !isValidSlug(slug)) {
        invalidTreeNodeSlugs.push(String(rawNode.slug));
        continue;
      }
      if (seenTreeSlugs.has(slug)) {
        warnings.push(`Duplicate node slug in tree.json: ${slug}`);
        continue;
      }
      seenTreeSlugs.add(slug);
      const explicitPrereqs = parseStringArray(rawNode.prerequisites);
      const prerequisites =
        explicitPrereqs !== undefined
          ? explicitPrereqs
          : inheritedParent !== undefined
            ? [inheritedParent]
            : undefined;
      treeNodes.push({
        slug,
        title: asNonEmptyString(rawNode.title),
        prerequisites,
        role: asNonEmptyString(rawNode.role),
        kind: asNonEmptyString(rawNode.kind),
        landmark: rawNode.landmark === true,
        cluster: asNonEmptyString(rawNode.cluster),
        targetApp: asNonEmptyString(rawNode.targetApp),
        verifierKind: asNonEmptyString(rawNode.verifierKind),
      });
      if (Array.isArray(rawNode.children)) {
        visitTreeNodes(rawNode.children, slug);
      }
    }
  };
  if (treeRaw && Array.isArray(treeRaw.nodes)) {
    visitTreeNodes(treeRaw.nodes);
  } else if (treeRaw !== null) {
    criticalFailures.push("course/tree.json is missing a valid nodes array.");
  }
  if (invalidTreeNodeSlugs.length > 0) {
    criticalFailures.push(
      `course/tree.json contains invalid node slugs: ${invalidTreeNodeSlugs.join(", ")}`,
    );
  }

  // Load each node's material.md with strict frontmatter validation.
  const nodes: ParsedMaterialNode[] = [];
  for (const treeNode of treeNodes) {
    const materialPath = NodePath.join(
      resolvedRoot,
      "course",
      "nodes",
      treeNode.slug,
      "material.md",
    );
    if (!NodeFS.existsSync(materialPath)) {
      criticalFailures.push(`Missing material.md for node "${treeNode.slug}".`);
      nodes.push({
        slug: treeNode.slug,
        treeNode,
        materialPath,
        exists: false,
        rawMarkdown: "",
        frontmatter: null,
        frontmatterError: "File does not exist.",
        body: "",
        hasH1: false,
        title: treeNode.title ?? treeNode.slug,
        authoredKind: treeNode.kind,
        kind: normalizeLearnNodeKind({
          kind: readAuthoredKind(treeNode.kind),
          hasPractice: false,
          hasQuiz: false,
        }).kind,
        role: treeNode.role ?? "core",
        landmark: treeNode.landmark,
        hasCheck: false,
        h2Count: 0,
        cluster: treeNode.cluster,
        prerequisites: treeNode.prerequisites ?? [],
        steps: [],
        hints: [],
        targetApp: treeNode.targetApp,
        verifierKind: treeNode.verifierKind,
        wordCount: 0,
      });
      continue;
    }

    const rawMarkdown = NodeFS.readFileSync(materialPath, "utf8");
    const split = splitStrictFrontmatter(rawMarkdown);
    if (split.error !== undefined || split.data === null) {
      criticalFailures.push(
        `Invalid YAML frontmatter in course/nodes/${treeNode.slug}/material.md: ${split.error ?? "unknown error"}`,
      );
    }

    const fm = split.data ?? {};
    const { outsideLines } = extractFencesAndOutsideLines(split.body);
    const hasH1 = outsideLines.some((line) => /^#\s+\S/.test(line.trim()));

    const fmKind = asNonEmptyString(fm.kind);
    const authoredKind = fmKind ?? treeNode.kind;
    if (fmKind !== undefined && treeNode.kind !== undefined && fmKind !== treeNode.kind) {
      warnings.push(
        `Node "${treeNode.slug}" kind mismatch: tree.json="${treeNode.kind}" vs frontmatter="${fmKind}".`,
      );
    }
    const knownKind = readAuthoredKind(authoredKind);
    if (authoredKind !== undefined && knownKind === undefined) {
      warnings.push(`Node "${treeNode.slug}" has unknown kind "${authoredKind}".`);
    } else if (knownKind !== undefined && isLegacyNodeKind(knownKind)) {
      warnings.push(
        `Node "${treeNode.slug}" uses legacy kind "${knownKind}"; write article, quiz, or hands-on.`,
      );
    }

    const fmRole = asNonEmptyString(fm.role) ?? treeNode.role;
    const fmCluster = asNonEmptyString(fm.cluster);
    const cluster = treeNode.cluster ?? fmCluster;

    const fmPrereqs = parseStringArray(fm.prerequisites);
    const prerequisites = treeNode.prerequisites ?? fmPrereqs ?? [];

    const steps = parseStepsFromUnknown(fm.steps);
    const hints = parseStringArray(fm.hints) ?? [];
    const twinRep = parseTwinRepFromUnknown(fm.twinRep);
    const exercise = asNonEmptyString(fm.exercise);
    const check = parseCheckFromUnknown(fm.check);
    const targetApp = asNonEmptyString(fm.targetApp) ?? treeNode.targetApp;
    const verifierKind = asNonEmptyString(fm.verifierKind) ?? treeNode.verifierKind;
    const quiz = isRecord(fm.quiz) ? fm.quiz : undefined;
    const hasCheck =
      check !== undefined || fm.fileCheck !== undefined || fm.visualCheck !== undefined;
    const normalized = normalizeLearnNodeKind({
      kind: knownKind,
      role: isNodeRole(fmRole) ? fmRole : undefined,
      landmark: fm.landmark === true || treeNode.landmark === true ? true : undefined,
      hasPractice: hasCheck || exercise !== undefined || fm.handsOn === true,
      hasQuiz: quiz !== undefined,
    });
    const role = normalized.role ?? fmRole ?? "core";

    nodes.push({
      slug: treeNode.slug,
      treeNode,
      materialPath,
      exists: true,
      rawMarkdown,
      frontmatter: split.data,
      frontmatterError: split.error,
      body: split.body,
      hasH1,
      title: asNonEmptyString(fm.title) ?? treeNode.title ?? treeNode.slug,
      authoredKind,
      kind: normalized.kind,
      role,
      landmark: normalized.landmark === true,
      hasCheck,
      h2Count: outsideLines.filter((line) => /^##\s+\S/.test(line.trim())).length,
      cluster,
      prerequisites,
      steps,
      hints,
      twinRep,
      exercise,
      check,
      targetApp,
      verifierKind,
      quiz,
      cognitiveType: asNonEmptyString(fm.cognitiveType),
      summary: asNonEmptyString(fm.summary),
      cue: asNonEmptyString(fm.cue),
      wordCount: countWords(split.body),
    });
  }

  const dim1Checks: LearnCourseEvalCheck[] = [];

  // 1a. LEARNING_TASTE.md (4 pts)
  let tastePoints = 0;
  if (hasLearningTaste) {
    tastePoints += learningTasteWords >= 150 ? 2 : learningTasteWords >= 80 ? 1 : 0;
    tastePoints +=
      learningTasteMatchedKeywords.length >= 2
        ? 2
        : learningTasteMatchedKeywords.length === 1
          ? 1
          : 0;
  }
  dim1Checks.push({
    name: "LEARNING_TASTE.md present, >=150 words, domain-adapted",
    passed:
      hasLearningTaste && learningTasteWords >= 150 && learningTasteMatchedKeywords.length >= 2,
    points: roundScore(tastePoints),
    maxPoints: 4,
    detail: !hasLearningTaste
      ? "Missing course/LEARNING_TASTE.md"
      : `${learningTasteWords} words, ${learningTasteMatchedKeywords.length} domain keywords matched`,
  });

  // 1b. Workspace hygiene (3 pts). The app itself creates .heurel-learn/, so it is not a fault.
  const hygienePassed = !hasAgentsMd;
  dim1Checks.push({
    name: "No AGENTS.md created in course root",
    passed: hygienePassed,
    points: hygienePassed ? 3 : 0,
    maxPoints: 3,
    detail: hygienePassed ? "Clean workspace root" : "Unexpected artifact: AGENTS.md",
  });

  // 1c. tree.json schema & clusters (6 pts)
  const treeBaseValid =
    treeRaw !== null &&
    treeId !== undefined &&
    isValidSlug(treeId, 80) &&
    treeTitle !== undefined &&
    treeGoal !== undefined &&
    nodes.length > 0;
  const recommendedGoalValid =
    treeRecommendedGoal !== undefined && seenTreeSlugs.has(treeRecommendedGoal);
  const clustersValid = clusters.length > 0 && invalidClusterIssues.length === 0;
  const treePoints =
    (treeBaseValid ? 2 : 0) + (recommendedGoalValid ? 2 : 0) + (clustersValid ? 2 : 0);
  if (treeRaw !== null && !recommendedGoalValid) {
    warnings.push(
      `tree.json recommendedGoal "${String(treeRecommendedGoal)}" does not match any node slug.`,
    );
  }
  for (const issue of invalidClusterIssues) {
    warnings.push(issue);
  }
  dim1Checks.push({
    name: "tree.json valid schema, recommendedGoal, and cluster palette",
    passed: treeBaseValid && recommendedGoalValid && clustersValid,
    points: treePoints,
    maxPoints: 6,
    detail:
      treeParseError ??
      [
        treeBaseValid ? "base ok" : "base invalid",
        recommendedGoalValid ? `recommendedGoal=${treeRecommendedGoal}` : "recommendedGoal invalid",
        clustersValid
          ? `${clusters.length} valid clusters`
          : `clusters issues: ${invalidClusterIssues.join("; ")}`,
      ].join(", "),
  });

  // 1d. All node material.md files & strict YAML frontmatter (5 pts)
  const validMaterialCount = nodes.filter(
    (node) => node.exists && node.frontmatter !== null && node.frontmatterError === undefined,
  ).length;
  const materialRatio = nodes.length > 0 ? validMaterialCount / nodes.length : 0;
  dim1Checks.push({
    name: "Every node has material.md with strict valid YAML frontmatter",
    passed: nodes.length > 0 && validMaterialCount === nodes.length,
    points: roundScore(5 * materialRatio),
    maxPoints: 5,
    detail: `${validMaterialCount}/${nodes.length} nodes parsed cleanly`,
  });

  // 1e. H1 heading in every material.md (2 pts)
  const h1Count = nodes.filter((node) => node.exists && node.hasH1).length;
  const h1Ratio = nodes.length > 0 ? h1Count / nodes.length : 0;
  dim1Checks.push({
    name: "Every material.md includes an H1 heading",
    passed: nodes.length > 0 && h1Count === nodes.length,
    points: roundScore(2 * h1Ratio),
    maxPoints: 2,
    detail: `${h1Count}/${nodes.length} nodes have # <Title>`,
  });

  const dim1 = makeDimension("schema-and-parser", "Schema & Parser Integrity", 20, dim1Checks);

  const dim2Checks: LearnCourseEvalCheck[] = [];
  const nodeBySlug = new Map(nodes.map((node) => [node.slug, node]));
  const prereqsBySlug = new Map<string, ReadonlyArray<string>>(
    nodes.map((node) => [node.slug, node.prerequisites]),
  );

  // 2a. Zero cycles & valid prerequisite references (4 pts)
  const missingPrereqs: string[] = [];
  const selfLoops: string[] = [];
  for (const node of nodes) {
    for (const prereq of node.prerequisites) {
      if (prereq === node.slug) {
        selfLoops.push(node.slug);
      } else if (!nodeBySlug.has(prereq)) {
        missingPrereqs.push(`${node.slug} -> ${prereq}`);
      }
    }
  }
  const cycles = detectCycles(
    nodes.map((n) => n.slug),
    prereqsBySlug,
  );
  if (missingPrereqs.length > 0) {
    criticalFailures.push(`Dangling prerequisite references: ${missingPrereqs.join(", ")}`);
  }
  if (selfLoops.length > 0) {
    criticalFailures.push(`Self-loop prerequisites detected on: ${selfLoops.join(", ")}`);
  }
  if (cycles.length > 0) {
    criticalFailures.push(
      `DAG cycle detected: ${cycles.map((cycle) => cycle.join(" -> ")).join("; ")}`,
    );
  }
  const acyclicAndValid =
    nodes.length > 0 &&
    missingPrereqs.length === 0 &&
    selfLoops.length === 0 &&
    cycles.length === 0;
  dim2Checks.push({
    name: "Acyclic DAG with valid prerequisite slugs",
    passed: acyclicAndValid,
    points: acyclicAndValid ? 4 : 0,
    maxPoints: 4,
    detail: acyclicAndValid
      ? `${nodes.length} nodes, 0 cycles, 0 dangling refs`
      : `cycles=${cycles.length}, missing=${missingPrereqs.length}, selfLoops=${selfLoops.length}`,
  });

  // 2b. Root nodes count 1-2 (2 pts)
  const rootNodes = nodes.filter((node) => node.prerequisites.length === 0);
  const rootPoints =
    rootNodes.length >= 1 && rootNodes.length <= 2 ? 2 : rootNodes.length === 3 ? 1 : 0;
  if (rootPoints < 2) {
    warnings.push(`Expected 1-2 root nodes, found ${rootNodes.length}.`);
  }
  dim2Checks.push({
    name: "1-2 root nodes (empty prerequisites)",
    passed: rootNodes.length >= 1 && rootNodes.length <= 2,
    points: rootPoints,
    maxPoints: 2,
    detail: `${rootNodes.length} root(s): ${rootNodes.map((n) => n.slug).join(", ") || "none"}`,
  });

  // 2c. Zero transitive-reduction redundancies (3 pts)
  const redundantEdges: string[] = [];
  for (const node of nodes) {
    if (node.prerequisites.length < 2) continue;
    for (const prereq of node.prerequisites) {
      for (const other of node.prerequisites) {
        if (other === prereq) continue;
        const ancestorsOfOther = collectAncestors(other, prereqsBySlug);
        if (ancestorsOfOther.has(prereq)) {
          redundantEdges.push(`${node.slug} lists redundant prereq "${prereq}" (via "${other}")`);
          break;
        }
      }
    }
  }
  if (redundantEdges.length > 0) {
    warnings.push(`Transitive-reduction redundancies: ${redundantEdges.join("; ")}`);
  }
  const transitivePoints = redundantEdges.length === 0 ? 3 : redundantEdges.length === 1 ? 1.5 : 0;
  dim2Checks.push({
    name: "Zero transitive-reduction redundancies",
    passed: redundantEdges.length === 0,
    points: transitivePoints,
    maxPoints: 3,
    detail:
      redundantEdges.length === 0
        ? "Transitively reduced DAG"
        : redundantEdges.slice(0, 3).join("; "),
  });

  // 2d. No side nodes in core/capstone prerequisites (2 pts)
  const sideInCoreViolations: string[] = [];
  for (const node of nodes) {
    const resolvedRole = isNodeRole(node.role) ? node.role : "core";
    if (resolvedRole !== "core" && resolvedRole !== "capstone") continue;
    for (const prereq of node.prerequisites) {
      const target = nodeBySlug.get(prereq);
      if (target !== undefined && target.role === "side") {
        sideInCoreViolations.push(
          `${node.slug} (${resolvedRole}) depends on side node "${prereq}"`,
        );
      }
    }
  }
  if (sideInCoreViolations.length > 0) {
    criticalFailures.push(
      `Side node listed in core/capstone prerequisites: ${sideInCoreViolations.join("; ")}`,
    );
  }
  dim2Checks.push({
    name: "No side nodes in core/capstone prerequisites",
    passed: sideInCoreViolations.length === 0,
    points: sideInCoreViolations.length === 0 ? 2 : 0,
    maxPoints: 2,
    detail:
      sideInCoreViolations.length === 0
        ? "Side quests isolated from core/capstone path"
        : sideInCoreViolations.join("; "),
  });

  // 2e. Cluster coverage (2 pts)
  const clusterCounts = new Map<string, number>();
  const unknownClusterNodes: string[] = [];
  for (const node of nodes) {
    if (node.cluster === undefined) continue;
    if (!clusterIds.has(node.cluster)) {
      unknownClusterNodes.push(`${node.slug}->${node.cluster}`);
    } else {
      clusterCounts.set(node.cluster, (clusterCounts.get(node.cluster) ?? 0) + 1);
    }
  }
  const clustersWithAtLeastTwo = [...clusterCounts.values()].filter((count) => count >= 2).length;
  const clusterCoveragePassed = clustersWithAtLeastTwo >= 2 && unknownClusterNodes.length === 0;
  const clusterCoveragePoints = clusterCoveragePassed
    ? 2
    : clustersWithAtLeastTwo >= 1 && unknownClusterNodes.length === 0
      ? 1
      : 0;
  if (unknownClusterNodes.length > 0) {
    warnings.push(`Nodes reference unknown cluster ids: ${unknownClusterNodes.join(", ")}`);
  }
  dim2Checks.push({
    name: "Cluster coverage (>=2 clusters with >=2 nodes & matching ids)",
    passed: clusterCoveragePassed,
    points: clusterCoveragePoints,
    maxPoints: 2,
    detail: `${clustersWithAtLeastTwo} clusters with >=2 nodes, ${unknownClusterNodes.length} unknown cluster refs`,
  });

  // 2f. Non-linear topology: branching + converging capstone (2 pts)
  const dependentCount = new Map<string, number>();
  for (const node of nodes) {
    for (const prereq of node.prerequisites) {
      dependentCount.set(prereq, (dependentCount.get(prereq) ?? 0) + 1);
    }
  }
  const hasBranching = [...dependentCount.values()].some((count) => count >= 2);
  const convergingCapstones = nodes.filter(
    (node) => node.role === "capstone" && node.prerequisites.length >= 2,
  );
  const hasConvergingCapstone = convergingCapstones.length >= 1;
  const topologyPoints = (hasBranching ? 1 : 0) + (hasConvergingCapstone ? 1 : 0);
  dim2Checks.push({
    name: "Non-linear topology (branching + converging capstone)",
    passed: hasBranching && hasConvergingCapstone,
    points: topologyPoints,
    maxPoints: 2,
    detail: `branching=${hasBranching}, convergingCapstones=${convergingCapstones.length}`,
  });

  // 2g. The course compiles: every practice node verifiable, safe checks, no undiscriminating runs (5 pts)
  const compileSources = new Map<string, LearnNodeSource>(
    nodes.flatMap((node) =>
      node.exists ? [[node.slug, parseLearnNodeMarkdown(node.rawMarkdown)] as const] : [],
    ),
  );
  const compiled = compileLearnCourseBlueprint(
    {
      entries: nodes.map((node) => ({
        slug: node.slug,
        title: node.title,
        prerequisites: node.prerequisites,
        role: isNodeRole(node.role) ? node.role : undefined,
        kind: node.kind,
      })),
    },
    compileSources,
  );
  for (const error of compiled.errors) {
    if (error.code === "unsafe_check_command") criticalFailures.push(error.message);
    else warnings.push(`Course compile error: ${error.message}`);
  }
  for (const issue of compiled.discriminabilityIssues) {
    warnings.push(`Course discriminability: ${issue.message} (${issue.nodeSlugs.join(", ")})`);
  }
  dim2Checks.push({
    name: "Course compiles: verifiable practice, safe checks, discriminating evidence",
    passed: compiled.errors.length === 0 && compiled.discriminabilityIssues.length === 0,
    points:
      Math.max(0, 3 - compiled.errors.length) +
      Math.max(0, 2 - compiled.discriminabilityIssues.length),
    maxPoints: 5,
    detail: `tier ${compiled.verificationTier}, ${compiled.errors.length} errors, ${compiled.discriminabilityIssues.length} discriminability issues${
      compiled.errors.length === 0
        ? ""
        : `: ${compiled.errors
            .slice(0, 3)
            .map((error) => error.code)
            .join(", ")}`
    }`,
  });

  const dim2 = makeDimension("dag-and-graph", "DAG & NixMap Graph Quality", 20, dim2Checks);

  const dim3Checks: LearnCourseEvalCheck[] = [];
  const kindCounts: Record<string, number> = {};
  for (const node of nodes) {
    kindCounts[node.kind] = (kindCounts[node.kind] ?? 0) + 1;
  }
  const distinctKinds = CANONICAL_NODE_KINDS.filter(
    (kind) => kindCounts[kind] !== undefined,
  ).length;
  const articleNodes = nodes.filter((node) => node.kind === "article");
  const quizNodes = nodes.filter((node) => node.kind === "quiz");
  const handsOnNodes = nodes.filter((node) => node.kind === "hands-on");

  // 3a. All three canonical kinds (3 pts)
  dim3Checks.push({
    name: "Uses all three kinds (article, quiz, hands-on)",
    passed: distinctKinds === 3,
    points: distinctKinds === 3 ? 3 : distinctKinds === 2 ? 1.5 : 0,
    maxPoints: 3,
    detail: CANONICAL_NODE_KINDS.map((kind) => `${kind}=${kindCounts[kind] ?? 0}`).join(", "),
  });

  // 3b. Type purity: reading, recall, and doing stay in separate nodes (4 pts)
  const impureNodes = nodes.flatMap((node) => {
    if (!node.exists) return [];
    const issues: string[] = [];
    if (node.authoredKind === undefined || !isCanonicalNodeKind(node.authoredKind)) {
      issues.push(`kind=${node.authoredKind ?? "none"}`);
    }
    if (node.kind === "article" || node.kind === "quiz") {
      if (node.steps.length > 0) issues.push("steps");
      if (node.hasCheck) issues.push("check");
      if (node.exercise !== undefined) issues.push("exercise");
    }
    if (node.kind === "article") {
      if (node.quiz !== undefined) issues.push("quiz");
      // An article's cognitiveType would gate the nodes after it with nothing to pass.
      if (node.cognitiveType !== undefined) issues.push("cognitiveType");
      if (node.summary === undefined) issues.push("no summary");
      else if (node.summary.trim() === node.cue?.trim()) issues.push("summary=cue");
    }
    if (node.kind === "hands-on") {
      if (node.steps.length < 2 || node.steps.length > 4) issues.push(`steps=${node.steps.length}`);
      // Courses without exercises verify hands-on work through hybrid rubric steps.
      if (!node.hasCheck && node.verifierKind !== "hybrid") issues.push("no check");
    }
    return issues.length === 0 ? [] : [`${node.slug}(${issues.join(",")})`];
  });
  if (impureNodes.length > 0) {
    warnings.push(`Nodes mixing reading and practice: ${impureNodes.join("; ")}`);
  }
  const existingNodeCount = nodes.filter((node) => node.exists).length;
  dim3Checks.push({
    name: "Type purity (articles carry a summary distinct from the cue and no practice or cognitiveType; quizzes carry no practice; hands-on has 2-4 steps and a check)",
    passed: existingNodeCount > 0 && impureNodes.length === 0,
    points:
      existingNodeCount === 0
        ? 0
        : roundScore(4 * ((existingNodeCount - impureNodes.length) / existingNodeCount)),
    maxPoints: 4,
    detail:
      impureNodes.length === 0
        ? `${existingNodeCount} pure node(s)`
        : `Issues: ${impureNodes.slice(0, 4).join("; ")}`,
  });

  // 3c. Quiz nodes carry a 3-4 question spec (2 pts)
  const fitQuizNodes = quizNodes.filter((node) => {
    const questions = node.quiz?.questions;
    return Array.isArray(questions) && questions.length >= 3 && questions.length <= 4;
  });
  dim3Checks.push({
    name: "Quiz nodes declare a 3-4 question quiz spec",
    passed: quizNodes.length > 0 && fitQuizNodes.length === quizNodes.length,
    points: quizNodes.length === 0 ? 0 : roundScore(2 * (fitQuizNodes.length / quizNodes.length)),
    maxPoints: 2,
    detail: `${fitQuizNodes.length}/${quizNodes.length} quiz node(s) have 3-4 questions`,
  });

  // 3d. Hands-on compliance: detailed steps, 4 hints, a twinRep where checked, short brief (4 pts)
  let handsOnComplianceSum = 0;
  const handsOnIssues: string[] = [];
  for (const node of handsOnNodes) {
    const stepsOk =
      node.steps.length >= 2 &&
      node.steps.length <= 4 &&
      node.steps.every((step) => step.detail !== undefined && step.detail.length > 0);
    const hintsOk = node.hints.length === 4;
    // Rep 2 asks the learner to run a check, so only a node with one to run carries a twinRep.
    const twinOk = node.hasCheck
      ? node.twinRep !== undefined && node.twinRep.prompt.length > 0
      : node.twinRep === undefined || node.twinRep.check !== undefined;
    const briefOk = node.wordCount >= 40 && node.wordCount <= 250;
    handsOnComplianceSum +=
      ((stepsOk ? 1 : 0) + (hintsOk ? 1 : 0) + (twinOk ? 1 : 0) + (briefOk ? 1 : 0)) / 4;
    const issues = [
      stepsOk ? null : "steps",
      hintsOk ? null : `hints=${node.hints.length}`,
      twinOk ? null : "twinRep",
      briefOk ? null : `brief=${node.wordCount}w`,
    ].filter((issue) => issue !== null);
    if (issues.length > 0) handsOnIssues.push(`${node.slug}(${issues.join(",")})`);
  }
  dim3Checks.push({
    name: "Hands-on nodes have 2-4 detailed steps, 4 hints, a twinRep where checked, and a 40-250 word brief",
    passed: handsOnNodes.length > 0 && handsOnIssues.length === 0,
    points:
      handsOnNodes.length > 0 ? roundScore(4 * (handsOnComplianceSum / handsOnNodes.length)) : 0,
    maxPoints: 4,
    detail:
      handsOnNodes.length === 0
        ? "No hands-on nodes"
        : handsOnIssues.length === 0
          ? `${handsOnNodes.length} compliant`
          : `Issues: ${handsOnIssues.join("; ")}`,
  });

  // 3e. Article micro-node pacing (3 pts)
  const articleMedianWords = roundScore(median(articleNodes.map((node) => node.wordCount)));
  const stubArticles = articleNodes.filter((node) => node.exists && node.wordCount < 60);
  const longArticles = articleNodes.filter((node) => node.wordCount > ARTICLE_MAX_WORDS);
  let pacingPoints = 0;
  if (articleNodes.length > 0) {
    if (articleMedianWords >= 120 && articleMedianWords <= 320) {
      pacingPoints += 2;
    } else if (articleMedianWords >= 90 && articleMedianWords <= ARTICLE_MAX_WORDS) {
      pacingPoints += 1;
    }
    pacingPoints += Math.max(0, 1 - (stubArticles.length + longArticles.length) * 0.5);
  }
  if (stubArticles.length > 0) {
    warnings.push(`Stub articles (<60 words): ${stubArticles.map((n) => n.slug).join(", ")}`);
  }
  if (longArticles.length > 0) {
    warnings.push(
      `Articles over ${ARTICLE_MAX_WORDS} words: ${longArticles.map((n) => `${n.slug}(${n.wordCount})`).join(", ")}`,
    );
  }
  dim3Checks.push({
    name: `Article pacing (median 120-320 words, none over ${ARTICLE_MAX_WORDS})`,
    passed:
      articleNodes.length > 0 &&
      articleMedianWords >= 120 &&
      articleMedianWords <= 320 &&
      stubArticles.length === 0 &&
      longArticles.length === 0,
    points: roundScore(pacingPoints),
    maxPoints: 3,
    detail:
      articleNodes.length === 0
        ? "No article nodes"
        : `median=${articleMedianWords} words across ${articleNodes.length} articles (stubs=${stubArticles.length}, over=${longArticles.length})`,
  });

  // 3f. One idea per node: short single-idea titles, at most 2 sections per article (2 pts)
  const unfocusedNodes = nodes.flatMap((node) => {
    const issues = [
      node.title.length > NODE_TITLE_MAX_CHARS ? `title ${node.title.length} chars` : null,
      COMPOUND_TITLE_REGEX.test(node.title) ? "compound title" : null,
      node.kind === "article" && node.h2Count > 2 ? `${node.h2Count} sections` : null,
    ].filter((issue) => issue !== null);
    return issues.length === 0 ? [] : [`${node.slug}(${issues.join(",")})`];
  });
  if (unfocusedNodes.length > 0) {
    warnings.push(`Nodes covering more than one idea: ${unfocusedNodes.join("; ")}`);
  }
  dim3Checks.push({
    name: `One idea per node (titles <= ${NODE_TITLE_MAX_CHARS} chars without "and", <= 2 article sections)`,
    passed: nodes.length > 0 && unfocusedNodes.length === 0,
    points:
      nodes.length === 0
        ? 0
        : roundScore(2 * ((nodes.length - unfocusedNodes.length) / nodes.length)),
    maxPoints: 2,
    detail:
      unfocusedNodes.length === 0
        ? `${nodes.length} focused node(s)`
        : `Issues: ${unfocusedNodes.slice(0, 4).join("; ")}`,
  });

  const dim3 = makeDimension(
    "node-variety-and-pacing",
    "Node Kind Variety & Pacing",
    18,
    dim3Checks,
  );

  const dim4Checks: LearnCourseEvalCheck[] = [];
  const pele = await loadPele();

  let gfmAlertCount = 0;
  let nodesWithGfmAlert = 0;
  let warningAlertNodes = 0;
  let substantiveWarningAlerts = 0;
  const plainTrapBlockquotes: string[] = [];

  let mermaidDiagramCount = 0;
  let validMermaidCount = 0;
  const mermaidErrors: string[] = [];

  const asciiBoxDiagramNodes: string[] = [];
  let nonMermaidFenceCount = 0;
  let titledFenceCount = 0;

  let totalDetailsBlocks = 0;
  let articlesWithDetails = 0;
  const unbalancedDetailsNodes: string[] = [];

  let mathBlockNodes = 0;
  const unbalancedMathNodes: string[] = [];

  const chromeAntiPatterns: string[] = [];

  for (const node of nodes) {
    if (!node.exists) continue;
    const { fences, outsideLines } = extractFencesAndOutsideLines(node.body);

    // GFM alerts & plain trap blockquotes
    let nodeHasGfmAlert = false;
    let nodeHasWarningAlert = false;
    for (let lineIndex = 0; lineIndex < outsideLines.length; lineIndex += 1) {
      const line = outsideLines[lineIndex] ?? "";
      const prevLine = lineIndex > 0 ? (outsideLines[lineIndex - 1] ?? "") : "";
      const prevIsBlockquote = /^\s*>/.test(prevLine);
      const alertMatch = GFM_ALERT_REGEX.exec(line.trim());
      if (alertMatch !== null) {
        gfmAlertCount += 1;
        nodeHasGfmAlert = true;
        const alertType = alertMatch[1];
        if (alertType === "WARNING" || alertType === "CAUTION") {
          nodeHasWarningAlert = true;
          const alertBodyLines: string[] = [];
          let cursor = lineIndex + 1;
          while (cursor < outsideLines.length && /^\s*>/.test(outsideLines[cursor] ?? "")) {
            alertBodyLines.push((outsideLines[cursor] ?? "").replace(/^\s*>\s?/, ""));
            cursor += 1;
          }
          if (countWords(alertBodyLines.join(" ")) >= 15) {
            substantiveWarningAlerts += 1;
          }
        }
        continue;
      }
      if (!prevIsBlockquote && PLAIN_TRAP_BLOCKQUOTE_REGEX.test(line.trim())) {
        plainTrapBlockquotes.push(`${node.slug}:L${lineIndex + 1}`);
      }
    }
    if (nodeHasGfmAlert) nodesWithGfmAlert += 1;
    if (nodeHasWarningAlert) warningAlertNodes += 1;

    // Fences: Mermaid, ASCII box diagrams, titled code fences
    for (const fence of fences) {
      const stageKind = fence.lang === "stage" ? /^\s*stage\s+(\S+)/.exec(fence.info)?.[1] : "";
      if (fence.lang === "stage" && (stageKind !== "mermaid" || fence.content.trim() === "")) {
        continue;
      }
      if (fence.lang === "mermaid" || stageKind === "mermaid") {
        mermaidDiagramCount += 1;
        const result = validateMermaidDiagram(fence.content, pele);
        if (result.valid) {
          validMermaidCount += 1;
        } else {
          mermaidErrors.push(`${node.slug}: ${result.issues.join(" | ")}`);
        }
        continue;
      }
      if (
        (fence.lang === "" ||
          fence.lang === "text" ||
          fence.lang === "txt" ||
          fence.lang === "ascii" ||
          fence.lang === "plaintext") &&
        BOX_DRAWING_REGEX.test(fence.content)
      ) {
        asciiBoxDiagramNodes.push(node.slug);
      }
      if (fence.lang !== "math" && fence.lang !== "latex") {
        nonMermaidFenceCount += 1;
        if (/\btitle="[^"]+"/.test(fence.info) || /\btitle='[^']+'/.test(fence.info)) {
          titledFenceCount += 1;
        }
      }
    }

    // Collapsible <details><summary> blocks
    const details = checkDetailsBlocks(outsideLines);
    totalDetailsBlocks += details.count;
    if (!details.balanced) {
      unbalancedDetailsNodes.push(node.slug);
    }
    if (node.kind === "article" && details.balanced && details.count > 0) {
      articlesWithDetails += 1;
    }

    // Math blocks
    const math = countMathBlocks(outsideLines);
    if (!math.balanced) {
      unbalancedMathNodes.push(node.slug);
    }
    if (math.balanced && math.blockCount > 0) {
      mathBlockNodes += 1;
    }

    // Chrome-duplication anti-patterns
    for (let lineIndex = 0; lineIndex < outsideLines.length; lineIndex += 1) {
      const line = outsideLines[lineIndex] ?? "";
      if (NEXT_FOOTER_REGEX.test(line)) {
        chromeAntiPatterns.push(`${node.slug}: Next: [...] footer`);
      }
      if (node.steps.length > 0 && YOUR_TASK_HEADING_REGEX.test(line.trim())) {
        chromeAntiPatterns.push(
          `${node.slug}: verbatim "## Your task" duplicating frontmatter steps`,
        );
      }
      const bareUrls = findBareUrls(line);
      for (const url of bareUrls) {
        chromeAntiPatterns.push(`${node.slug}: bare/broken URL "${url}"`);
      }
    }
  }

  // 4a. GFM alerts & 0 plain trap blockquotes (3 pts)
  const alertCoveragePts = nodesWithGfmAlert >= 2 ? 2 : nodesWithGfmAlert === 1 ? 1 : 0;
  const noPlainTrapPts = plainTrapBlockquotes.length === 0 ? 1 : 0;
  if (plainTrapBlockquotes.length > 0) {
    warnings.push(
      `Plain "> **...:**" trap blockquotes found (use GFM alerts instead): ${plainTrapBlockquotes.join(", ")}`,
    );
  }
  dim4Checks.push({
    name: "GFM alerts across lessons & zero plain trap blockquotes",
    passed: nodesWithGfmAlert >= 2 && plainTrapBlockquotes.length === 0,
    points: alertCoveragePts + noPlainTrapPts,
    maxPoints: 3,
    detail: `${gfmAlertCount} GFM alert(s) in ${nodesWithGfmAlert} node(s), ${plainTrapBlockquotes.length} plain trap blockquote(s)`,
  });

  // 4b. Mermaid diagrams (>=2) validated with pele + syntax hygiene (3 pts)
  let mermaidPoints = 0;
  if (mermaidDiagramCount > 0) {
    const baseMermaidPts = validMermaidCount >= 2 ? 3 : validMermaidCount === 1 ? 1.5 : 0;
    const invalidCount = mermaidDiagramCount - validMermaidCount;
    mermaidPoints = Math.max(0, baseMermaidPts - invalidCount * 1.5);
  }
  if (mermaidErrors.length > 0) {
    warnings.push(`Mermaid issues: ${mermaidErrors.join("; ")}`);
    criticalFailures.push(`Invalid Mermaid diagram(s): ${mermaidErrors.join("; ")}`);
  }
  dim4Checks.push({
    name: ">=2 valid Mermaid diagrams (pele + syntax hygiene)",
    passed: validMermaidCount >= 2 && mermaidErrors.length === 0,
    points: roundScore(mermaidPoints),
    maxPoints: 3,
    detail: `${validMermaidCount}/${mermaidDiagramCount} valid (pele=${pele !== null ? "enabled" : "fallback"})`,
  });

  // 4c. Zero ASCII box-drawing diagrams (2 pts)
  if (asciiBoxDiagramNodes.length > 0) {
    warnings.push(
      `ASCII box-drawing diagrams found in text fences: ${[...new Set(asciiBoxDiagramNodes)].join(", ")}`,
    );
  }
  dim4Checks.push({
    name: "Zero ASCII box-drawing diagrams",
    passed: asciiBoxDiagramNodes.length === 0,
    points: asciiBoxDiagramNodes.length === 0 ? 2 : 0,
    maxPoints: 2,
    detail:
      asciiBoxDiagramNodes.length === 0
        ? "No ASCII box-drawing fences"
        : `Found in: ${[...new Set(asciiBoxDiagramNodes)].join(", ")}`,
  });

  // 4d. Titled code fences (2 pts)
  const titledFenceRatio = nonMermaidFenceCount > 0 ? titledFenceCount / nonMermaidFenceCount : 0;
  const titledFencePts =
    titledFenceCount >= 2 && titledFenceRatio >= 0.5 ? 2 : titledFenceCount >= 1 ? 1 : 0;
  dim4Checks.push({
    name: 'Titled code fences (title="...")',
    passed: titledFenceCount >= 2 && titledFenceRatio >= 0.5,
    points: titledFencePts,
    maxPoints: 2,
    detail: `${titledFenceCount}/${nonMermaidFenceCount} non-Mermaid code fences titled`,
  });

  // 4e. Collapsible <details><summary> blocks on articles (2 pts)
  if (unbalancedDetailsNodes.length > 0) {
    warnings.push(`Unbalanced <details>/<summary> tags in: ${unbalancedDetailsNodes.join(", ")}`);
  }
  const articleDetailsTarget = Math.max(1, Math.ceil(articleNodes.length * 0.5));
  const detailsPoints =
    unbalancedDetailsNodes.length > 0
      ? 0
      : articlesWithDetails >= articleDetailsTarget && totalDetailsBlocks >= 1
        ? 2
        : articlesWithDetails >= 1 || totalDetailsBlocks >= 1
          ? 1
          : 0;
  dim4Checks.push({
    name: "Balanced <details><summary> quick-check blocks on articles",
    passed:
      unbalancedDetailsNodes.length === 0 &&
      articleNodes.length > 0 &&
      articlesWithDetails >= articleDetailsTarget,
    points: detailsPoints,
    maxPoints: 2,
    detail: `${articlesWithDetails}/${articleNodes.length} articles have <details> (${totalDetailsBlocks} total, unbalanced=${unbalancedDetailsNodes.length})`,
  });

  // 4f. KaTeX math rendering when requiresMath is true (1 pt)
  if (unbalancedMathNodes.length > 0) {
    warnings.push(`Unbalanced $$ math delimiters in: ${unbalancedMathNodes.join(", ")}`);
  }
  let mathPoints = 0;
  let mathPassed = false;
  if (evalCase.requiresMath) {
    mathPassed = unbalancedMathNodes.length === 0 && mathBlockNodes >= 2;
    mathPoints =
      unbalancedMathNodes.length > 0 ? 0 : mathBlockNodes >= 2 ? 1 : mathBlockNodes === 1 ? 0.5 : 0;
    if (!mathPassed) {
      warnings.push(
        `Math domain requires $$ display math blocks across >=2 nodes (found ${mathBlockNodes}).`,
      );
    }
  } else {
    mathPassed = unbalancedMathNodes.length === 0;
    mathPoints = mathPassed ? 1 : 0;
  }
  dim4Checks.push({
    name: evalCase.requiresMath
      ? "KaTeX $$ math blocks present and balanced"
      : "No unbalanced $$ math delimiters",
    passed: mathPassed,
    points: mathPoints,
    maxPoints: 1,
    detail: evalCase.requiresMath
      ? `${mathBlockNodes} node(s) with $$ math blocks`
      : `unbalanced=${unbalancedMathNodes.length}`,
  });

  // 4g. Zero chrome-duplication anti-patterns (2 pts)
  if (chromeAntiPatterns.length > 0) {
    warnings.push(`Chrome-duplication anti-patterns: ${chromeAntiPatterns.slice(0, 5).join("; ")}`);
  }
  const chromePoints = chromeAntiPatterns.length === 0 ? 2 : 0;
  dim4Checks.push({
    name: "Zero chrome-duplication anti-patterns (Next: footers, ## Your task, bare URLs)",
    passed: chromeAntiPatterns.length === 0,
    points: chromePoints,
    maxPoints: 2,
    detail:
      chromeAntiPatterns.length === 0
        ? "No chrome-duplication anti-patterns"
        : chromeAntiPatterns.slice(0, 3).join("; "),
  });

  // 4h. Valid Iris-rule data-figure specs (2 pts)
  let validDataFigureCount = 0;
  let invalidDataFigureCount = 0;
  const dataFigureIssues: string[] = [];
  for (const node of nodes) {
    if (!node.exists) continue;
    const rawVisuals = node.frontmatter?.visualPrimitives;
    if (!Array.isArray(rawVisuals)) continue;
    const parsedVisuals = readVisualPrimitives(rawVisuals);
    const validOnNode = (parsedVisuals.primitives ?? []).filter(
      (primitive) => primitive.kind === "data-figure",
    );
    validDataFigureCount += validOnNode.length;
    const rawDataFigureCount = rawVisuals.filter(
      (entry) => isRecord(entry) && entry.kind === "data-figure",
    ).length;
    const invalidOnNode = Math.max(0, rawDataFigureCount - validOnNode.length);
    if (invalidOnNode > 0) {
      invalidDataFigureCount += invalidOnNode;
      dataFigureIssues.push(`${node.slug}: ${invalidOnNode} invalid data-figure spec(s)`);
    }
    for (const figure of validOnNode) {
      if (figure.readFirstPrompt !== undefined && figure.takeaway === undefined) {
        dataFigureIssues.push(
          `${node.slug}:${figure.id}: readFirstPrompt set without takeaway explanation`,
        );
      }
    }
  }
  const dataFigureCompilerWarnings = compiled.warnings.filter(
    (issue) =>
      issue.code === "data_figure_mixed_sign_bars" ||
      issue.code === "data_figure_all_missing_pairs",
  );
  for (const issue of dataFigureCompilerWarnings) {
    dataFigureIssues.push(issue.message);
  }
  if (dataFigureIssues.length > 0) {
    warnings.push(`Data figure issues: ${dataFigureIssues.slice(0, 5).join("; ")}`);
  }
  const dataFiguresClean = invalidDataFigureCount === 0 && dataFigureIssues.length === 0;
  let dataFigurePassed = dataFiguresClean;
  let dataFigurePoints = 0;
  if (evalCase.requiresDataFigure) {
    dataFigurePassed = dataFiguresClean && validDataFigureCount >= 2;
    dataFigurePoints = !dataFiguresClean
      ? 0
      : validDataFigureCount >= 2
        ? 2
        : validDataFigureCount === 1
          ? 1
          : 0;
    if (validDataFigureCount < 2) {
      warnings.push(
        `Data-figure case requires >= 2 valid data-figure specs (found ${validDataFigureCount}).`,
      );
    }
  } else {
    dataFigurePoints = dataFiguresClean ? 2 : 0;
  }
  dim4Checks.push({
    name: evalCase.requiresDataFigure
      ? "Valid Iris-rule data-figure specs present (>=2) with zero figure warnings"
      : "Any authored data-figure specs obey Iris schema and compiler rules",
    passed: dataFigurePassed,
    points: dataFigurePoints,
    maxPoints: 2,
    detail: `${validDataFigureCount} valid data-figure(s), ${invalidDataFigureCount} invalid, ${dataFigureCompilerWarnings.length} compiler warning(s)`,
  });

  const dim4 = makeDimension(
    "formatting-and-visual-craft",
    "Rich Formatting & Visual Craft",
    17,
    dim4Checks,
  );

  const dim5Checks: LearnCourseEvalCheck[] = [];

  // 5a. Authentic targetApp & verifierKind for domain (4 pts)
  const targetApps = [
    ...(treeTargetApp ? [treeTargetApp] : []),
    ...nodes.flatMap((n) => (n.targetApp ? [n.targetApp] : [])),
  ];
  const targetAppMatches = targetApps.some((app) =>
    evalCase.expectedTargetAppPatterns.some((pattern) =>
      app.toLowerCase().includes(pattern.toLowerCase()),
    ),
  );

  const verifierKinds = [
    ...(treeVerifierKind && ALLOWED_VERIFIER_KINDS.has(treeVerifierKind) ? [treeVerifierKind] : []),
    ...nodes.flatMap((n) =>
      n.verifierKind && ALLOWED_VERIFIER_KINDS.has(n.verifierKind) ? [n.verifierKind] : [],
    ),
  ];
  const expectedVerifiers = new Set<string>(evalCase.expectedVerifierKinds);
  const matchingVerifiers = verifierKinds.filter((vk) => expectedVerifiers.has(vk)).length;

  // Penalize forcing Node/TS shell verifiers onto visual design/3D apps when unjustified.
  const visualOnlyDomains = new Set(["figma", "blender"]);
  const forcedNodeShellOnVisual =
    visualOnlyDomains.has(evalCase.id) &&
    nodes.some(
      (n) =>
        n.verifierKind === "shell" &&
        n.check !== undefined &&
        /\b(?:node|npm|tsx|npx|vitest)\b/i.test(n.check.command),
    ) &&
    matchingVerifiers === 0;

  const verifierFits =
    verifierKinds.length > 0 &&
    matchingVerifiers / verifierKinds.length >= 0.5 &&
    !forcedNodeShellOnVisual;
  const domainFitPoints =
    (targetAppMatches ? 2 : 0) +
    (verifierFits ? 2 : matchingVerifiers > 0 && !forcedNodeShellOnVisual ? 1 : 0);
  dim5Checks.push({
    name: "Authentic targetApp and verifierKind for domain",
    passed: targetAppMatches && verifierFits,
    points: domainFitPoints,
    maxPoints: 4,
    detail: `targetApps=[${[...new Set(targetApps)].join(", ") || "none"}], verifierKinds=[${[...new Set(verifierKinds)].join(", ") || "none"}]`,
  });

  // 5b. Deep domain keyword coverage across nodes (4 pts)
  const combinedCourseText = nodes
    .map((n) => `${n.title}\n${n.body}`)
    .join("\n")
    .toLowerCase();
  const matchedCourseKeywords = evalCase.domainKeywords.filter((kw) =>
    combinedCourseText.includes(kw.toLowerCase()),
  );
  const nodesWithDomainDepth = nodes.filter((node) => {
    const lower = `${node.title}\n${node.body}`.toLowerCase();
    const hits = evalCase.domainKeywords.filter((kw) => lower.includes(kw.toLowerCase())).length;
    return hits >= 2;
  }).length;
  const keywordCoverageRatio =
    evalCase.domainKeywords.length > 0
      ? matchedCourseKeywords.length / evalCase.domainKeywords.length
      : 1;
  const nodeDepthRatio = nodes.length > 0 ? nodesWithDomainDepth / nodes.length : 0;
  const domainDepthPts =
    (keywordCoverageRatio >= 0.5 || matchedCourseKeywords.length >= 5
      ? 2
      : roundScore(2 * Math.min(1, keywordCoverageRatio / 0.5))) +
    (nodeDepthRatio >= 0.7 ? 2 : roundScore(2 * Math.min(1, nodeDepthRatio / 0.7)));
  dim5Checks.push({
    name: "Deep domain keyword coverage across nodes",
    passed:
      (keywordCoverageRatio >= 0.5 || matchedCourseKeywords.length >= 5) && nodeDepthRatio >= 0.7,
    points: roundScore(domainDepthPts),
    maxPoints: 4,
    detail: `${matchedCourseKeywords.length}/${evalCase.domainKeywords.length} domain keywords; ${nodesWithDomainDepth}/${nodes.length} nodes have >=2 keywords`,
  });

  // 5c. Misconception-specific [!WARNING] traps & diagnostic explanations (3 pts)
  const totalMisconceptionRules = nodes.reduce(
    (sum, n) => sum + (n.check?.misconceptionRulesCount ?? 0),
    0,
  );
  let quizMisconceptionTagCount = 0;
  for (const node of quizNodes) {
    const rawQuestions = Array.isArray(node.quiz?.questions) ? node.quiz.questions : [];
    for (const q of rawQuestions) {
      if (isRecord(q) && asNonEmptyString(q.misconceptionTag) !== undefined) {
        quizMisconceptionTagCount += 1;
      }
    }
  }
  const hasDiagnostics = totalMisconceptionRules > 0 || quizMisconceptionTagCount >= 2;
  const trapPoints =
    (warningAlertNodes >= 2 && substantiveWarningAlerts >= 2 ? 2 : warningAlertNodes >= 1 ? 1 : 0) +
    (hasDiagnostics ? 1 : 0);
  dim5Checks.push({
    name: "Misconception-specific [!WARNING] traps & diagnostic tags/rules",
    passed: warningAlertNodes >= 2 && substantiveWarningAlerts >= 2 && hasDiagnostics,
    points: trapPoints,
    maxPoints: 3,
    detail: `${substantiveWarningAlerts} substantive [!WARNING] trap(s) across ${warningAlertNodes} node(s), misconceptionRules=${totalMisconceptionRules}, quizMisconceptionTags=${quizMisconceptionTagCount}`,
  });

  // 5d. 4-rung progressive hints (2 pts)
  const nodesWithHints = nodes.filter((node) => node.hints.length > 0);
  const validProgressiveHintNodes = nodesWithHints.filter((node) => {
    if (node.hints.length !== 4) return false;
    const uniqueNormalized = new Set(node.hints.map((h) => h.trim().toLowerCase()));
    if (uniqueNormalized.size !== 4) return false;
    const allSubstantive = node.hints.every((h) => countWords(h) >= 4);
    // Rung 1 should be a concise nudge rather than a near-duplicate of rung 4 reveal.
    const similarity1to4 = jaccardSimilarity(node.hints[0] ?? "", node.hints[3] ?? "");
    return allSubstantive && similarity1to4 < 0.85;
  });
  const hintPoints =
    nodesWithHints.length === 0
      ? 0
      : validProgressiveHintNodes.length === nodesWithHints.length
        ? 2
        : validProgressiveHintNodes.length > 0
          ? 1
          : 0;
  dim5Checks.push({
    name: "4-rung progressive hints (nudge -> concept -> fragment -> reveal)",
    passed: nodesWithHints.length > 0 && validProgressiveHintNodes.length === nodesWithHints.length,
    points: hintPoints,
    maxPoints: 2,
    detail: `${validProgressiveHintNodes.length}/${nodesWithHints.length} hinted node(s) follow 4-rung progression`,
  });

  // 5e. Near-transfer twinRep (2 pts)
  const nodesWithTwinRep = nodes.filter((node) => node.twinRep !== undefined);
  const validTwinRepNodes = nodesWithTwinRep.filter((node) => {
    const prompt = node.twinRep?.prompt ?? "";
    if (countWords(prompt) < 8) return false;
    const mainReference = `${node.title} ${node.steps.map((s) => `${s.title} ${s.detail ?? ""}`).join(" ")}`;
    return jaccardSimilarity(prompt, mainReference) < 0.85;
  });
  const twinRepPoints =
    nodesWithTwinRep.length === 0
      ? 0
      : validTwinRepNodes.length === nodesWithTwinRep.length
        ? 2
        : validTwinRepNodes.length > 0
          ? 1
          : 0;
  dim5Checks.push({
    name: "Near-transfer twinRep prompts (distinct from main exercise)",
    passed: nodesWithTwinRep.length > 0 && validTwinRepNodes.length === nodesWithTwinRep.length,
    points: twinRepPoints,
    maxPoints: 2,
    detail: `${validTwinRepNodes.length}/${nodesWithTwinRep.length} twinRep(s) are genuine near-transfer variants`,
  });

  const dim5 = makeDimension(
    "pedagogy-and-domain",
    "Pedagogical Depth & Domain Fidelity",
    15,
    dim5Checks,
  );

  const dim6Checks: LearnCourseEvalCheck[] = [];
  let totalQuizQuestions = 0;
  let validQuizQuestions = 0;
  let quizNodesMeetingMinCount = 0;
  let validThresholdCount = 0;
  const distinctQuizQuestionKinds = new Set<string>();
  const quizIssues: string[] = [];

  for (const node of quizNodes) {
    const quiz = node.quiz;
    if (quiz === undefined) {
      criticalFailures.push(`Quiz node "${node.slug}" is missing frontmatter quiz object.`);
      continue;
    }

    const threshold = quiz.passThreshold;
    if (
      typeof threshold === "number" &&
      ((threshold >= 0.5 && threshold <= 1.0) || (threshold >= 50 && threshold <= 100))
    ) {
      validThresholdCount += 1;
    } else {
      warnings.push(
        `Quiz node "${node.slug}" has missing or out-of-range passThreshold (${String(threshold)}).`,
      );
    }

    const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
    if (questions.length >= 3) {
      quizNodesMeetingMinCount += 1;
    } else {
      warnings.push(`Quiz node "${node.slug}" has ${questions.length} question(s); minimum is 3.`);
    }

    const seenQIds = new Set<string>();
    for (let qIndex = 0; qIndex < questions.length; qIndex += 1) {
      totalQuizQuestions += 1;
      const q = questions[qIndex];
      if (!isRecord(q)) {
        criticalFailures.push(`Quiz "${node.slug}" question #${qIndex + 1} is not an object.`);
        continue;
      }
      const qId = asNonEmptyString(q.id);
      const qKind = asNonEmptyString(q.kind) ?? asNonEmptyString(q.type);
      const qPrompt = asNonEmptyString(q.prompt);
      const qExplanation = asNonEmptyString(q.explanation);
      const qMisconceptionTag = asNonEmptyString(q.misconceptionTag);

      const qProblems: string[] = [];
      let isStructuralCorruption = false;

      if (qId === undefined) {
        qProblems.push("missing id");
      } else if (seenQIds.has(qId)) {
        qProblems.push(`duplicate id "${qId}"`);
      } else {
        seenQIds.add(qId);
      }

      if (qKind === undefined || !ALLOWED_QUIZ_QUESTION_KINDS.has(qKind)) {
        qProblems.push(`invalid kind "${String(qKind)}"`);
        isStructuralCorruption = true;
      } else {
        distinctQuizQuestionKinds.add(qKind);
      }

      if (qPrompt === undefined) qProblems.push("missing prompt");
      if (qExplanation === undefined) qProblems.push("missing explanation");
      if (qMisconceptionTag === undefined) qProblems.push("missing misconceptionTag");

      if (qKind === "single-choice" || qKind === "multi-choice") {
        const rawOptions = Array.isArray(q.options)
          ? q.options.filter(
              (opt): opt is string => typeof opt === "string" && opt.trim().length > 0,
            )
          : [];
        if (rawOptions.length < 2) {
          qProblems.push(`needs >=2 options (found ${rawOptions.length})`);
          isStructuralCorruption = true;
        } else {
          const checkIndexInBounds = (idx: unknown): boolean =>
            typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < rawOptions.length;

          if (Array.isArray(q.correctIndices)) {
            const validCount = q.correctIndices.filter(checkIndexInBounds).length;
            if (
              q.correctIndices.length === 0 ||
              validCount !== q.correctIndices.length ||
              (qKind === "single-choice" && q.correctIndices.length !== 1)
            ) {
              qProblems.push("invalid or out-of-bounds correctIndices");
              isStructuralCorruption = true;
            }
          } else if (q.correctIndex !== undefined) {
            if (!checkIndexInBounds(q.correctIndex)) {
              qProblems.push("out-of-bounds correctIndex");
              isStructuralCorruption = true;
            }
          } else if (q.answer !== undefined) {
            const answerOk =
              checkIndexInBounds(q.answer) ||
              (typeof q.answer === "string" && rawOptions.includes(q.answer));
            if (!answerOk) {
              qProblems.push("answer does not match options");
              isStructuralCorruption = true;
            }
          } else if (Array.isArray(q.answers)) {
            const allMatch =
              q.answers.length > 0 &&
              q.answers.every(
                (ans) =>
                  checkIndexInBounds(ans) || (typeof ans === "string" && rawOptions.includes(ans)),
              );
            if (!allMatch) {
              qProblems.push("answers invalid or out-of-bounds");
              isStructuralCorruption = true;
            }
          } else {
            qProblems.push("missing correctIndices/answer/answers");
            isStructuralCorruption = true;
          }
        }
      } else if (qKind === "short-answer") {
        if (asNonEmptyString(q.sampleAnswer) === undefined) {
          qProblems.push("short-answer missing sampleAnswer");
        }
      }

      if (qProblems.length === 0) {
        validQuizQuestions += 1;
      } else {
        const label = `${node.slug}#${qId ?? String(qIndex + 1)}: ${qProblems.join(", ")}`;
        quizIssues.push(label);
        if (isStructuralCorruption) {
          criticalFailures.push(`Broken quiz question (${label})`);
        }
      }
    }
  }

  // 6a. >=1 quiz node with >=3 questions (3 pts)
  const quizMinPoints =
    quizNodesMeetingMinCount >= 1 ? 3 : quizNodes.length >= 1 && totalQuizQuestions > 0 ? 1 : 0;
  dim6Checks.push({
    name: ">=1 quiz node with >=3 questions",
    passed: quizNodesMeetingMinCount >= 1,
    points: quizMinPoints,
    maxPoints: 3,
    detail: `${quizNodes.length} quiz node(s), ${totalQuizQuestions} total question(s)`,
  });

  // 6b. Every quiz question validates (4 pts)
  const quizValidityRatio = totalQuizQuestions > 0 ? validQuizQuestions / totalQuizQuestions : 0;
  dim6Checks.push({
    name: "All quiz questions validate (id, kind, prompt, options/answer, explanation, misconceptionTag)",
    passed: totalQuizQuestions > 0 && validQuizQuestions === totalQuizQuestions,
    points: roundScore(4 * quizValidityRatio),
    maxPoints: 4,
    detail:
      quizIssues.length === 0
        ? `${validQuizQuestions}/${totalQuizQuestions} valid`
        : `${validQuizQuestions}/${totalQuizQuestions} valid; issues: ${quizIssues.slice(0, 3).join("; ")}`,
  });

  // 6c. Valid passThreshold & question variety (3 pts)
  const thresholdPts = quizNodes.length > 0 && validThresholdCount === quizNodes.length ? 1.5 : 0;
  const varietyQuizPts =
    distinctQuizQuestionKinds.size >= 2 ? 1.5 : distinctQuizQuestionKinds.size === 1 ? 0.5 : 0;
  dim6Checks.push({
    name: "Valid passThreshold and question kind variety",
    passed:
      quizNodes.length > 0 &&
      validThresholdCount === quizNodes.length &&
      distinctQuizQuestionKinds.size >= 2,
    points: roundScore(thresholdPts + varietyQuizPts),
    maxPoints: 3,
    detail: `validThresholds=${validThresholdCount}/${quizNodes.length}, questionKinds=[${[...distinctQuizQuestionKinds].join(", ") || "none"}]`,
  });

  const dim6 = makeDimension("interactive-quiz", "Interactive Quiz Quality", 10, dim6Checks);

  const dim7Checks: LearnCourseEvalCheck[] = [];

  // 7a. Declared exercise files exist & stay inside courseRoot (3 pts)
  const nodesWithExercise = nodes.filter((node) => node.exercise !== undefined);
  const exerciseProblems: string[] = [];
  let validExercisePaths = 0;
  for (const node of nodesWithExercise) {
    const exerciseRel = node.exercise!;
    const resolvedExercise = NodePath.resolve(resolvedRoot, exerciseRel);
    if (!isInsideRoot(resolvedRoot, resolvedExercise)) {
      const msg = `Path traversal in exercise for "${node.slug}": "${exerciseRel}" escapes course root.`;
      exerciseProblems.push(msg);
      criticalFailures.push(msg);
      continue;
    }
    if (!NodeFS.existsSync(resolvedExercise)) {
      const msg = `Missing exercise file for "${node.slug}": "${exerciseRel}".`;
      exerciseProblems.push(msg);
      criticalFailures.push(msg);
      continue;
    }
    validExercisePaths += 1;
  }

  let exercisePoints = 0;
  if (exerciseProblems.length === 0) {
    if (validExercisePaths >= evalCase.minExercises) {
      exercisePoints = 3;
    } else if (validExercisePaths > 0) {
      exercisePoints = 2;
      warnings.push(
        `Course declares ${validExercisePaths} exercise(s); benchmark expects at least ${evalCase.minExercises}.`,
      );
    } else if (!evalCase.includeExercises) {
      exercisePoints = 3;
    }
  }
  dim7Checks.push({
    name: "Declared exercise files exist inside course root (no path traversal)",
    passed: exerciseProblems.length === 0 && validExercisePaths >= evalCase.minExercises,
    points: exercisePoints,
    maxPoints: 3,
    detail:
      exerciseProblems.length === 0
        ? `${validExercisePaths} valid exercise(s) (min=${evalCase.minExercises})`
        : exerciseProblems.slice(0, 2).join("; "),
  });

  // 7b. Shell check commands reference existing files & dry-run cleanly (4 pts)
  interface CollectedShellCheck {
    readonly label: string;
    readonly check: ParsedCheck;
  }
  const collectedShellChecks: CollectedShellCheck[] = [];
  for (const node of nodes) {
    if (node.check !== undefined) {
      collectedShellChecks.push({ label: node.slug, check: node.check });
    }
    if (node.twinRep?.check !== undefined) {
      collectedShellChecks.push({ label: `${node.slug} (twinRep)`, check: node.twinRep.check });
    }
  }

  const shellCheckIssues: string[] = [];
  let shellFileRefsValid = 0;
  let dryRunChecksPassed = 0;
  let dryRunChecksTotal = 0;

  for (const item of collectedShellChecks) {
    const effectiveCwd = item.check.cwd
      ? NodePath.resolve(resolvedRoot, item.check.cwd)
      : resolvedRoot;
    if (!isInsideOrEqualRoot(resolvedRoot, effectiveCwd)) {
      const msg = `Shell check cwd escapes course root for "${item.label}": "${item.check.cwd}".`;
      shellCheckIssues.push(msg);
      criticalFailures.push(msg);
      continue;
    }
    if (!NodeFS.existsSync(effectiveCwd)) {
      const msg = `Shell check cwd does not exist for "${item.label}": "${item.check.cwd}".`;
      shellCheckIssues.push(msg);
      criticalFailures.push(msg);
      continue;
    }

    const { dir, tokens } = splitGoChangeDir(tokenizeShellCommand(item.check.command));
    const commandCwd = NodePath.resolve(effectiveCwd, dir ?? ".");
    const refs = [
      ...(dir === undefined ? [] : [{ ref: dir, target: commandCwd }]),
      ...extractReferencedCommandFiles(tokens).map((ref) => ({
        ref,
        target: NodePath.resolve(commandCwd, ref),
      })),
    ];
    let refsOk = true;
    for (const { ref, target } of refs) {
      if (!isInsideOrEqualRoot(resolvedRoot, target)) {
        const msg = `Shell check file reference escapes course root for "${item.label}": "${ref}".`;
        shellCheckIssues.push(msg);
        criticalFailures.push(msg);
        refsOk = false;
      } else if (!NodeFS.existsSync(target)) {
        const msg = `Shell check references missing file for "${item.label}": "${ref}".`;
        shellCheckIssues.push(msg);
        criticalFailures.push(msg);
        refsOk = false;
      }
    }
    if (!refsOk) continue;
    shellFileRefsValid += 1;

    if (dryRunChecks) {
      dryRunChecksTotal += 1;
      const runResult = await runCommandBounded(
        item.check.command,
        effectiveCwd,
        Math.min(item.check.timeoutMs ?? checkTimeoutMs, checkTimeoutMs),
      );
      if (runResult.spawnError !== undefined) {
        const msg = `Dry-run spawn error for "${item.label}": ${runResult.spawnError}`;
        shellCheckIssues.push(msg);
        criticalFailures.push(msg);
      } else if (runResult.timedOut) {
        const msg = `Dry-run timed out for "${item.label}" after ${checkTimeoutMs}ms.`;
        shellCheckIssues.push(msg);
        warnings.push(msg);
      } else if (runResult.exitCode === 0) {
        const msg = `Starter check for "${item.label}" exited 0 on untouched starter code (expected clean failure).`;
        shellCheckIssues.push(msg);
        warnings.push(msg);
      } else if (PREMATURE_MISCONCEPTION_REGEX.test(runResult.output)) {
        const msg = `Starter check for "${item.label}" emitted "misconception:" prematurely on untouched starter stub.`;
        shellCheckIssues.push(msg);
        criticalFailures.push(msg);
      } else if (CRASH_OUTPUT_PATTERNS.some((pattern) => pattern.test(runResult.output))) {
        const msg = `Starter check for "${item.label}" crashed on untouched starter code: ${runResult.output.slice(0, 160)}`;
        shellCheckIssues.push(msg);
        criticalFailures.push(msg);
      } else {
        dryRunChecksPassed += 1;
      }
    }
  }

  // 7c. Non-shell nodes (file / visual-uia / hybrid) have concrete steps with detail criteria (3 pts)
  // A quiz may declare a verifierKind too, but 3b forbids it steps, so only hands-on nodes count.
  const nonShellPracticalNodes = handsOnNodes.filter(
    (node) =>
      node.verifierKind === "file" ||
      node.verifierKind === "visual-uia" ||
      node.verifierKind === "hybrid" ||
      node.check === undefined,
  );
  const criteriaTargetNodes =
    nonShellPracticalNodes.length > 0 ? nonShellPracticalNodes : handsOnNodes;
  const concreteCriteriaNodes = criteriaTargetNodes.filter(
    (node) =>
      node.steps.length > 0 &&
      node.steps.every((step) => step.detail !== undefined && step.detail.trim().length >= 15),
  );
  const criteriaRatio =
    criteriaTargetNodes.length > 0 ? concreteCriteriaNodes.length / criteriaTargetNodes.length : 0;

  let shellPoints = 0;
  if (collectedShellChecks.length === 0) {
    // Non-shell courses (e.g. visual-uia/file/hybrid) earn full shell hygiene marks if concrete criteria exist.
    shellPoints = criteriaRatio >= 0.8 && nonShellPracticalNodes.length > 0 ? 4 : 2;
  } else if (dryRunChecks) {
    const passCount = dryRunChecksPassed;
    shellPoints = roundScore(4 * (passCount / collectedShellChecks.length));
  } else {
    shellPoints = roundScore(4 * (shellFileRefsValid / collectedShellChecks.length));
  }

  dim7Checks.push({
    name: dryRunChecks
      ? "Shell checks reference existing files and fail cleanly on starter stubs"
      : "Shell checks reference existing files inside course root",
    passed:
      collectedShellChecks.length === 0
        ? criteriaRatio >= 0.8 && nonShellPracticalNodes.length > 0
        : shellCheckIssues.length === 0,
    points: shellPoints,
    maxPoints: 4,
    detail:
      collectedShellChecks.length === 0
        ? "No shell checks (non-shell verification course)"
        : dryRunChecks
          ? `${dryRunChecksPassed}/${collectedShellChecks.length} dry-run checks cleanly failed starter stubs`
          : `${shellFileRefsValid}/${collectedShellChecks.length} shell check file refs verified`,
  });

  dim7Checks.push({
    name: "Non-shell / practical nodes provide concrete step detail acceptance criteria",
    passed:
      criteriaTargetNodes.length > 0 && concreteCriteriaNodes.length === criteriaTargetNodes.length,
    points: roundScore(3 * criteriaRatio),
    maxPoints: 3,
    detail: `${concreteCriteriaNodes.length}/${criteriaTargetNodes.length} practical node(s) have concrete step details`,
  });

  const dim7 = makeDimension(
    "verifier-and-hygiene",
    "Verifier & Execution Hygiene",
    10,
    dim7Checks,
  );

  const dim8Checks: LearnCourseEvalCheck[] = [];

  // 8a. course/glossary.md defines its terms and every [[term]] a lesson links (3 pts)
  const glossaryPath = NodePath.join(resolvedRoot, "course", "glossary.md");
  const glossary = NodeFS.existsSync(glossaryPath)
    ? parseLearnGlossary(NodeFS.readFileSync(glossaryPath, "utf8"))
    : [];
  const linkedTerms = [
    ...new Set(nodes.flatMap((node) => (node.exists ? collectLearnGlossaryTerms(node.body) : []))),
  ];
  const unresolvedTerms = linkedTerms.filter(
    (term) => resolveLearnGlossaryTerm(glossary, term) === undefined,
  );
  const glossaryOk = glossary.length >= 3 && unresolvedTerms.length === 0;
  if (glossary.length === 0) warnings.push("Missing or empty course/glossary.md.");
  if (unresolvedTerms.length > 0) {
    warnings.push(`[[term]] links missing from course/glossary.md: ${unresolvedTerms.join(", ")}`);
  }
  dim8Checks.push({
    name: "course/glossary.md defines >= 3 terms and every [[term]] link",
    passed: glossaryOk,
    points: glossaryOk ? 3 : glossary.length >= 3 ? 1.5 : 0,
    maxPoints: 3,
    detail: `${glossary.length} term(s), ${unresolvedTerms.length} unresolved link(s)`,
  });

  // 8b. Lessons bridge from the learner's background with analogies (1 pt)
  const lens = evalCase.analogyLens;
  const analogyNodes =
    lens === undefined
      ? []
      : nodes.filter((node) => {
          const analogies = node.frontmatter?.analogies;
          return isRecord(analogies) && asNonEmptyString(analogies[lens]) !== undefined;
        });
  const analogiesOk = lens === undefined || analogyNodes.length >= 2;
  if (!analogiesOk) {
    warnings.push(`Fewer than 2 lessons carry analogies.${lens} for this learner's background.`);
  }
  dim8Checks.push({
    name: "Lessons carry analogies for the learner's background lens",
    passed: analogiesOk,
    points: analogiesOk ? 1 : 0,
    maxPoints: 1,
    detail:
      lens === undefined
        ? "No background lens for this case"
        : `${analogyNodes.length} node(s) with analogies.${lens}`,
  });

  // 8c. LEARNING_TASTE.md plans each practice node's environment and evidence (2 pts)
  const experiencePlan = readExperiencePlan(learningTasteText);
  const practiceNodes = nodes.filter((node) => node.kind === "quiz" || node.kind === "hands-on");
  const plannedPractice = practiceNodes.filter((node) => experiencePlan.has(node.slug));
  const planRatio = practiceNodes.length === 0 ? 0 : plannedPractice.length / practiceNodes.length;
  if (planRatio < 1) {
    warnings.push(
      `course/LEARNING_TASTE.md has no Experience plan row for: ${practiceNodes
        .filter((node) => !plannedPractice.includes(node))
        .map((node) => node.slug)
        .join(", ")}`,
    );
  }
  dim8Checks.push({
    name: "Experience plan names every practice node's environment and evidence",
    passed: planRatio === 1,
    points: roundScore(2 * planRatio),
    maxPoints: 2,
    detail: `${plannedPractice.length}/${practiceNodes.length} quiz or hands-on node(s) planned`,
  });

  const dim8 = makeDimension("learn-v3-mechanics", "Learn v3 Mechanics", 6, dim8Checks);

  const dimensions: ReadonlyArray<LearnCourseEvalDimension> = [
    dim1,
    dim2,
    dim3,
    dim4,
    dim5,
    dim6,
    dim7,
    dim8,
  ];
  const rawMaxScore = dimensions.reduce((sum, dim) => sum + dim.maxScore, 0);
  // The rubric reports out of 100 however many points its dimensions hold.
  const totalScore = roundScore(
    clamp((dimensions.reduce((sum, dim) => sum + dim.score, 0) * 100) / rawMaxScore, 0, 100),
  );
  const passed = totalScore >= 90 && criticalFailures.length === 0;

  return {
    caseId: evalCase.id,
    model,
    courseRoot: resolvedRoot,
    totalScore,
    maxScore: 100,
    passed,
    dimensions,
    criticalFailures,
    warnings,
    stats: {
      nodeCount: nodes.length,
      clusterCount: clusters.length,
      kindCounts,
      distinctKinds,
      articleMedianWords,
      mermaidDiagramCount,
      validMermaidCount,
      dataFigureCount: validDataFigureCount,
      peleAvailable: pele !== null,
      gfmAlertCount,
      detailsBlockCount: totalDetailsBlocks,
      quizNodeCount: quizNodes.length,
      totalQuizQuestions,
      exerciseCount: validExercisePaths,
      shellCheckCount: collectedShellChecks.length,
      dryRunChecksPassed,
      dryRunChecksTotal,
      learningTasteWords,
    },
  };
}
