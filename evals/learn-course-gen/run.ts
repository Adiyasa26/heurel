#!/usr/bin/env node
// An eval CLI runner that grades generated course directories on disk.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- The CLI reads course directories on disk and stamps its report outside an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { getLearnCourseGenCase, LEARN_COURSE_GEN_CASES } from "./cases.ts";
import { gradeGeneratedCourse, type LearnCourseEvalResult } from "./grade.ts";

export interface LearnCourseRunDescriptor {
  readonly caseId: string;
  readonly model: string;
  readonly courseRoot: string;
}

export interface LearnCourseEvalDelta {
  readonly caseId: string;
  readonly model: string;
  readonly currentScore: number;
  readonly baselineScore?: number | undefined;
  readonly delta?: number | undefined;
  readonly currentPassed: boolean;
  readonly baselinePassed?: boolean | undefined;
}

export interface LearnCourseBatchReport {
  readonly generatedAt: string;
  readonly dryRunChecks: boolean;
  readonly results: ReadonlyArray<LearnCourseEvalResult>;
  /** Folders in the runs directory that name no known case, so nothing in them was graded. */
  readonly skippedDirs: ReadonlyArray<string>;
  readonly deltas: ReadonlyArray<LearnCourseEvalDelta>;
  readonly summary: {
    readonly totalRuns: number;
    readonly passedRuns: number;
    readonly averageScore: number;
    readonly averageDelta?: number | undefined;
  };
}

