// oxlint-disable-next-line effecttsgo/node-builtin-import -- Directory junctions need no privilege on Windows.
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HostProcess from "@heurel/shared/HostProcess";
import { createModelSelection } from "@heurel/shared/model";
import { expect } from "vite-plus/test";

import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { CodexSettings } from "@heurel/contracts/settings";

import * as ServerConfig from "../config.ts";
import { makeProcessProbe, processProbeSource } from "../testUtils/processProbe.ts";
import type * as TextGeneration from "./TextGeneration.ts";
import { makeCodexTextGeneration } from "./CodexTextGeneration.ts";
import { writeFakeCli } from "@heurel/provider-testing/fakeCli";
const decodeCodexSettings = Schema.decodeSync(CodexSettings);

const DEFAULT_TEST_MODEL_SELECTION = createModelSelection(
  ProviderInstanceId.make("codex"),
  "gpt-5.4-mini",
);

const layerCodexTextGenerationTest = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "heurel-codex-text-generation-test-",
}).pipe(Layer.provideMerge(NodeServices.layer));

interface FakeCodexInput {
  output: string;
  lifecyclePort?: number;
  requireArg?: string;
  forbidArg?: string;
  mcpServers?: ReadonlyArray<{ name: string; enabled: boolean }> | number;
  requiredCwd?: string;
  requireInstructions?: string;
  requireCanonicalOutputPath?: boolean;
  requireDaybreakOff?: boolean;
  cliProbeVersion?: string | null | undefined;
  recordImagePathFile?: string;
  hangAfterImageRecord?: boolean;
  failWithStderr?: string;
}

