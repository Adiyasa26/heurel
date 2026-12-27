// oxlint-disable effecttsgo/node-builtin-import -- Tests write real OOXML packages to a temp folder.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { LearnFileAssertion } from "@heurel/contracts/learn";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import * as Fixtures from "./__fixtures__/ooxmlFixtures.ts";
import {
  canonicalLearnFormula,
  readDocxHeadings,
  readLearnOoxmlPackage,
  readPptxSlides,
  readXlsxCell,
  translateSharedFormula,
  verifyLearnFile,
} from "./learnOoxml.ts";
import { archive } from "../provider/ooxmlPackage.ts";

let folder = "";
const write = async (name: string, bytes: Buffer) => {
  const path = NodePath.join(folder, name);
  await NodeFSP.writeFile(path, bytes);
  return path;
};

beforeAll(async () => {
  folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "heurel-learn-ooxml-"));
});
afterAll(async () => {
  await NodeFSP.rm(folder, { recursive: true, force: true });
});

describe("canonicalLearnFormula", () => {
  it.each([
    ["=_xlfn.XLOOKUP(A1, B:B, C:C)", "XLOOKUP(A1,B:B,C:C)"],
    ["_xlfn._xlws.SORT(a1:a9)", "SORT(A1:A9)"],
    ['=IF(a1="Yes Sir", 1, 0)', 'IF(A1="Yes Sir",1,0)'],
    ["LET(_xlpm.x, 2, _xlpm.x*3)", "LET(X,2,X*3)"],
    ["SUM('my sheet'!a1:a3)", "SUM('MY SHEET'!A1:A3)"],
  ])("%s → %s", (formula, canonical) => {
    expect(canonicalLearnFormula(formula)).toBe(canonical);
  });
});

describe("translateSharedFormula", () => {
  it("moves relative references by the offset from the anchor and keeps $ anchors", () => {
    expect(translateSharedFormula("A2*B2", 2, 0)).toBe("A4*B4");
    expect(translateSharedFormula("B2+$B$2+B$1+$A2", 1, 2)).toBe("D3+$B$2+D$1+$A3");
    expect(translateSharedFormula("SUM(B:B)+SUM(2:3)", 1, 1)).toBe("SUM(C:C)+SUM(3:4)");
  });

  it("never rewrites function names, strings, sheet names or structured references", () => {
    expect(translateSharedFormula("LOG10(A1)&\"A1\"&Sheet1!A1&'Q1 2024'!B2", 1, 1)).toBe(
      "LOG10(B2)&\"A1\"&Sheet1!B2&'Q1 2024'!C3",
    );
    expect(translateSharedFormula("_xlfn.XLOOKUP(A1,Table1[Col1],ATAN2(1,2))", 1, 0)).toBe(
      "_xlfn.XLOOKUP(A2,Table1[Col1],ATAN2(1,2))",
    );
  });

  it("turns a reference pushed off the sheet into #REF!", () => {
    expect(translateSharedFormula("A1+B5", -1, 0)).toBe("#REF!+B4");
  });

  it("leaves defined names shaped like references that are off the grid", () => {
    expect(translateSharedFormula("A0+ZZZ1+XFE2*B2", 1, 1)).toBe("A0+ZZZ1+XFE2*C3");
    expect(translateSharedFormula("SUM(A0,ZZZ1)", -1, -1)).toBe("SUM(A0,ZZZ1)");
  });
});

