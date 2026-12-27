// oxlint-disable effecttsgo/node-builtin-import -- runs in the isolated `__learn-file-check` worker.
import * as NodePath from "node:path";
import type { LearnFileAssertion } from "@heurel/contracts/learn";
import { SaxesParser } from "saxes";

import { archive, packagePartLookup, PackageLimitError } from "../provider/ooxmlPackage.ts";

// Grading reads only these parts, so a bomb hidden in media or an unrelated part is never inflated.
const GRADED_PART =
  /^(?:xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)|word\/(?:document|styles)\.xml|ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/[^/]+\.xml))$/i;
// Real workbooks of repeated rows reach ~300x; deflate's own ceiling is ~1000x.
const LEARN_MAX_RATIO = 500;
const MAX_XML_DEPTH = 256;
const MAX_CORPUS = 4_000_000;
const MAX_COLUMN = 16_384;
const MAX_ROW = 1_048_576;
const WORD_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

export interface LearnFileCriterion {
  readonly label: string;
  readonly passed: boolean;
  readonly detail?: string | undefined;
}

/** What the worker reports: a verdict per assertion, or why the file could not be graded. */
export type LearnFileVerdict =
  | { readonly kind: "graded"; readonly criteria: ReadonlyArray<LearnFileCriterion> }
  | { readonly kind: "unreadable"; readonly detail: string }
  | { readonly kind: "missing" };

export type LearnOoxmlPackage = ReadonlyMap<string, string>;

export const readLearnOoxmlPackage = (path: string): Promise<LearnOoxmlPackage> =>
  archive(path, { include: (name) => GRADED_PART.test(name), maxRatio: LEARN_MAX_RATIO });

const RELATIONSHIP_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
]);

interface ScanTag {
  readonly local: string;
  readonly uri: string;
  readonly attrs: Readonly<Record<string, string>>;
  /** `r:id`, kept apart because `p:sldId` also has a plain `id`. */
  readonly relationshipId: string | undefined;
}

/** Streams elements by local name, skipping `mc:Fallback` copies of content. */
function scanXml(
  source: string,
  handlers: {
    readonly open?: (tag: ScanTag, stack: ReadonlyArray<ScanTag>) => void;
    readonly close?: (tag: ScanTag, stack: ReadonlyArray<ScanTag>) => void;
    readonly text?: (text: string, stack: ReadonlyArray<ScanTag>) => void;
  },
) {
  const stack: ScanTag[] = [];
  let fallbackDepth = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("opentag", (raw) => {
    if (stack.length >= MAX_XML_DEPTH) throw new PackageLimitError("XML depth limit");
    const attrs: Record<string, string> = {};
    let relationshipId: string | undefined;
    for (const attribute of Object.values(raw.attributes)) {
      if (attribute.local === "id" && RELATIONSHIP_NAMESPACES.has(attribute.uri))
        relationshipId = attribute.value;
      else if (attribute.prefix !== "xmlns" && attribute.name !== "xmlns")
        attrs[attribute.local] = attribute.value;
    }
    const tag: ScanTag = { local: raw.local, uri: raw.uri, attrs, relationshipId };
    stack.push(tag);
    if (tag.local === "Fallback" || fallbackDepth > 0) fallbackDepth++;
    if (fallbackDepth === 0) handlers.open?.(tag, stack);
  });
  parser.on("closetag", () => {
    const tag = stack.at(-1);
    if (tag !== undefined && fallbackDepth === 0) handlers.close?.(tag, stack);
    if (fallbackDepth > 0) fallbackDepth--;
    stack.pop();
  });
  const onText = (text: string) => {
    if (fallbackDepth === 0) handlers.text?.(text, stack);
  };
  parser.on("text", onText);
  parser.on("cdata", onText);
  parser.write(source).close();
}

const within = (stack: ReadonlyArray<ScanTag>, local: string) =>
  stack.some((tag) => tag.local === local);

