import { expect, it } from "vite-plus/test";

import { isKeptFile, renamePath, renameText } from "./heurel-rename-rules.ts";

const SOURCE = "apps/server/src/example.ts";
const TEST = "apps/server/src/example.test.ts";

it.each([
  ["packages", SOURCE, `from "@t3tools/contracts"`, `from "@heurel/contracts"`],
  ["a wrapped name", SOURCE, "// opens T3\n// Code here", "// opens Heurel\n// here"],
  ["a variable", SOURCE, "process.env.T3CODE_HOME", "process.env.HEUREL_HOME"],
  ["a pattern for every spelling", SOURCE, "/^t3[-_ ]?code$/i", "/^heurel$/i"],
  ["an app id", SOURCE, "com.t3tools.t3code", "com.heurel.app"],
  [
    "a repository that looks like one",
    TEST,
    "github.com/t3tools/t3code",
    "github.com/heurel/heurel",
  ],
  [
    "a page of a repository on another host",
    TEST,
    "https://git.cafe/pingdotgg/t3code/releases",
    "https://git.cafe/adiyasa26/heurel/releases",
  ],
  ["a T3 address", SOURCE, "https://app.t3.codes/x", "https://app.heurel.invalid/x"],
  [
    "a T3 address in a pattern",
    SOURCE,
    String.raw`/app\.t3\.codes/`,
    String.raw`/app\.heurel\.invalid/`,
  ],
  ["a compiled name", SOURCE, "t3_write_pty: (pointer) =>", null],
  ["an upstream issue", SOURCE, "// See pingdotgg/t3code#123", null],
  ["a time next to t1 and t2", TEST, "const t2 = at(2);\nconst t3 = at(3);", null],
  ["a release tag of a fork we download", SOURCE, 'VERSION = "t3-2026.11.30"', null],
  ["the T3 Chat theme", SOURCE, 'T3_CHAT_THEME = { id: "t3-chat", label: "T3 Chat" }', null],
  ["the T3 Code theme", SOURCE, 'MOBILE_DEFAULT_THEME_ID = "t3-code"', null],
  ["the MCP server that shares the theme's id", SOURCE, 'name: "t3-code"', 'name: "heurel"'],
  ["the credit", SOURCE, "a fork based on the T3 Code source code", null],
  [
    "the guard that keeps upstream jobs off",
    ".github/workflows/ci.yml",
    "github.repository == 'pingdotgg/t3code'",
    null,
  ],
])("renames or keeps %s, once", (_case, path, before, after) => {
  const renamed = renameText(path, before);
  expect(renamed).toBe(after ?? before);
  expect(renameText(path, renamed)).toBe(renamed);
});

it("moves folders but leaves licences and vendored sources as they are", () => {
  expect(renamePath("apps/mobile/modules/t3-terminal/LICENSE")).toBe(
    "apps/mobile/modules/heurel-terminal/LICENSE",
  );
  expect(renamePath(".repos/effect/t3.md")).toBe(".repos/effect/t3.md");
  expect(isKeptFile("LICENSE")).toBe(true);
  expect(isKeptFile("apps/mobile/src/components/ui/Notice.tsx")).toBe(false);
});