describe("readXlsxCell (OX1)", () => {
  it("reads <f> even when a cached <v> is present", async () => {
    const pkg = await readLearnOoxmlPackage(await write("excel.xlsx", Fixtures.excelWorkbook()));
    expect(readXlsxCell(pkg, "Orders", "C5")).toEqual({ formula: "SUM(C2:C4)", value: 29 });
    expect(readXlsxCell(pkg, "orders", "$D$2")).toEqual({
      formula: '_xlfn.XLOOKUP("Qty",$A$1:$C$1,A2:C2)',
      value: 2,
    });
  });

  it("resolves shared-formula followers from their anchor", async () => {
    const pkg = await readLearnOoxmlPackage(await write("excel.xlsx", Fixtures.excelWorkbook()));
    expect(readXlsxCell(pkg, undefined, "C3")).toEqual({ formula: "A3*B3", value: 12 });
    expect(readXlsxCell(pkg, undefined, "C4")).toEqual({ formula: "A4*B4", value: 7 });
  });

  it("resolves a two-dimensional shared group, keeping absolute anchors", async () => {
    const pkg = await readLearnOoxmlPackage(
      await write("shared.xlsx", Fixtures.sharedFormulaWorkbook()),
    );
    expect(readXlsxCell(pkg, "Grid", "E4")?.formula).toBe(
      'D4+$B$2+D$1+$A4+SUM(D:D)+_xlfn.IFS(D4>0,"B2",TRUE,0)',
    );
    expect(readXlsxCell(pkg, "Grid", "D2")?.formula).toBe(
      'C2+$B$2+C$1+$A2+SUM(C:C)+_xlfn.IFS(C2>0,"B2",TRUE,0)',
    );
  });

  it("returns shared strings for text cells and nothing for missing cells", async () => {
    const pkg = await readLearnOoxmlPackage(await write("excel.xlsx", Fixtures.excelWorkbook()));
    expect(readXlsxCell(pkg, undefined, "C1")).toEqual({ value: "Total" });
    expect(readXlsxCell(pkg, undefined, "Z99")).toBeUndefined();
    expect(readXlsxCell(pkg, "Nope", "A1")).toBeUndefined();
  });
});

describe("documents and slides", () => {
  it("finds headings by style name, outline level, or built-in style id", async () => {
    const pkg = await readLearnOoxmlPackage(await write("report.docx", Fixtures.docx()));
    expect(readDocxHeadings(pkg)).toEqual([
      { level: 1, text: "Quarterly Report" },
      { level: 2, text: "Revenue by region" },
      { level: 3, text: "Notes" },
    ]);
  });

  it("orders slides by the presentation, not by part name", async () => {
    const pkg = await readLearnOoxmlPackage(await write("deck.pptx", Fixtures.pptx()));
    expect(readPptxSlides(pkg).map(({ title, bullets }) => ({ title, bullets }))).toEqual([
      { title: "Launch Plan", bullets: ["Goals", "Timeline", "Budget"] },
      { title: "Risks", bullets: ["Supply"] },
    ]);
  });
});

const totals: ReadonlyArray<LearnFileAssertion> = [
  { kind: "xlsx-cell", sheet: "Orders", cell: "C4", formulaEquals: "=A4*B4" },
  { kind: "xlsx-cell", cell: "C5", formulaContains: "sum(c2:c4)", valueEquals: 29 },
  { kind: "xlsx-cell", cell: "D2", formulaContains: "XLOOKUP(" },
];