function relationshipTargets(source: string | undefined, baseDir: string) {
  const targets = new Map<string, string>();
  if (source === undefined) return targets;
  scanXml(source, {
    open: (tag) => {
      if (tag.local !== "Relationship" || tag.attrs.TargetMode === "External") return;
      const { Id: id, Target: target } = tag.attrs;
      if (id === undefined || target === undefined) return;
      targets.set(
        id,
        target.startsWith("/")
          ? target.slice(1)
          : NodePath.posix.normalize(NodePath.posix.join(baseDir, target)),
      );
    },
  });
  return targets;
}

const IDENTIFIER_CHAR = /[A-Za-z0-9_.]/;
const REF_END = String.raw`(?![A-Za-z0-9_(.\[!])`;
const CELL_REF = new RegExp(String.raw`(\$?)([A-Za-z]{1,3})(\$?)([1-9][0-9]{0,6})${REF_END}`, "y");
const COLUMN_RANGE = new RegExp(
  String.raw`(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})${REF_END}`,
  "y",
);
const ROW_RANGE = new RegExp(String.raw`(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})${REF_END}`, "y");

const columnNumber = (letters: string) =>
  [...letters.toUpperCase()].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0);

function columnLetters(column: number) {
  let letters = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

/** Splits a formula into string literals (kept verbatim) and code, so edits never touch text. */
function* formulaSegments(formula: string): Generator<{ code: boolean; text: string }> {
  let start = 0;
  let index = 0;
  while (index < formula.length) {
    const quote = formula[index];
    if (quote !== '"' && quote !== "'" && quote !== "[") {
      index++;
      continue;
    }
    if (index > start) yield { code: true, text: formula.slice(start, index) };
    let end = index + 1;
    if (quote === "[") {
      for (let depth = 1; end < formula.length && depth > 0; end++) {
        if (formula[end] === "[") depth++;
        else if (formula[end] === "]") depth--;
      }
    } else {
      // A doubled quote escapes itself inside both string literals and quoted sheet names.
      while (end < formula.length) {
        if (formula[end] === quote && formula[end + 1] === quote) end += 2;
        else if (formula[end] === quote) {
          end++;
          break;
        } else end++;
      }
    }
    // Quoted sheet names and structured references are case-insensitive code; strings are not.
    yield { code: quote !== '"', text: formula.slice(index, end) };
    start = index = end;
  }
  if (start < formula.length) yield { code: true, text: formula.slice(start) };
}

/**
 * The comparable form of a formula: no leading `=`, no `_xlfn.`/`_xlws.`/`_xlpm.` storage
 * prefixes, and no whitespace or case differences outside string literals.
 */
export function canonicalLearnFormula(formula: string): string {
  let result = "";
  for (const segment of formulaSegments(formula.trim().replace(/^=/, "")))
    result += !segment.code
      ? segment.text
      : /^['[]/.test(segment.text)
        ? segment.text.toUpperCase()
        : segment.text
            .replaceAll(/\s+/g, "")
            .toUpperCase()
            .replaceAll(/_XL(?:FN|WS|PM|UDF)\./g, "");
  return result;
}

const shiftColumn = (absolute: string, letters: string, delta: number) =>
  absolute ? columnNumber(letters) : columnNumber(letters) + delta;
const shiftRow = (absolute: string, digits: string, delta: number) =>
  absolute ? Number(digits) : Number(digits) + delta;
const inColumns = (column: number) => column >= 1 && column <= MAX_COLUMN;
const inRows = (row: number) => row >= 1 && row <= MAX_ROW;

/** Rewrites a shared formula's relative references for a cell `rows`/`columns` from its anchor. */
export function translateSharedFormula(formula: string, rows: number, columns: number): string {
  let result = "";
  for (const segment of formulaSegments(formula)) {
    if (!segment.code || segment.text.startsWith("'") || segment.text.startsWith("[")) {
      result += segment.text;
      continue;
    }
    const code = segment.text;
    let index = 0;
    while (index < code.length) {
      const char = code[index]!;
      const startsToken = index === 0 || !IDENTIFIER_CHAR.test(code[index - 1]!);
      if (startsToken) {
        CELL_REF.lastIndex = COLUMN_RANGE.lastIndex = ROW_RANGE.lastIndex = index;
        const cell = CELL_REF.exec(code);
        // Off the grid before shifting (ZZZ1), it is a defined name rather than a reference.
        if (cell && inColumns(columnNumber(cell[2] ?? "")) && inRows(Number(cell[4]))) {
          const [whole, colAbs = "", letters = "", rowAbs = "", digits = ""] = cell;
          const column = shiftColumn(colAbs, letters, columns);
          const row = shiftRow(rowAbs, digits, rows);
          result +=
            inColumns(column) && inRows(row)
              ? `${colAbs}${columnLetters(column)}${rowAbs}${row}`
              : "#REF!";
          index += whole.length;
          continue;
        }
        const columnRange = COLUMN_RANGE.exec(code);
        if (columnRange) {
          const [whole, fromAbs = "", from = "", toAbs = "", to = ""] = columnRange;
          const first = shiftColumn(fromAbs, from, columns);
          const last = shiftColumn(toAbs, to, columns);
          result +=
            inColumns(first) && inColumns(last)
              ? `${fromAbs}${columnLetters(first)}:${toAbs}${columnLetters(last)}`
              : "#REF!";
          index += whole.length;
          continue;
        }
        const rowRange = ROW_RANGE.exec(code);
        if (rowRange) {
          const [whole, fromAbs = "", from = "", toAbs = "", to = ""] = rowRange;
          const first = shiftRow(fromAbs, from, rows);
          const last = shiftRow(toAbs, to, rows);
          result += inRows(first) && inRows(last) ? `${fromAbs}${first}:${toAbs}${last}` : "#REF!";
          index += whole.length;
          continue;
        }
        // Function and defined names such as LOG10 or _xlfn.XLOOKUP are never references.
        const identifier = /[A-Za-z0-9_.$]+/y;
        identifier.lastIndex = index;
        const run = identifier.exec(code)?.[0] ?? char;
        result += run;
        index += run.length;
        continue;
      }
      result += char;
      index++;
    }
  }
  return result;
}

export interface XlsxCell {
  /** The cell's own `<f>`, or its shared group's anchor translated to it; no leading `=`. */
  readonly formula?: string;
  /** The value the app last calculated and saved, if any. */
  readonly value?: string | number | boolean;
}

interface WorkbookSheet {
  readonly name: string;
  readonly part: string | undefined;
}

function readXlsxSheets(pkg: LearnOoxmlPackage): ReadonlyArray<WorkbookSheet> {
  const part = packagePartLookup(pkg);
  const workbook = pkg.get(part("xl/workbook.xml"));
  if (workbook === undefined) return [];
  const targets = relationshipTargets(pkg.get(part("xl/_rels/workbook.xml.rels")), "xl");
  const sheets: WorkbookSheet[] = [];
  scanXml(workbook, {
    open: (tag, stack) => {
      if (tag.local !== "sheet" || stack.at(-2)?.local !== "sheets") return;
      const target = tag.relationshipId === undefined ? undefined : targets.get(tag.relationshipId);
      sheets.push({
        name: tag.attrs.name ?? "",
        part: target === undefined ? undefined : part(target),
      });
    },
  });
  return sheets;
}

function readSharedStrings(pkg: LearnOoxmlPackage): ReadonlyArray<string> {
  const source = pkg.get(packagePartLookup(pkg)("xl/sharedStrings.xml"));
  const strings: string[] = [];
  if (source === undefined) return strings;
  let current = "";
  scanXml(source, {
    open: (tag) => {
      if (tag.local === "si") current = "";
    },
    close: (tag) => {
      if (tag.local === "si") strings.push(current);
    },
    text: (text, stack) => {
      if (stack.at(-1)?.local === "t" && within(stack, "si") && !within(stack, "rPh"))
        current += text;
    },
  });
  return strings;
}

interface RawCell {
  readonly row: number;
  readonly column: number;
  readonly type: string | undefined;
  formula: string;
  formulaType: string | undefined;
  sharedIndex: string | undefined;
  hasFormula: boolean;
  value: string | undefined;
  inline: string;
}

function scanSheetCells(source: string, wanted: (ref: string) => boolean) {
  const cells = new Map<string, RawCell>();
  const anchors = new Map<string, { row: number; column: number; formula: string }>();
  const inlineText: string[] = [];
  let row = 0;
  let nextColumn = 1;
  let cell: RawCell | undefined;
  scanXml(source, {
    open: (tag) => {
      if (tag.local === "row") {
        row = Number(tag.attrs.r ?? row + 1);
        nextColumn = 1;
      } else if (tag.local === "c") {
        const match = /^([A-Za-z]{1,3})([0-9]+)$/.exec(tag.attrs.r ?? "");
        const column = match ? columnNumber(match[1]!) : nextColumn;
        if (match) row = Number(match[2]);
        nextColumn = column + 1;
        cell = {
          row,
          column,
          type: tag.attrs.t,
          formula: "",
          formulaType: undefined,
          sharedIndex: undefined,
          hasFormula: false,
          value: undefined,
          inline: "",
        };
      } else if (tag.local === "f" && cell !== undefined) {
        cell.hasFormula = true;
        cell.formulaType = tag.attrs.t;
        cell.sharedIndex = tag.attrs.si;
      } else if (tag.local === "v" && cell !== undefined) cell.value = "";
    },
    text: (text, stack) => {
      if (cell === undefined) return;
      const local = stack.at(-1)?.local;
      if (local === "f") cell.formula += text;
      else if (local === "v") cell.value = (cell.value ?? "") + text;
      else if (local === "t" && within(stack, "is") && !within(stack, "rPh")) cell.inline += text;
    },
    close: (tag) => {
      if (tag.local !== "c" || cell === undefined) return;
      const done = cell;
      cell = undefined;
      if (done.inline) inlineText.push(done.inline);
      // The anchor of a shared group carries the text; followers carry only `si`.
      if (done.formulaType === "shared" && done.sharedIndex !== undefined && done.formula.trim())
        anchors.set(done.sharedIndex, {
          row: done.row,
          column: done.column,
          formula: done.formula,
        });
      const ref = `${columnLetters(done.column)}${done.row}`;
      if (wanted(ref)) cells.set(ref, done);
    },
  });
  return { cells, anchors, inlineText };
}

function cellValue(cell: RawCell, strings: ReadonlyArray<string>): XlsxCell["value"] {
  if (cell.type === "inlineStr") return cell.inline;
  const raw = cell.value;
  if (raw === undefined || raw === "") return undefined;
  switch (cell.type) {
    case "s":
      return strings[Number(raw)];
    case "b":
      return raw.trim() === "1";
    case "str":
    case "e":
      return raw;
    default: {
      const number = Number(raw);
      return Number.isFinite(number) ? number : raw;
    }
  }
}

function resolveCell(
  cell: RawCell,
  anchors: ReadonlyMap<string, { row: number; column: number; formula: string }>,
  strings: ReadonlyArray<string>,
): XlsxCell {
  let formula = cell.formula.trim() ? cell.formula : undefined;
  if (formula === undefined && cell.formulaType === "shared" && cell.sharedIndex !== undefined) {
    const anchor = anchors.get(cell.sharedIndex);
    if (anchor !== undefined)
      formula = translateSharedFormula(
        anchor.formula,
        cell.row - anchor.row,
        cell.column - anchor.column,
      );
  }
  const value = cellValue(cell, strings);
  return {
    ...(formula === undefined ? {} : { formula: formula.trim().replace(/^=/, "") }),
    ...(value === undefined ? {} : { value }),
  };
}

const normalizeCellRef = (ref: string) => ref.replaceAll("$", "").toUpperCase();

/** One cell of a sheet, by name (case-insensitive) or the first sheet; undefined when absent. */
export function readXlsxCell(
  pkg: LearnOoxmlPackage,
  sheetName: string | undefined,
  ref: string,
): XlsxCell | undefined {
  const sheets = readXlsxSheets(pkg);
  const sheet =
    sheetName === undefined
      ? sheets[0]
      : sheets.find((candidate) => candidate.name.toLowerCase() === sheetName.toLowerCase());
  const source = sheet?.part === undefined ? undefined : pkg.get(sheet.part);
  if (source === undefined) return undefined;
  const target = normalizeCellRef(ref);
  const { cells, anchors } = scanSheetCells(source, (candidate) => candidate === target);
  const cell = cells.get(target);
  return cell === undefined ? undefined : resolveCell(cell, anchors, readSharedStrings(pkg));
}

export interface DocxHeading {
  readonly level: number;
  readonly text: string;
}

function headingStyleLevels(source: string | undefined) {
  const levels = new Map<string, number>();
  if (source === undefined) return levels;
  let styleId: string | undefined;
  scanXml(source, {
    open: (tag, stack) => {
      if (!WORD_NAMESPACES.has(tag.uri)) return;
      if (tag.local === "style") styleId = tag.attrs.styleId;
      if (styleId === undefined || !within(stack, "style")) return;
      const named = tag.local === "name" ? /^heading\s*([1-9])$/i.exec(tag.attrs.val ?? "") : null;
      if (named) levels.set(styleId, Number(named[1]));
      if (tag.local === "outlineLvl" && within(stack, "pPr") && !levels.has(styleId))
        levels.set(styleId, Number(tag.attrs.val) + 1);
    },
    close: (tag) => {
      if (tag.local === "style") styleId = undefined;
    },
  });
  return levels;
}

function scanDocx(pkg: LearnOoxmlPackage) {
  const part = packagePartLookup(pkg);
  const source = pkg.get(part("word/document.xml"));
  const headings: DocxHeading[] = [];
  const paragraphs: string[] = [];
  if (source === undefined) return { headings, paragraphs };
  const styles = headingStyleLevels(pkg.get(part("word/styles.xml")));
  const open: Array<{ style?: string | undefined; outline?: number | undefined; text: string }> =
    [];
  scanXml(source, {
    open: (tag, stack) => {
      if (!WORD_NAMESPACES.has(tag.uri)) return;
      const paragraph = open.at(-1);
      if (tag.local === "p") open.push({ text: "" });
      else if (paragraph !== undefined && stack.at(-2)?.local === "pPr") {
        if (tag.local === "pStyle") paragraph.style = tag.attrs.val;
        if (tag.local === "outlineLvl") paragraph.outline = Number(tag.attrs.val);
      } else if (paragraph !== undefined && (tag.local === "tab" || tag.local === "br"))
        paragraph.text += " ";
    },
    text: (text, stack) => {
      const tag = stack.at(-1);
      const paragraph = open.at(-1);
      if (paragraph !== undefined && tag?.local === "t" && WORD_NAMESPACES.has(tag.uri))
        paragraph.text += text;
    },
    close: (tag) => {
      if (tag.local !== "p" || !WORD_NAMESPACES.has(tag.uri)) return;
      const paragraph = open.pop();
      if (paragraph === undefined) return;
      const text = paragraph.text.replaceAll(/\s+/g, " ").trim();
      paragraphs.push(text);
      const styleLevel =
        paragraph.style === undefined
          ? undefined
          : (styles.get(paragraph.style) ??
            Number(/^heading([1-9])$/i.exec(paragraph.style)?.[1] ?? Number.NaN));
      const level =
        paragraph.outline !== undefined && paragraph.outline < 9
          ? paragraph.outline + 1
          : styleLevel;
      if (level !== undefined && Number.isInteger(level) && text) headings.push({ level, text });
    },
  });
  return { headings, paragraphs };
}

export const readDocxHeadings = (pkg: LearnOoxmlPackage): ReadonlyArray<DocxHeading> =>
  scanDocx(pkg).headings;

export interface PptxSlide {
  readonly title: string;
  /** Non-empty paragraphs outside the title placeholder. */
  readonly bullets: ReadonlyArray<string>;
  readonly text: ReadonlyArray<string>;
}

function scanSlide(source: string): PptxSlide {
  const shapes: Array<{ isTitle: boolean; paragraphs: string[] }> = [];
  let title = "";
  const bullets: string[] = [];
  const text: string[] = [];
  let paragraph: string | undefined;
  scanXml(source, {
    open: (tag, stack) => {
      if (tag.local === "sp") shapes.push({ isTitle: false, paragraphs: [] });
      else if (tag.local === "ph" && within(stack, "nvSpPr")) {
        const shape = shapes.at(-1);
        if (shape !== undefined)
          shape.isTitle = tag.attrs.type === "title" || tag.attrs.type === "ctrTitle";
      } else if (tag.local === "p" && within(stack, "txBody")) paragraph = "";
    },
    text: (value, stack) => {
      if (paragraph !== undefined && stack.at(-1)?.local === "t") paragraph += value;
    },
    close: (tag) => {
      if (tag.local === "p" && paragraph !== undefined) {
        const line = paragraph.replaceAll(/\s+/g, " ").trim();
        paragraph = undefined;
        if (!line) return;
        text.push(line);
        shapes.at(-1)?.paragraphs.push(line);
      } else if (tag.local === "sp") {
        const shape = shapes.pop();
        if (shape === undefined) return;
        if (shape.isTitle) title = [title, ...shape.paragraphs].filter(Boolean).join(" ");
        else bullets.push(...shape.paragraphs);
      }
    },
  });
  return { title, bullets, text };
}

export function readPptxSlides(pkg: LearnOoxmlPackage): ReadonlyArray<PptxSlide> {
  const part = packagePartLookup(pkg);
  const presentation = pkg.get(part("ppt/presentation.xml"));
  if (presentation === undefined) return [];
  const targets = relationshipTargets(pkg.get(part("ppt/_rels/presentation.xml.rels")), "ppt");
  const slides: PptxSlide[] = [];
  scanXml(presentation, {
    open: (tag, stack) => {
      if (tag.local !== "sldId" || stack.at(-2)?.local !== "sldIdLst") return;
      const target = tag.relationshipId === undefined ? undefined : targets.get(tag.relationshipId);
      const source = target === undefined ? undefined : pkg.get(part(target));
      slides.push(source === undefined ? { title: "", bullets: [], text: [] } : scanSlide(source));
    },
  });
  return slides;
}

type PackageKind = "xlsx" | "docx" | "pptx";

function packageKind(pkg: LearnOoxmlPackage): PackageKind | undefined {
  const part = packagePartLookup(pkg);
  if (pkg.has(part("xl/workbook.xml"))) return "xlsx";
  if (pkg.has(part("word/document.xml"))) return "docx";
  if (pkg.has(part("ppt/presentation.xml"))) return "pptx";
  return undefined;
}

function packageText(pkg: LearnOoxmlPackage, kind: PackageKind): string {
  const pieces: string[] = [];
  if (kind === "docx") pieces.push(...scanDocx(pkg).paragraphs);
  else if (kind === "pptx") for (const slide of readPptxSlides(pkg)) pieces.push(...slide.text);
  else {
    pieces.push(...readSharedStrings(pkg));
    for (const sheet of readXlsxSheets(pkg)) {
      const source = sheet.part === undefined ? undefined : pkg.get(sheet.part);
      if (source !== undefined) pieces.push(...scanSheetCells(source, () => false).inlineText);
    }
  }
  return pieces.join("\n").slice(0, MAX_CORPUS);
}

const KIND_FOR_ASSERTION = {
  "xlsx-cell": "xlsx",
  "docx-heading": "docx",
  "pptx-slide": "pptx",
} as const;
const KIND_NAMES = {
  xlsx: "an Excel workbook",
  docx: "a Word document",
  pptx: "a PowerPoint deck",
};

const quoteValue = (value: string | number | boolean) =>
  typeof value === "string" ? JSON.stringify(value) : String(value);
const foldText = (value: string) => value.replaceAll(/\s+/g, " ").trim().toLowerCase();

function gradeCell(
  pkg: LearnOoxmlPackage,
  assertion: Extract<LearnFileAssertion, { kind: "xlsx-cell" }>,
): LearnFileCriterion {
  const ref = normalizeCellRef(assertion.cell);
  const where = assertion.sheet === undefined ? ref : `${assertion.sheet}!${ref}`;
  const wants = [
    ...(assertion.formulaEquals === undefined
      ? []
      : [`formula is =${assertion.formulaEquals.replace(/^=/, "")}`]),
    ...(assertion.formulaContains === undefined
      ? []
      : [`formula contains ${assertion.formulaContains}`]),
    ...(assertion.valueEquals === undefined
      ? []
      : [`value is ${quoteValue(assertion.valueEquals)}`]),
  ];
  const label = `${where}: ${wants.length > 0 ? wants.join(", ") : "has content"}`.slice(0, 200);
  const fail = (detail: string): LearnFileCriterion => ({ label, passed: false, detail });
  if (
    assertion.sheet !== undefined &&
    !readXlsxSheets(pkg).some(
      (sheet) => sheet.name.toLowerCase() === assertion.sheet!.toLowerCase(),
    )
  )
    return fail(`There is no sheet named "${assertion.sheet}".`);
  const cell = readXlsxCell(pkg, assertion.sheet, ref) ?? {};
  const wantsFormula =
    assertion.formulaEquals !== undefined || assertion.formulaContains !== undefined;
  if (wantsFormula) {
    if (cell.formula === undefined)
      return fail(
        cell.value === undefined
          ? `${ref} is empty.`
          : `${ref} holds a typed value (${quoteValue(cell.value)}), not a formula.`,
      );
    const actual = canonicalLearnFormula(cell.formula);
    if (
      assertion.formulaEquals !== undefined &&
      actual !== canonicalLearnFormula(assertion.formulaEquals)
    )
      return fail(`The formula is =${cell.formula}.`);
    if (
      assertion.formulaContains !== undefined &&
      !actual.includes(canonicalLearnFormula(assertion.formulaContains))
    )
      return fail(`The formula is =${cell.formula}.`);
  }
  const expected = assertion.valueEquals;
  if (expected !== undefined) {
    const actual = cell.value;
    if (actual === undefined)
      return fail(
        cell.formula === undefined
          ? `${ref} is empty.`
          : `${ref} has no saved result. Save the file in your spreadsheet app, then check again.`,
      );
    const matches =
      typeof expected === "number"
        ? typeof actual === "number" &&
          Math.abs(actual - expected) <=
            (assertion.tolerance ?? 1e-9 * Math.max(1, Math.abs(expected)))
        : typeof expected === "boolean"
          ? actual === expected
          : String(actual).trim() === expected.trim();
    if (!matches) return fail(`The value is ${quoteValue(actual)}.`);
  }
  if (
    !wantsFormula &&
    expected === undefined &&
    cell.formula === undefined &&
    cell.value === undefined
  )
    return fail(`${ref} is empty.`);
  return { label, passed: true };
}

function grade(
  pkg: LearnOoxmlPackage,
  kind: PackageKind | undefined,
  assertion: LearnFileAssertion,
): LearnFileCriterion {
  if (assertion.kind === "text-contains") {
    const label = `Contains "${assertion.text}"`.slice(0, 200);
    const found =
      kind !== undefined && foldText(packageText(pkg, kind)).includes(foldText(assertion.text));
    return found ? { label, passed: true } : { label, passed: false, detail: "Not found." };
  }
  const expectedKind = KIND_FOR_ASSERTION[assertion.kind];
  if (kind !== expectedKind) {
    const label =
      assertion.kind === "xlsx-cell"
        ? `Cell ${normalizeCellRef(assertion.cell)}`
        : assertion.kind === "docx-heading"
          ? `Heading ${assertion.level}`
          : `Slide ${assertion.index}`;
    return { label, passed: false, detail: `This file is not ${KIND_NAMES[expectedKind]}.` };
  }
  if (assertion.kind === "xlsx-cell") return gradeCell(pkg, assertion);
  if (assertion.kind === "docx-heading") {
    const label = `Heading ${assertion.level} contains "${assertion.textContains}"`.slice(0, 200);
    const wanted = foldText(assertion.textContains);
    const found = readDocxHeadings(pkg).some(
      (heading) => heading.level === assertion.level && foldText(heading.text).includes(wanted),
    );
    return found ? { label, passed: true } : { label, passed: false, detail: "No such heading." };
  }
  const wants = [
    ...(assertion.titleContains === undefined
      ? []
      : [`title contains "${assertion.titleContains}"`]),
    ...(assertion.minBullets === undefined ? [] : [`at least ${assertion.minBullets} bullets`]),
  ];
  const label =
    `Slide ${assertion.index}${wants.length > 0 ? `: ${wants.join(", ")}` : " exists"}`.slice(
      0,
      200,
    );
  const slide = readPptxSlides(pkg)[assertion.index - 1];
  if (slide === undefined) return { label, passed: false, detail: "The deck has fewer slides." };
  if (
    assertion.titleContains !== undefined &&
    !foldText(slide.title).includes(foldText(assertion.titleContains))
  )
    return { label, passed: false, detail: `The title is "${slide.title}".` };
  if (assertion.minBullets !== undefined && slide.bullets.length < assertion.minBullets)
    return { label, passed: false, detail: `The slide has ${slide.bullets.length}.` };
  return { label, passed: true };
}

function gradeLearnOoxml(
  pkg: LearnOoxmlPackage,
  assertions: ReadonlyArray<LearnFileAssertion>,
): ReadonlyArray<LearnFileCriterion> {
  const kind = packageKind(pkg);
  return assertions.map((assertion) => grade(pkg, kind, assertion));
}

const isMissing = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "ENOENT" || error.code === "ENOTDIR");

/** Reads and grades one file; every failure to read it becomes an `unreadable` verdict. */
export async function verifyLearnFile(
  path: string,
  assertions: ReadonlyArray<LearnFileAssertion>,
): Promise<LearnFileVerdict> {
  let pkg: LearnOoxmlPackage;
  try {
    pkg = await readLearnOoxmlPackage(path);
  } catch (error) {
    if (isMissing(error)) return { kind: "missing" };
    return {
      kind: "unreadable",
      detail:
        error instanceof PackageLimitError
          ? "The file expands past the safe size limits."
          : "This is not a readable .xlsx, .docx or .pptx file. Save it in that format, without a password, and check again.",
    };
  }
  try {
    return { kind: "graded", criteria: gradeLearnOoxml(pkg, assertions) };
  } catch (error) {
    return {
      kind: "unreadable",
      detail:
        error instanceof PackageLimitError
          ? "The file's XML is nested too deeply to check."
          : "The file's XML is damaged.",
    };
  }
}

/** `__learn-file-check <path>`: assertions arrive as JSON on stdin; the verdict leaves on stdout. */
export async function runLearnFileCheckWorker(path: string, input: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of input) chunks.push(chunk);
  // The parent decoded these with `LearnFileCheckSpec` before spawning this worker.
  const assertions = JSON.parse(
    Buffer.concat(chunks).toString("utf8"),
  ) as ReadonlyArray<LearnFileAssertion>;
  return JSON.stringify(await verifyLearnFile(path, assertions));
}
