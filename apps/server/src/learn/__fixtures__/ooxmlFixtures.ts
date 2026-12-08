// @effect-diagnostics nodeBuiltinImport:off -- test fixtures write real ZIP bytes.
import * as NodeZlib from "node:zlib";

/**
 * Deterministic OOXML packages for the Learn file checker. No spreadsheet app runs in CI, so the
 * workbooks reproduce the XML each app writes (Excel's shared formulas and `_xlfn.` prefixes,
 * LibreOffice's explicit `t="n"` formulas, a Sheets-style export without cached values) instead of
 * committing opaque binaries.
 */

interface ZipEntry {
  readonly name: string;
  readonly data: string | Uint8Array;
  readonly encrypted?: boolean;
}

function buildZip(entries: ReadonlyArray<ZipEntry>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const raw =
      typeof entry.data === "string" ? Buffer.from(entry.data, "utf8") : Buffer.from(entry.data);
    const compressed = NodeZlib.deflateRawSync(raw, { level: 9 });
    const crc = NodeZlib.crc32(raw);
    const name = Buffer.from(entry.name, "utf8");
    const flags = entry.encrypted ? 1 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Uncompressed:compressed size of one entry in a package built by `buildZip`. */
export function entryRatio(zip: Buffer, name: string): number {
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const compressed = zip.readUInt32LE(offset + 18);
    const size = zip.readUInt32LE(offset + 22);
    const nameLength = zip.readUInt16LE(offset + 26);
    if (zip.toString("utf8", offset + 30, offset + 30 + nameLength) === name)
      return size / compressed;
    offset += 30 + nameLength + compressed;
  }
  throw new Error(`No entry ${name}`);
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PRESENTATION_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export interface SheetSource {
  readonly name: string;
  /** The `<sheetData>` children. */
  readonly rows: string;
}

function xlsx(sheets: ReadonlyArray<SheetSource>, sharedStrings: ReadonlyArray<string> = []) {
  return buildZip([
    {
      name: "[Content_Types].xml",
      data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    },
    {
      name: "xl/workbook.xml",
      data: `${XML}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${REL_NS}"><sheets>${sheets
        .map(
          (sheet, index) =>
            `<sheet name="${escape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
        )
        .join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: `${XML}<Relationships xmlns="${PACKAGE_REL_NS}">${sheets
        .map(
          (_, index) =>
            `<Relationship Id="rId${index + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
        )
        .join("")}</Relationships>`,
    },
    {
      name: "xl/sharedStrings.xml",
      data: `${XML}<sst xmlns="${SPREADSHEET_NS}" count="${sharedStrings.length}">${sharedStrings
        .map((text) => `<si><t>${escape(text)}</t></si>`)
        .join("")}</sst>`,
    },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: `${XML}<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${REL_NS}"><sheetData>${sheet.rows}</sheetData></worksheet>`,
    })),
  ]);
}

const HEADER_ROW =
  '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>';
const STRINGS = ["Qty", "Price", "Total", "Lookup"];

/** Excel: dragged-down totals share one formula, and new functions carry `_xlfn.`. */
export const excelWorkbook = () =>
  xlsx(
    [
      {
        name: "Orders",
        rows: `${HEADER_ROW}
<row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>5</v></c><c r="C2"><f t="shared" ref="C2:C4" si="0">A2*B2</f><v>10</v></c><c r="D2"><f>_xlfn.XLOOKUP("Qty",$A$1:$C$1,A2:C2)</f><v>2</v></c></row>
<row r="3"><c r="A3"><v>3</v></c><c r="B3"><v>4</v></c><c r="C3"><f t="shared" si="0"/><v>12</v></c></row>
<row r="4"><c r="A4"><v>1</v></c><c r="B4"><v>7</v></c><c r="C4"><f t="shared" si="0"/><v>7</v></c></row>
<row r="5"><c r="C5"><f>SUM(C2:C4)</f><v>29</v></c><c r="D5"><v>29</v></c></row>`,
      },
    ],
    STRINGS,
  );

/** LibreOffice: every formula written out with `t="n"` and `aca`, no shared groups. */
export const libreOfficeWorkbook = () =>
  xlsx(
    [
      {
        name: "Orders",
        rows: `${HEADER_ROW}
<row r="2"><c r="A2" s="0" t="n"><v>2</v></c><c r="B2" s="0" t="n"><v>5</v></c><c r="C2" s="0" t="n"><f aca="false">A2*B2</f><v>10</v></c><c r="D2" s="0" t="n"><f aca="false">_xlfn.XLOOKUP("Qty",$A$1:$C$1,A2:C2)</f><v>2</v></c></row>
<row r="3"><c r="A3" s="0" t="n"><v>3</v></c><c r="B3" s="0" t="n"><v>4</v></c><c r="C3" s="0" t="n"><f aca="false">A3*B3</f><v>12</v></c></row>
<row r="4"><c r="A4" s="0" t="n"><v>1</v></c><c r="B4" s="0" t="n"><v>7</v></c><c r="C4" s="0" t="n"><f aca="false">A4*B4</f><v>7</v></c></row>
<row r="5"><c r="C5" s="0" t="n"><f aca="false">SUM(C2:C4)</f><v>29</v></c><c r="D5" s="0" t="n"><v>29</v></c></row>`,
      },
    ],
    STRINGS,
  );