describe("verifyLearnFile", () => {
  it.each([
    ["Excel", Fixtures.excelWorkbook],
    ["LibreOffice", Fixtures.libreOfficeWorkbook],
  ])("gives the same verdict for the workbook as %s writes it (S1)", async (app, build) => {
    const verdict = await verifyLearnFile(await write(`${app}.xlsx`, build()), totals);
    expect(verdict).toEqual({
      kind: "graded",
      criteria: [
        { label: "Orders!C4: formula is =A4*B4", passed: true },
        { label: "C5: formula contains sum(c2:c4), value is 29", passed: true },
        { label: "D2: formula contains XLOOKUP(", passed: true },
      ],
    });
  });

  it("passes formula assertions without cached values, and says so for value ones (S2)", async () => {
    const path = await write("sheets.xlsx", Fixtures.sheetsWorkbook());
    const verdict = await verifyLearnFile(path, totals);
    expect(verdict).toEqual({
      kind: "graded",
      criteria: [
        { label: "Orders!C4: formula is =A4*B4", passed: true },
        {
          label: "C5: formula contains sum(c2:c4), value is 29",
          passed: false,
          detail:
            "C5 has no saved result. Save the file in your spreadsheet app, then check again.",
        },
        { label: "D2: formula contains XLOOKUP(", passed: true },
      ],
    });
  });

  it("fails a formula assertion on a typed value, even when the value is right (S3)", async () => {
    const path = await write("typed.xlsx", Fixtures.excelWorkbook());
    const verdict = await verifyLearnFile(path, [
      { kind: "xlsx-cell", cell: "D5", formulaContains: "SUM(", valueEquals: 29 },
      { kind: "xlsx-cell", cell: "D5", valueEquals: 29 },
      { kind: "xlsx-cell", cell: "C3", formulaEquals: "A2*B2" },
    ]);
    expect(verdict).toEqual({
      kind: "graded",
      criteria: [
        {
          label: "D5: formula contains SUM(, value is 29",
          passed: false,
          detail: "D5 holds a typed value (29), not a formula.",
        },
        { label: "D5: value is 29", passed: true },
        { label: "C3: formula is =A2*B2", passed: false, detail: "The formula is =A3*B3." },
      ],
    });
  });

  it("grades documents, decks, text and the wrong kind of file", async () => {
    const docxPath = await write("graded.docx", Fixtures.docx());
    const pptxPath = await write("graded.pptx", Fixtures.pptx());
    expect(
      await verifyLearnFile(docxPath, [
        { kind: "docx-heading", level: 2, textContains: "REVENUE" },
        { kind: "docx-heading", level: 1, textContains: "Notes" },
        { kind: "text-contains", text: "the forecast" },
        { kind: "pptx-slide", index: 1 },
      ]),
    ).toEqual({
      kind: "graded",
      criteria: [
        { label: 'Heading 2 contains "REVENUE"', passed: true },
        { label: 'Heading 1 contains "Notes"', passed: false, detail: "No such heading." },
        { label: 'Contains "the forecast"', passed: true },
        { label: "Slide 1", passed: false, detail: "This file is not a PowerPoint deck." },
      ],
    });
    expect(
      await verifyLearnFile(pptxPath, [
        { kind: "pptx-slide", index: 1, titleContains: "launch", minBullets: 3 },
        { kind: "pptx-slide", index: 2, minBullets: 2 },
        { kind: "pptx-slide", index: 3 },
      ]),
    ).toEqual({
      kind: "graded",
      criteria: [
        { label: 'Slide 1: title contains "launch", at least 3 bullets', passed: true },
        { label: "Slide 2: at least 2 bullets", passed: false, detail: "The slide has 1." },
        { label: "Slide 3 exists", passed: false, detail: "The deck has fewer slides." },
      ],
    });
  });

  it("accepts a ~300x workbook but refuses a ~1000x bomb without inflating it (S8′)", async () => {
    const dense = Fixtures.denseWorkbook();
    const ratio = Fixtures.entryRatio(dense, "xl/worksheets/sheet1.xml");
    expect(ratio).toBeGreaterThan(200);
    expect(ratio).toBeLessThan(500);
    const densePath = await write("dense.xlsx", dense);
    await expect(archive(densePath)).rejects.toThrow("Archive limit");
    expect(
      await verifyLearnFile(densePath, [
        { kind: "xlsx-cell", cell: "B30001", formulaEquals: "A30001*2" },
      ]),
    ).toEqual({
      kind: "graded",
      criteria: [{ label: "B30001: formula is =A30001*2", passed: true }],
    });

    const bomb = Fixtures.bombWorkbook();
    expect(Fixtures.entryRatio(bomb, "xl/worksheets/sheet1.xml")).toBeGreaterThan(500);
    const heapBefore = process.memoryUsage().heapUsed;
    expect(
      await verifyLearnFile(await write("bomb.xlsx", bomb), [{ kind: "text-contains", text: "x" }]),
    ).toEqual({ kind: "unreadable", detail: "The file expands past the safe size limits." });
    expect(process.memoryUsage().heapUsed - heapBefore).toBeLessThan(8 * 1024 * 1024);
  });

  it("reports encrypted, legacy binary, corrupt and missing files without throwing", async () => {
    const assertions: ReadonlyArray<LearnFileAssertion> = [{ kind: "text-contains", text: "x" }];
    const unreadable = {
      kind: "unreadable",
      detail:
        "This is not a readable .xlsx, .docx or .pptx file. Save it in that format, without a password, and check again.",
    };
    expect(
      await verifyLearnFile(await write("locked.xlsx", Fixtures.compoundFile()), assertions),
    ).toEqual(unreadable);
    expect(
      await verifyLearnFile(await write("legacy.xls", Fixtures.compoundFile()), assertions),
    ).toEqual(unreadable);
    expect(
      await verifyLearnFile(
        await write("zipcrypto.xlsx", Fixtures.zipCryptoWorkbook()),
        assertions,
      ),
    ).toEqual(unreadable);
    expect(
      await verifyLearnFile(
        await write("torn.xlsx", Fixtures.excelWorkbook().subarray(0, 200)),
        assertions,
      ),
    ).toEqual(unreadable);
    expect(await verifyLearnFile(NodePath.join(folder, "absent.xlsx"), assertions)).toEqual({
      kind: "missing",
    });
  });
});