function makeFakeCodexBinary(dir: string, input: FakeCodexInput) {
  const check = JSON.stringify({
    requireArg: input.requireArg ?? null,
    forbidArg: input.forbidArg ?? null,
    mcpServers: input.mcpServers ?? [],
    requiredCwd: input.requiredCwd ?? null,
    requireInstructions: input.requireInstructions ?? null,
    requireCanonicalOutputPath: input.requireCanonicalOutputPath ?? false,
    requireDaybreakOff: input.requireDaybreakOff ?? false,
    cliProbeVersion: input.cliProbeVersion === undefined ? "0.180.0" : input.cliProbeVersion,
    recordImagePathFile: input.recordImagePathFile ?? null,
    hangAfterImageRecord: input.hangAfterImageRecord ?? false,
    failWithStderr: input.failWithStderr ?? null,
    output: input.output,
  });
  return Effect.gen(function* () {
    const path = yield* Path.Path;
    return writeFakeCli({
      directory: path.join(dir, "bin"),
      name: "codex",
      source: [
        'import * as NodeFS from "node:fs";',
        `const check = ${check};`,
        "const args = process.argv.slice(2);",
        'if (args.includes("--version")) {',
        '  console.log(check.cliProbeVersion === null ? "unknown" : `codex-cli ${check.cliProbeVersion}`);',
        "  process.exit(0);",
        "}",
        'const isMcpList = args.includes("mcp") && args.includes("list");',
        ...(input.lifecyclePort === undefined
          ? []
          : [
              "if (!isMcpList) {",
              'process.on("SIGTERM", () => {});',
              processProbeSource(input.lifecyclePort),
              "await new Promise(() => {});",
              "}",
            ]),
        "if (isMcpList) {",
        '  if (typeof check.mcpServers === "number") process.exit(check.mcpServers);',
        "  process.stdout.write(JSON.stringify(check.mcpServers));",
        "  process.exit(0);",
        "}",
        'const originalArgs = ` ${args.join(" ")} `;',
        "let outputPath = null;",
        "let daybreak = true;",
        'let instructions = "";',
        "for (let index = 0; index < args.length; index += 1) {",
        '  if (args[index] === "--config") {',
        "    index += 1;",
        '    const value = args[index] ?? "";',
        '    if (value.startsWith("daybreak=")) daybreak = JSON.parse(value.slice("daybreak=".length));',
        '    if (value.startsWith("developer_instructions=")) instructions = JSON.parse(value.slice("developer_instructions=".length));',
        '  } else if (args[index] === "--output-last-message") {',
        "    index += 1;",
        "    outputPath = args[index] ?? null;",
        '  } else if (args[index] === "--image") {',
        "    index += 1;",
        "    const imagePath = args[index] ?? '';",
        "    if (check.recordImagePathFile !== null) {",
        '      const catalogArg = args.find(arg => arg.startsWith("model_catalog_json="));',
        '      const catalog = JSON.parse(NodeFS.readFileSync(JSON.parse(catalogArg.split("=")[1]),"utf8"));',
        "      const model = catalog.models[0];",
        '      if(model.slug !== args[args.indexOf("--model")+1] || model.shell_type !== "disabled" || model.tool_mode !== "default" || model.apply_patch_tool_type || model.experimental_supported_tools.length) fail("unsafe model catalog", 17);',
        '      for (const off of ["--disable goals","--disable code_mode","--disable host_skills_read","tools.experimental_request_user_input.enabled=false"]) if(!originalArgs.includes(off)) fail("missing tool restriction",18);',
        '      const tmp = check.recordImagePathFile + ".tmp";',
        "      NodeFS.writeFileSync(tmp, JSON.stringify({ imagePath, existsDuringRun: NodeFS.existsSync(imagePath) }));",
        "      NodeFS.renameSync(tmp, check.recordImagePathFile);",
        "    }",
        "    if (check.hangAfterImageRecord) {",
        "      setInterval(() => {}, 60_000);",
        "      await new Promise(() => {});",
        "    }",
        "  }",
        "}",
        "for await (const _ of process.stdin) {}",
        "function fail(message, code) {",
        '  process.stderr.write(message + "\\n");',
        "  process.exit(code);",
        "}",
        "// Like Codex: a later mcp_servers={...} override replaces servers earlier -c flags defined.",
        "const servers = new Map();",
        "for (let index = 0; index < args.length; index += 1) {",
        '  if (args[index] !== "-c" && args[index] !== "--config") continue;',
        '  const value = args[index + 1] ?? "";',
        '  if (value.startsWith("mcp_servers={")) {',
        '    const named = [...value.matchAll(/"([^"]+)"=\\{enabled=false\\}/g)].map((match) => match[1]);',
        "    for (const name of [...servers.keys()]) {",
        "      if (named.includes(name)) servers.set(name, false);",
        "      else servers.delete(name);",
        "    }",
        '  } else if (value.startsWith("mcp_servers.")) {',
        '    const [name, key] = value.slice("mcp_servers.".length).split(/[.=]/);',
        "    // An enabled flag alone toggles a server another layer (config.toml) defines.",
        '    if (key === "enabled" && !servers.has(name)) continue;',
        '    servers.set(name, servers.get(name) === true || key === "url" || key === "command");',
        "  }",
        "}",
        "for (const [name, hasTransport] of servers) {",
        '  if (!hasTransport) fail("Error loading config.toml: invalid transport in `mcp_servers." + name + "`", 12);',
        "}",
        'if (check.requireDaybreakOff && daybreak) fail("Daybreak is unavailable for this model", 15);',
        'if (check.requiredCwd !== null && process.cwd() !== check.requiredCwd) fail("cannot inspect checkout", 10);',
        "if (check.requireCanonicalOutputPath && outputPath !== null && NodeFS.realpathSync(outputPath) !== outputPath) {",
        '  fail("output path is not canonical: " + outputPath, 16);',
        "}",
        'if (check.requireInstructions !== null && !instructions.includes(check.requireInstructions)) fail("missing writer task", 11);',
        "if (check.requireArg !== null && !originalArgs.includes(` ${check.requireArg} `)) {",
        '  fail("missing arg: " + check.requireArg, 8);',
        "}",
        "if (check.forbidArg !== null && originalArgs.includes(` ${check.forbidArg} `)) {",
        '  fail("forbidden arg: " + check.forbidArg, 9);',
        "}",
        "if (check.failWithStderr !== null) {",
        "  fail(check.failWithStderr, 1);",
        "}",
        'if (outputPath !== null) NodeFS.writeFileSync(outputPath, check.output + "\\n");',
        "",
      ].join("\n"),
    });
  });
}

