// Repeats what failed as the last lines of `vp run check` and `vp run check:changed`, because
// agents often read only the end of the output. The tools' full output stays above it.
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;
const MAX_FAILURES = 10;
const MAX_LENGTH = 240;

const FORMAT_START = /^(?:error: Formatting issues found|Checking formatting\.\.\.)$/;
const FORMAT_FILE = /^(\S.*) \(\d+(?:\.\d+)?m?s\)$/;
const LINT_ERROR = /^\s*[x×] (.+)$/;
const LINT_WARNING = /^\s*[!⚠] /;
const LINT_LOCATION = /^\s*(?:,-|╭─)\[(.+:\d+:\d+)\]/;
const TYPE_ERROR = /^(\S.*:\d+:\d+) - error (.+)$/;
const LINT_RULE = /^[\w-]+\(.+?\): /;
const TEST_FAILURE = /^\s*FAIL\s+(.+)$/;
const UNHANDLED_ERROR = /^⎯+ (Unhandled (?!Errors)\w+|Uncaught \w+) ⎯+$/;
const NODE_TEST_FAILURE = /^test at (.+:\d+:\d+)$/;
const NODE_TEST_NAME = /^✖ (.+) \(\d+(?:\.\d+)?ms\)$/;
const TEST_LOCATION = /^\s*❯ (?:.* )?(\S+:\d+:\d+)$/;

/** One line per failure, or the last lines of the output when no tool's format matches. */
export function failureLines(output: string): ReadonlyArray<string> {
  const lines = output
    .replace(ANSI_ESCAPE, "")
    .replace(/\n---\r?\nvp run: [^\n]*\s*$/, "")
    .split(/\r?\n/);
  const failures: Array<string> = [];
  let inFormat = false;
  let lint: string | undefined;
  // Some errors, such as an invalid tsconfig, have no location.
  const endLint = () => {
    if (lint && LINT_RULE.test(lint)) failures.push(lint);
    lint = undefined;
  };
  let test: { names: Array<string>; error: string } | undefined;
  const endTest = (location?: string) => {
    if (!test) return;
    const { names, error } = test;
    const detail = [error, location && `at ${location}`].filter(Boolean).join(" ");
    failures.push(...names.map((name) => (detail ? `${name}: ${detail}` : name)));
    test = undefined;
  };

  for (const line of lines) {
    if (FORMAT_START.test(line)) inFormat = true;
    else if (/^(?:Found formatting|Format) issues/.test(line)) inFormat = false;

    const testName = TEST_FAILURE.exec(line)?.[1];
    if (testName) {
      // Vitest lists tests that share one error above it.
      if (test && !test.error) test.names.push(testName);
      else {
        endTest();
        test = { names: [testName], error: "" };
      }
      continue;
    }
    const newTest = UNHANDLED_ERROR.exec(line)?.[1] ?? NODE_TEST_FAILURE.exec(line)?.[1];
    if (newTest) {
      endTest();
      test = { names: [newTest], error: "" };
      continue;
    }
    if (test) {
      const nodeName = test.error ? undefined : NODE_TEST_NAME.exec(line)?.[1];
      if (nodeName) {
        test.names = test.names.map((name) => `${name} ${nodeName}`);
        continue;
      }
      const location = TEST_LOCATION.exec(line)?.[1];
      if (location) endTest(location);
      else if (!test.error) test.error = line.trim();
      continue;
    }

    const formatFile = inFormat ? FORMAT_FILE.exec(line)?.[1] : undefined;
    const typeError = TYPE_ERROR.exec(line);
    const lintLocation = LINT_LOCATION.exec(line)?.[1];
    if (formatFile) failures.push(`${formatFile} is not formatted`);
    else if (typeError) failures.push(`${typeError[1]} ${typeError[2]}`);
    else if (lintLocation && lint) {
      failures.push(`${lintLocation} ${lint}`);
      lint = undefined;
    } else if (LINT_WARNING.test(line)) endLint();
    else {
      const error = LINT_ERROR.exec(line)?.[1];
      if (error) {
        endLint();
        lint = error;
      }
    }
  }
  endLint();
  endTest();
  if (failures.length > 0) return [...new Set(failures)];
  const rest = [...new Set(lines.map((line) => line.trimEnd()).filter(Boolean))];
  if (rest.length <= MAX_FAILURES) return rest;
  const last = rest.slice(1 - MAX_FAILURES);
  return [`... ${rest.length - last.length} earlier lines`, ...last];
}

export function failureReport(
  steps: ReadonlyArray<{
    readonly name: string;
    readonly outcome: string;
    readonly output: string;
  }>,
): string {
  const report = ["Failures:"];
  for (const { name, outcome, output } of steps) {
    report.push(`  ${outcome}  ${name}`);
    const failures = failureLines(output);
    for (const failure of failures.slice(0, MAX_FAILURES)) {
      report.push(
        `    ${failure.length > MAX_LENGTH ? `${failure.slice(0, MAX_LENGTH)}...` : failure}`,
      );
    }
    if (failures.length > MAX_FAILURES) {
      report.push(`    ... ${failures.length - MAX_FAILURES} more`);
    }
  }
  return report.join("\n");
}