/** No cached results (as an export that never recalculated), plus spacing, case and a stray `=`. */
export const sheetsWorkbook = () =>
  xlsx(
    [
      {
        name: "Orders",
        rows: `${HEADER_ROW}
<row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>5</v></c><c r="C2"><f>=a2 * b2</f><v></v></c><c r="D2"><f>XLOOKUP("Qty", $A$1:$C$1, A2:C2)</f></c></row>
<row r="3"><c r="A3"><v>3</v></c><c r="B3"><v>4</v></c><c r="C3"><f>A3*B3</f></c></row>
<row r="4"><c r="A4"><v>1</v></c><c r="B4"><v>7</v></c><c r="C4"><f>A4*B4</f></c></row>
<row r="5"><c r="C5"><f>sum(C2:C4)</f></c><c r="D5"><v>29</v></c></row>`,
      },
    ],
    STRINGS,
  );

/** A wide shared group anchored mid-sheet, with absolute anchors that must not move. */
export const sharedFormulaWorkbook = () =>
  xlsx([
    {
      name: "Grid",
      rows: `<row r="2"><c r="B2"><v>1</v></c><c r="C2"><f t="shared" ref="C2:E4" si="3">B2+$B$2+B$1+$A2+SUM(B:B)+_xlfn.IFS(B2&gt;0,"B2",TRUE,0)</f><v>0</v></c><c r="D2"><f t="shared" si="3"/><v>0</v></c></row>
<row r="4"><c r="E4"><f t="shared" si="3"/><v>0</v></c></row>`,
    },
  ]);

/** Repeated dragged-down rows compress ~300x; the chat reader's 200x limit would refuse this. */
export function denseWorkbook() {
  const repeated = '<row><c><v>1</v></c><c><f t="shared" si="0"/><v>2</v></c></row>'.repeat(30_000);
  return xlsx([
    {
      name: "Data",
      rows: `<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B30001" si="0">A1*2</f><v>2</v></c></row>${repeated}${Array.from(
        { length: 240 },
        (_, index) =>
          `<row r="${index + 30_002}"><c r="C${index + 30_002}"><v>${(index * 7919) % 1009}</v></c></row>`,
      ).join("")}`,
    },
  ]);
}

/** Valid XML whose one sheet inflates ~1000x: a classic decompression bomb. */
export const bombWorkbook = () => xlsx([{ name: "Bomb", rows: " ".repeat(8 * 1024 * 1024) }]);

/** An encrypted Office file and a legacy `.xls` are both OLE compound files, not ZIPs. */
export const compoundFile = () => {
  const bytes = Buffer.alloc(1024);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(bytes);
  return bytes;
};

/** A ZIP whose workbook entry sets the traditional-encryption flag. */
export const zipCryptoWorkbook = () =>
  buildZip([{ name: "xl/workbook.xml", data: `${XML}<workbook/>`, encrypted: true }]);

export const docx = () =>
  buildZip([
    {
      name: "word/styles.xml",
      data: `${XML}<w:styles xmlns:w="${WORD_NS}"><w:style w:type="paragraph" w:styleId="Berschrift1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Custom2"><w:name w:val="Section"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style></w:styles>`,
    },
    {
      name: "word/document.xml",
      data: `${XML}<w:document xmlns:w="${WORD_NS}" xmlns:a="${DRAWING_NS}"><w:body>
<w:p><w:pPr><w:pStyle w:val="Berschrift1"/></w:pPr><w:r><w:t>Quarterly </w:t></w:r><w:r><w:t>Report</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Custom2"/></w:pPr><w:r><w:t>Revenue by region</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>Notes</w:t></w:r></w:p>
<w:p><w:r><w:t>Body text mentions the forecast.</w:t></w:r></w:p>
<a:p><a:r><a:t>Chart label</a:t></a:r></a:p>
</w:body></w:document>`,
    },
  ]);

export const pptx = () =>
  buildZip([
    {
      name: "ppt/presentation.xml",
      data: `${XML}<p:presentation xmlns:p="${PRESENTATION_NS}" xmlns:r="${REL_NS}"><p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId8"/></p:sldIdLst></p:presentation>`,
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      data: `${XML}<Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId8" Type="${REL_NS}/slide" Target="slides/slide2.xml"/><Relationship Id="rId7" Type="${REL_NS}/slide" Target="/ppt/slides/slide1.xml"/></Relationships>`,
    },
    {
      name: "ppt/slides/slide1.xml",
      data: slide("Launch Plan", ["Goals", "", "Timeline", "Budget"]),
    },
    { name: "ppt/slides/slide2.xml", data: slide("Risks", ["Supply"]) },
  ]);

function slide(title: string, bullets: ReadonlyArray<string>) {
  const paragraph = (text: string) =>
    `<a:p>${text ? `<a:r><a:t>${escape(text)}</a:t></a:r>` : ""}</a:p>`;
  return `${XML}<p:sld xmlns:p="${PRESENTATION_NS}" xmlns:a="${DRAWING_NS}"><p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody>${paragraph(title)}</p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody>${bullets.map(paragraph).join("")}</p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>`;
}
