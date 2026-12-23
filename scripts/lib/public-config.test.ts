// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise root env file precedence directly.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { loadRepoEnv } from "./public-config.ts";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

describe("loadRepoEnv", () => {
  it("applies process, root local, and root precedence in that order", () => {
    const repoRoot = makeTemporaryDirectory();
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env"),
      "HEUREL_CONNECT_ENABLED=1\nHEUREL_CLERK_PUBLISHABLE_KEY=pk_root\nHEUREL_CLERK_JWT_TEMPLATE=template_root\nHEUREL_CLERK_CLI_OAUTH_CLIENT_ID=oauth_root\nHEUREL_RELAY_URL=https://root.example.test\n",
    );
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env.local"),
      "HEUREL_CLERK_PUBLISHABLE_KEY=pk_local\nHEUREL_CLERK_JWT_TEMPLATE=template_local\nHEUREL_CLERK_CLI_OAUTH_CLIENT_ID=oauth_local\nHEUREL_RELAY_URL=https://local.example.test\n",
    );

    expect(loadRepoEnv({ baseEnv: {}, repoRoot }).HEUREL_RELAY_URL).toBe(
      "https://local.example.test",
    );
    expect(
      loadRepoEnv({
        baseEnv: {
          HEUREL_CLERK_PUBLISHABLE_KEY: "pk_ci",
          HEUREL_CLERK_JWT_TEMPLATE: "template_ci",
          HEUREL_CLERK_CLI_OAUTH_CLIENT_ID: "oauth_ci",
          HEUREL_RELAY_URL: "https://ci.example.test",
        },
        repoRoot,
      }),
    ).toMatchObject({
      HEUREL_CLERK_PUBLISHABLE_KEY: "pk_ci",
      HEUREL_CLERK_CLI_OAUTH_CLIENT_ID: "oauth_ci",
      VITE_CLERK_PUBLISHABLE_KEY: "pk_ci",
      EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_ci",
      HEUREL_CLERK_JWT_TEMPLATE: "template_ci",
      VITE_CLERK_JWT_TEMPLATE: "template_ci",
      EXPO_PUBLIC_CLERK_JWT_TEMPLATE: "template_ci",
      HEUREL_RELAY_URL: "https://ci.example.test",
      VITE_HEUREL_RELAY_URL: "https://ci.example.test",
    });
  });

  it("leaves Connect out of a build that does not turn it on", () => {
    const env = loadRepoEnv({
      baseEnv: {
        HEUREL_CLERK_PUBLISHABLE_KEY: "pk_ci",
        VITE_CLERK_JWT_TEMPLATE: "template_ci",
        HEUREL_RELAY_URL: "https://ci.example.test",
        HEUREL_HOME: "/kept",
      },
      repoRoot: makeTemporaryDirectory(),
    });
    expect(env).toEqual({ HEUREL_HOME: "/kept" });
  });
});

function makeTemporaryDirectory() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-public-config-"));
  temporaryDirectories.push(directory);
  return directory;
}