function roundScore(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatSignedDelta(delta: number): string {
  const rounded = roundScore(delta);
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRunDirectoryMeta(runDir: string): LearnCourseRunDescriptor | null {
  const resolvedDir = NodePath.resolve(runDir);
  const metaPath = NodePath.join(resolvedDir, "eval-meta.json");
  let caseId: string | undefined;
  let model: string | undefined;
  let courseRoot = resolvedDir;

  if (NodeFS.existsSync(metaPath)) {
    try {
      const parsed: unknown = JSON.parse(NodeFS.readFileSync(metaPath, "utf8"));
      if (isRecord(parsed)) {
        if (typeof parsed.caseId === "string" && parsed.caseId.trim().length > 0) {
          caseId = parsed.caseId.trim();
        } else if (typeof parsed.case === "string" && parsed.case.trim().length > 0) {
          caseId = parsed.case.trim();
        }
        if (typeof parsed.model === "string" && parsed.model.trim().length > 0) {
          model = parsed.model.trim();
        }
        if (typeof parsed.courseDir === "string" && parsed.courseDir.trim().length > 0) {
          courseRoot = NodePath.resolve(resolvedDir, parsed.courseDir.trim());
        }
      }
    } catch {
      // Fall back to directory naming when eval-meta.json is malformed.
    }
  }

  const baseName = NodePath.basename(resolvedDir);
  const separatorIndex = baseName.indexOf("__");
  if (separatorIndex > 0) {
    caseId ??= baseName.slice(0, separatorIndex);
    model ??= baseName.slice(separatorIndex + 2) || "unknown";
  }

  if (caseId === undefined || getLearnCourseGenCase(caseId) === undefined) {
    return null;
  }
  return {
    caseId,
    model: model ?? "unknown",
    courseRoot,
  };
}

export function computeBaselineDeltas(
  results: ReadonlyArray<LearnCourseEvalResult>,
  baselineResults?: ReadonlyArray<LearnCourseEvalResult>,
): ReadonlyArray<LearnCourseEvalDelta> {
  if (baselineResults === undefined || baselineResults.length === 0) {
    return results.map((result) => ({
      caseId: result.caseId,
      model: result.model,
      currentScore: result.totalScore,
      currentPassed: result.passed,
    }));
  }

  const byCaseAndModel = new Map<string, LearnCourseEvalResult>();
  const byCaseOnly = new Map<string, Array<LearnCourseEvalResult>>();
  for (const row of baselineResults) {
    byCaseAndModel.set(`${row.caseId}::${row.model}`, row);
    const list = byCaseOnly.get(row.caseId) ?? [];
    list.push(row);
    byCaseOnly.set(row.caseId, list);
  }

  return results.map((result) => {
    const exact = byCaseAndModel.get(`${result.caseId}::${result.model}`);
    const caseMatches = byCaseOnly.get(result.caseId);
    const matched = exact ?? (caseMatches?.length === 1 ? caseMatches[0] : undefined);
    if (matched === undefined) {
      return {
        caseId: result.caseId,
        model: result.model,
        currentScore: result.totalScore,
        currentPassed: result.passed,
      };
    }
    return {
      caseId: result.caseId,
      model: result.model,
      currentScore: result.totalScore,
      baselineScore: matched.totalScore,
      delta: roundScore(result.totalScore - matched.totalScore),
      currentPassed: result.passed,
      baselinePassed: matched.passed,
    };
  });
}

export function buildBatchReport(
  results: ReadonlyArray<LearnCourseEvalResult>,
  options: {
    readonly dryRunChecks: boolean;
    readonly baselineResults?: ReadonlyArray<LearnCourseEvalResult> | undefined;
    readonly skippedDirs?: ReadonlyArray<string> | undefined;
    readonly generatedAt?: string | undefined;
  },
): LearnCourseBatchReport {
  const deltas = computeBaselineDeltas(results, options.baselineResults);
  const totalRuns = results.length;
  const passedRuns = results.filter((row) => row.passed).length;
  const averageScore =
    totalRuns > 0
      ? roundScore(results.reduce((sum, row) => sum + row.totalScore, 0) / totalRuns)
      : 0;
  const numericDeltas = deltas
    .map((entry) => entry.delta)
    .filter((delta): delta is number => delta !== undefined);
  const averageDelta =
    numericDeltas.length > 0
      ? roundScore(numericDeltas.reduce((sum, d) => sum + d, 0) / numericDeltas.length)
      : undefined;

  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    dryRunChecks: options.dryRunChecks,
    results,
    skippedDirs: options.skippedDirs ?? [],
    deltas,
    summary: {
      totalRuns,
      passedRuns,
      averageScore,
      ...(averageDelta === undefined ? {} : { averageDelta }),
    },
  };
}

export function formatSummaryMarkdown(report: LearnCourseBatchReport): string {
  const hasBaseline = report.deltas.some((entry) => entry.baselineScore !== undefined);
  const lines: string[] = [
    "# Learn Course Generation Eval Summary",
    "",
    `- **Runs:** ${report.summary.passedRuns}/${report.summary.totalRuns} passed (pass threshold: >= 90/100 and 0 critical failures)`,
    `- **Average score:** ${report.summary.averageScore}/100`,
    `- **Dry-run starter checks:** ${report.dryRunChecks ? "enabled" : "disabled"}`,
  ];
  if (report.summary.averageDelta !== undefined) {
    lines.push(
      `- **Average delta vs baseline:** ${formatSignedDelta(report.summary.averageDelta)}`,
    );
  }
  if (report.skippedDirs.length > 0) {
    lines.push(
      `- **NOT GRADED (no known case):** ${report.skippedDirs.map((name) => `\`${name}\``).join(", ")}`,
    );
  }
  lines.push("");

  if (hasBaseline) {
    lines.push(
      "| Case | Model | Score | Verdict | Baseline | Delta | Critical | Warnings |",
      "| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |",
    );
  } else {
    lines.push(
      "| Case | Model | Score | Verdict | Nodes | Kinds | Critical | Warnings |",
      "| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |",
    );
  }

  for (let i = 0; i < report.results.length; i += 1) {
    const row = report.results[i]!;
    const delta = report.deltas[i];
    const verdict = row.passed ? "PASS" : "FAIL";
    if (hasBaseline) {
      const baselineCell =
        delta?.baselineScore !== undefined ? `${delta.baselineScore}/100` : "n/a";
      const deltaCell = delta?.delta !== undefined ? formatSignedDelta(delta.delta) : "n/a";
      lines.push(
        `| ${row.caseId} | ${row.model} | ${row.totalScore}/100 | ${verdict} | ${baselineCell} | ${deltaCell} | ${row.criticalFailures.length} | ${row.warnings.length} |`,
      );
    } else {
      lines.push(
        `| ${row.caseId} | ${row.model} | ${row.totalScore}/100 | ${verdict} | ${row.stats.nodeCount} | ${row.stats.distinctKinds} | ${row.criticalFailures.length} | ${row.warnings.length} |`,
      );
    }
  }

  if (report.results.length > 0) {
    const firstDims = report.results[0]!.dimensions;
    lines.push("", "## Dimension Breakdown", "");
    const headerCells = [
      "Case",
      "Model",
      ...firstDims.map((dim) => `${dim.name} (/${dim.maxScore})`),
    ];
    lines.push(
      `| ${headerCells.join(" | ")} |`,
      `| ${headerCells.map((_, idx) => (idx < 2 ? "---" : "---:")).join(" | ")} |`,
    );
    for (const row of report.results) {
      const cells = [row.caseId, row.model, ...row.dimensions.map((dim) => String(dim.score))];
      lines.push(`| ${cells.join(" | ")} |`);
    }
  }

  const runsWithIssues = report.results.filter(
    (row) => row.criticalFailures.length > 0 || row.warnings.length > 0,
  );
  if (runsWithIssues.length > 0) {
    lines.push("", "## Findings", "");
    for (const row of runsWithIssues) {
      lines.push(`### ${row.caseId} (${row.model}) — ${row.totalScore}/100`);
      for (const failure of row.criticalFailures) {
        lines.push(`- **CRITICAL:** ${failure}`);
      }
      for (const warning of row.warnings) {
        lines.push(`- **WARN:** ${warning}`);
      }
      lines.push("");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function loadBaselineResults(baselinePath: string): ReadonlyArray<LearnCourseEvalResult> {
  const raw: unknown = JSON.parse(NodeFS.readFileSync(NodePath.resolve(baselinePath), "utf8"));
  if (Array.isArray(raw)) {
    return raw as ReadonlyArray<LearnCourseEvalResult>;
  }
  if (isRecord(raw) && Array.isArray(raw.results)) {
    return raw.results as ReadonlyArray<LearnCourseEvalResult>;
  }
  if (isRecord(raw) && typeof raw.caseId === "string" && typeof raw.totalScore === "number") {
    return [raw as unknown as LearnCourseEvalResult];
  }
  throw new Error(`Unrecognized baseline JSON shape in ${baselinePath}`);
}

export async function evaluateRunsDirectory(
  runsDir: string,
  options?: {
    readonly caseIds?: ReadonlyArray<string> | undefined;
    readonly dryRunChecks?: boolean | undefined;
    readonly onSkipped?: ((directoryName: string) => void) | undefined;
  },
): Promise<ReadonlyArray<LearnCourseEvalResult>> {
  const resolvedRunsDir = NodePath.resolve(runsDir);
  if (!NodeFS.existsSync(resolvedRunsDir)) {
    throw new Error(`Runs directory does not exist: ${resolvedRunsDir}`);
  }
  const caseFilter =
    options?.caseIds !== undefined && options.caseIds.length > 0
      ? new Set(options.caseIds)
      : undefined;

  const entries = NodeFS.readdirSync(resolvedRunsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  const results: LearnCourseEvalResult[] = [];
  for (const entry of entries) {
    const subDir = NodePath.join(resolvedRunsDir, entry.name);
    const meta = parseRunDirectoryMeta(subDir);
    if (meta === null) {
      options?.onSkipped?.(entry.name);
      continue;
    }
    if (caseFilter !== undefined && !caseFilter.has(meta.caseId)) continue;
    const evalCase = getLearnCourseGenCase(meta.caseId);
    if (evalCase === undefined) continue;
    const graded = await gradeGeneratedCourse(meta.courseRoot, evalCase, {
      dryRunChecks: options?.dryRunChecks,
      model: meta.model,
    });
    results.push(graded);
  }
  return results;
}

function usage(): string {
  const caseIds = LEARN_COURSE_GEN_CASES.map((c) => c.id).join(", ");
  return [
    "Usage:",
    "  Single course: node learn-course-gen/run.ts --course <dir> --case <id> [--model <name>] [--baseline <results.json>] [--out <dir>] [--dry-run-checks]",
    "  Batch runs:    node learn-course-gen/run.ts --runs-dir <dir> [--case <id> ...] [--baseline <results.json>] [--out <dir>] [--dry-run-checks]",
    `Available cases: ${caseIds}`,
  ].join("\n");
}

async function main(): Promise<void> {
  const { values } = NodeUtil.parseArgs({
    options: {
      course: { type: "string" },
      case: { type: "string", multiple: true },
      "runs-dir": { type: "string" },
      model: { type: "string" },
      baseline: { type: "string" },
      out: { type: "string" },
      "dry-run-checks": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const dryRunChecks = values["dry-run-checks"] === true;
  const baselineResults = values.baseline ? loadBaselineResults(values.baseline) : undefined;
  let results: ReadonlyArray<LearnCourseEvalResult>;
  const skippedDirs: string[] = [];

  if (values["runs-dir"]) {
    results = await evaluateRunsDirectory(values["runs-dir"], {
      caseIds: values.case,
      dryRunChecks,
      onSkipped: (name) => skippedDirs.push(name),
    });
    if (results.length === 0) {
      throw new Error(
        `No gradeable run directories found under ${NodePath.resolve(values["runs-dir"])}. Expected <caseId>__<modelSlug> or eval-meta.json.${skippedDirs.length > 0 ? ` No known case: ${skippedDirs.join(", ")}.` : ""}`,
      );
    }
  } else if (values.course) {
    const caseId = values.case?.[0];
    if (!caseId) {
      throw new Error(`--course requires --case <id>.\n${usage()}`);
    }
    const evalCase = getLearnCourseGenCase(caseId);
    if (evalCase === undefined) {
      throw new Error(`Unknown case "${caseId}".\n${usage()}`);
    }
    const meta = parseRunDirectoryMeta(values.course);
    const model = values.model ?? meta?.model ?? "local";
    results = [
      await gradeGeneratedCourse(values.course, evalCase, {
        dryRunChecks,
        model,
      }),
    ];
  } else {
    throw new Error(`Provide either --course <dir> --case <id> or --runs-dir <dir>.\n${usage()}`);
  }

  const report = buildBatchReport(results, {
    dryRunChecks,
    baselineResults,
    skippedDirs,
  });
  const markdown = formatSummaryMarkdown(report);

  if (values.out) {
    const outDir = NodePath.resolve(values.out);
    NodeFS.mkdirSync(outDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(outDir, "results.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    NodeFS.writeFileSync(NodePath.join(outDir, "summary.md"), markdown);
  }

  process.stdout.write(markdown);
}

const invokedPath = process.argv[1] ? NodePath.resolve(process.argv[1]) : "";
const modulePath = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url));
if (invokedPath === modulePath) {
  await main();
}