function setTempDirectory(directory: string, windows: boolean): () => void {
  const key = windows ? "TEMP" : "TMPDIR";
  const previous = process.env[key];
  process.env[key] = directory;
  return () => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  };
}

function withFakeCodexEnv<A, E, R>(
  input: FakeCodexInput & {
    launchArgs?: string;
    models?: ReadonlyArray<string>;
    defaultModel?: string;
    cliVersion?: string | null;
  },
  effectFn: (textGeneration: TextGeneration.TextGeneration["Service"]) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-codex-text-" });
    const codexPath = yield* makeFakeCodexBinary(tempDir, input);
    const config = decodeCodexSettings({
      binaryPath: codexPath,
      launchArgs: input.launchArgs,
    });
    const textGeneration = yield* makeCodexTextGeneration(
      config,
      undefined,
      Effect.succeed({
        version: input.cliVersion ?? null,
        models: (input.models ?? []).map((slug) => ({
          slug,
          name: slug,
          isCustom: false,
          ...(slug === input.defaultModel ? { isDefault: true } : {}),
          capabilities: null,
        })),
      }),
    );
    return yield* effectFn(textGeneration);
  }).pipe(Effect.scoped);
}

it.layer(layerCodexTextGenerationTest)("CodexTextGeneration", (it) => {
  it.effect("kills a stalled exec CLI when its request is interrupted", () =>
    Effect.gen(function* () {
      const probe = yield* makeProcessProbe;
      yield* withFakeCodexEnv({ output: "", lifecyclePort: probe.port }, (textGeneration) =>
        Effect.gen(function* () {
          const fiber = yield* textGeneration
            .generateThreadTitle({
              cwd: process.cwd(),
              message: "Name this thread",
              modelSelection: DEFAULT_TEST_MODEL_SELECTION,
            })
            .pipe(Effect.forkScoped);
          yield* probe.started;

          const interrupted = yield* Fiber.interrupt(fiber).pipe(Effect.forkScoped);
          yield* probe.exited;
          yield* Fiber.join(interrupted);
          const exit = yield* Fiber.await(fiber);
          expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
        }),
      );
    }),
  );

  it.effect.each([
    {
      selectedModel: "gpt-6-luna",
      models: ["gpt-5.6-luna", "gpt-6-astra"],
      defaultModel: "gpt-6-astra",
      expected: "gpt-6-astra",
    },
    { selectedModel: "gpt-6-luna", models: [], expected: "gpt-6-luna" },
  ])(
    "dispatches $expected for $selectedModel from $models",
    ({ selectedModel, models, defaultModel, expected }) =>
      withFakeCodexEnv(
        {
          output: JSON.stringify({ title: "Live title" }),
          models,
          ...(defaultModel ? { defaultModel } : {}),
          requireArg: `--model ${expected}`,
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const result = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "Describe this change",
              modelSelection: createModelSelection(ProviderInstanceId.make("codex"), selectedModel),
            });
            expect(result.title).toBe("Live title");
          }),
      ),
  );

  it.effect("preserves custom PR instructions while allowing checkout inspection", () =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({ title: "Remove default shapes", body: "Removes default shapes." }),
        launchArgs: "--config 'developer_instructions=\"Use TEAM: as the PR title prefix\"'",
        requiredCwd: process.cwd(),
        requireInstructions: "Use TEAM: as the PR title prefix",
        forbidArg: "--config features.shell_tool=false",
        mcpServers: [
          { name: "augmenter", enabled: true },
          { name: "my.server", enabled: true },
          { name: "already-off", enabled: false },
        ],
        requireArg:
          'exec --config mcp_servers={"augmenter"={enabled=false},"my.server"={enabled=false}} --config developer_instructions="Use',
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const result = yield* textGeneration.generatePrContent({
            cwd: process.cwd(),
            baseBranch: "main",
            headBranch: "remove-default-shapes",
            commitSummary: "Remove default shapes",
            diffSummary: "shapes.ts | 2 --",
            diffPatch: "-addDefaultShapes();",
            threadContext: "user: in a few minutes PR will be up then $babysit-pr",
            modelSelection: DEFAULT_TEST_MODEL_SELECTION,
          });
          expect(result.title).toBe("Remove default shapes");
        }),
    ),
  );

  it.effect.each([
    { cliVersion: "0.166.0", expected: true },
    { cliVersion: "0.149.0", expected: false },
  ])(
    "marks text generation threads as not user threads ($cliVersion)",
    ({ cliVersion, expected }) =>
      withFakeCodexEnv(
        {
          output: JSON.stringify({ title: "Remove default shapes" }),
          cliVersion,
          ...(expected
            ? { requireArg: "--thread-source thread_title" }
            : { forbidArg: "--thread-source" }),
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const result = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "Remove default shapes from characters",
              modelSelection: DEFAULT_TEST_MODEL_SELECTION,
            });
            expect(result.title).toBe("Remove default shapes");
          }),
      ),
  );

  it.effect("does not generate when Codex cannot list its MCP servers", () =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({ branch: "remove-default-shapes" }),
        mcpServers: 2,
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const error = yield* textGeneration
            .generateBranchName({
              cwd: process.cwd(),
              message: "Remove default shapes from characters",
              modelSelection: DEFAULT_TEST_MODEL_SELECTION,
            })
            .pipe(Effect.flip);
          expect(error.detail).toContain("could not list its MCP servers");
        }),
    ),
  );

  it.effect("keeps user hooks off over launch args that turn them on", () =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({ title: "Hookless title" }),
        launchArgs: "--config features.hooks=true --enable hooks",
        requireArg: "--config features.codex_hooks=false --config features.hooks=false",
        forbidArg: "--enable",
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const result = yield* textGeneration.generateThreadTitle({
            cwd: process.cwd(),
            message: "Describe this change",
            modelSelection: DEFAULT_TEST_MODEL_SELECTION,
          });
          expect(result.title).toBe("Hookless title");
        }),
    ),
  );

  it.effect.each([
    { cliVersion: null, strict: false, expected: true },
    { cliVersion: "0.174.0", cliProbeVersion: "0.160.0", strict: true, expected: false },
    { cliVersion: "0.161.0", cliProbeVersion: "0.161.0", strict: true, expected: true },
    { cliVersion: "0.174.0", cliProbeVersion: null, strict: true, expected: false },
  ])("turns off inherited Daybreak when the CLI accepts it ($cliVersion, strict=$strict)", (row) =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({ title: "Background title" }),
        cliVersion: row.cliVersion,
        cliProbeVersion: row.cliProbeVersion,
        launchArgs: `${row.strict ? "--strict-config " : ""}${row.expected ? "--config daybreak=true" : ""}`,
        requireDaybreakOff: row.expected,
        ...(row.expected ? {} : { forbidArg: "--config daybreak=false" }),
      },
      (textGeneration) =>
        Effect.gen(function* () {
          const result = yield* textGeneration.generateThreadTitle({
            cwd: process.cwd(),
            message: "Describe this change",
            modelSelection: DEFAULT_TEST_MODEL_SELECTION,
          });
          expect(result.title).toBe("Background title");
        }),
    ),
  );

  it.effect("passes exec-safe launch args into codex exec", () =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({
          subject: "Add important change",
          body: "",
        }),
        launchArgs: "--strict-config --oss --local-provider ollama --listen off",
        requireArg: "--strict-config --oss --local-provider ollama",
        forbidArg: "--listen",
      },
      (textGeneration) =>
        textGeneration.generateCommitMessage({
          cwd: process.cwd(),
          branch: "feature/codex-effect",
          stagedSummary: "M README.md",
          stagedPatch: "diff --git a/README.md b/README.md",
          modelSelection: DEFAULT_TEST_MODEL_SELECTION,
        }),
    ),
  );

  it.effect("generates branch names even when the ambient scope is already closed", () =>
    withFakeCodexEnv(
      {
        output: JSON.stringify({
          branch: "feat/background-generation",
        }),
      },
      (textGeneration) =>
        Effect.gen(function* () {
          // Background fibers can outlive request scopes; temp files scoped there would be reaped on creation.
          const closedScope = yield* Scope.make();
          yield* Scope.close(closedScope, Exit.void);

          const generated = yield* textGeneration
            .generateBranchName({
              cwd: process.cwd(),
              message: "Please update session handling.",
              modelSelection: DEFAULT_TEST_MODEL_SELECTION,
            })
            .pipe(Effect.provideService(Scope.Scope, closedScope));

          expect(generated.branch).toBe("feat/background-generation");
        }),
    ),
  );

  it.effect("passes Codex a canonical output path when the temp directory is a symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const realTemp = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-codex-real-" });
      const linkParent = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-codex-link-" });
      const linkedTemp = path.join(linkParent, "tmp");
      yield* Effect.promise(() => NodeFSP.symlink(realTemp, linkedTemp, "junction"));
      const restoreTempDirectory = setTempDirectory(linkedTemp, yield* HostProcess.isWindows);
      yield* Effect.addFinalizer(() => Effect.sync(restoreTempDirectory));
      yield* withFakeCodexEnv(
        {
          output: JSON.stringify({ title: "Canonical title" }),
          requireCanonicalOutputPath: true,
        },
        (textGeneration) =>
          Effect.gen(function* () {
            const result = yield* textGeneration.generateThreadTitle({
              cwd: process.cwd(),
              message: "Describe this change",
              modelSelection: DEFAULT_TEST_MODEL_SELECTION,
            });
            expect(result.title).toBe("Canonical title");
          }),
      );
    }),
  );

  it.effect(
    "passes inlineImage via --image temp file and removes it unconditionally in Effect.ensuring on both success and failure",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const logDir = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-codex-inline-log-" });
        const tinyPng = new Uint8Array(
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        );

        // 1. Success path: disables shell/exec/web tools even over conflicting --enable launch args,
        //    temp file exists during codex exec, and dir is deleted immediately afterward.
        const successRecord = path.join(logDir, "success.json");
        yield* withFakeCodexEnv(
          {
            output: JSON.stringify({ hint: "Check frame width.", verdict: "not_yet" }),
            launchArgs:
              "--enable code_mode --enable=host_skills_read --enable shell_tool --enable=unified_exec --enable view_image --enable=browser_use -c features.shell_tool=true",
            recordImagePathFile: successRecord,
            forbidArg: "--enable",
            requireArg:
              '--config web_search="disabled" --config features.shell_tool=false --config features.unified_exec=false --config features.shell_snapshot=false --config features.view_image=false',
          },
          (textGeneration) =>
            Effect.gen(function* () {
              const result = yield* textGeneration.reviewLearnPracticeSnapshot({
                cwd: logDir,
                lessonTitle: "Draw a frame",
                recordAsCheck: true,
                inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                modelSelection: DEFAULT_TEST_MODEL_SELECTION,
              });
              expect(result).toEqual({ hint: "Check frame width.", verdict: "not_yet" });
            }),
        );
        const recordedSuccess = JSON.parse(yield* fs.readFileString(successRecord)) as {
          imagePath: string;
          existsDuringRun: boolean;
        };
        expect(recordedSuccess.existsDuringRun).toBe(true);
        expect(recordedSuccess.imagePath.endsWith(".png")).toBe(true);
        expect(yield* fs.exists(recordedSuccess.imagePath)).toBe(false);
        expect(yield* fs.exists(path.dirname(recordedSuccess.imagePath))).toBe(false);

        yield* withFakeCodexEnv({ output: "", cliProbeVersion: null }, (service) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              service.reviewLearnPracticeSnapshot({
                cwd: logDir,
                lessonTitle: "No tool guarantee",
                recordAsCheck: false,
                inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                modelSelection: DEFAULT_TEST_MODEL_SELECTION,
              }),
            );
            expect(error.reason).toBe("vision_unsupported");
          }),
        );

        // 2. Unlisted model MUST fail explicitly without silently substituting another model.
        yield* withFakeCodexEnv(
          {
            output: JSON.stringify({ hint: "wrong model", verdict: null }),
            models: ["gpt-6-astra"],
          },
          (textGeneration) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(
                textGeneration.reviewLearnPracticeSnapshot({
                  cwd: logDir,
                  lessonTitle: "Draw a frame",
                  recordAsCheck: false,
                  inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                  modelSelection: createModelSelection(
                    ProviderInstanceId.make("codex"),
                    "missing-model",
                  ),
                }),
              );
              expect(error.detail).toContain("missing-model");
            }),
        );

        // 3. Failure path (image unsupported): maps to vision_unsupported AND still removes temp dir.
        const failureRecord = path.join(logDir, "failure.json");
        yield* withFakeCodexEnv(
          {
            output: "",
            recordImagePathFile: failureRecord,
            failWithStderr: "Error: selected model does not support image input",
          },
          (textGeneration) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(
                textGeneration.reviewLearnPracticeSnapshot({
                  cwd: logDir,
                  lessonTitle: "Draw a frame",
                  recordAsCheck: false,
                  inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                  modelSelection: DEFAULT_TEST_MODEL_SELECTION,
                }),
              );
              expect(error.reason).toBe("vision_unsupported");
            }),
        );
        const recordedFailure = JSON.parse(yield* fs.readFileString(failureRecord)) as {
          imagePath: string;
          existsDuringRun: boolean;
        };
        expect(recordedFailure.existsDuringRun).toBe(true);
        expect(yield* fs.exists(recordedFailure.imagePath)).toBe(false);
        expect(yield* fs.exists(path.dirname(recordedFailure.imagePath))).toBe(false);

        // 4. Interruption path: interrupting mid-exec still removes the scoped temp image file & directory.
        const interruptRecord = path.join(logDir, "interrupt.json");
        yield* withFakeCodexEnv(
          {
            output: "",
            recordImagePathFile: interruptRecord,
            hangAfterImageRecord: true,
          },
          (textGeneration) =>
            Effect.gen(function* () {
              const imageWritten = yield* fs.watch(logDir).pipe(
                Stream.filterEffect(() => fs.exists(interruptRecord)),
                Stream.runHead,
                Effect.forkScoped,
              );
              const fiber = yield* textGeneration
                .reviewLearnPracticeSnapshot({
                  cwd: logDir,
                  lessonTitle: "Draw a frame",
                  recordAsCheck: false,
                  inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                  modelSelection: DEFAULT_TEST_MODEL_SELECTION,
                })
                .pipe(Effect.forkScoped);

              yield* Fiber.join(imageWritten);

              yield* Fiber.interrupt(fiber);
              const exit = yield* Fiber.await(fiber);
              expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
            }),
        );
        const recordedInterrupt = JSON.parse(yield* fs.readFileString(interruptRecord)) as {
          imagePath: string;
          existsDuringRun: boolean;
        };
        expect(recordedInterrupt.existsDuringRun).toBe(true);
        expect(yield* fs.exists(recordedInterrupt.imagePath)).toBe(false);
        expect(yield* fs.exists(path.dirname(recordedInterrupt.imagePath))).toBe(false);

        // 5. Runtime CLI rate limit maps to reason: "rate_limited".
        yield* withFakeCodexEnv(
          {
            output: "",
            failWithStderr: "You've hit your usage limit",
          },
          (textGeneration) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(
                textGeneration.reviewLearnPracticeSnapshot({
                  cwd: logDir,
                  lessonTitle: "Draw a frame",
                  recordAsCheck: false,
                  inlineImage: { bytes: tinyPng, mimeType: "image/png" },
                  modelSelection: DEFAULT_TEST_MODEL_SELECTION,
                }),
              );
              expect(error.reason).toBe("rate_limited");
            }),
        );
      }),
  );
});
