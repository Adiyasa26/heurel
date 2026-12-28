// oxlint-disable effecttsgo/node-builtin-import -- the test runs a real program against a real server.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import type { WebPageReaderStatus } from "@heurel/contracts/webPageReader";
import * as HostProcess from "@heurel/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FirecrawlLocal from "./FirecrawlLocal.ts";

const ADDRESS = new URL("https://site.test/app?key=k3y#/hooks");

interface Run {
  readonly arguments: ReadonlyArray<string>;
  readonly folder: string;
  readonly variables: Record<string, string>;
}

/** The program's stand-in: tells the test's server how it was started, then does what it says. */
const program = (port: number, version: string) => `
const http = require("node:http");
const args = process.argv.slice(2);
const tell = (path, body, done) => http.request({ port: ${port}, path, method: "POST" }, (response) => {
  let text = "";
  response.on("data", (chunk) => (text += chunk)).on("end", () => done(text));
}).on("error", () => {}).end(body);
const run = JSON.stringify({ arguments: args, folder: process.cwd(), variables: process.env });
if (args[0] === "helper") tell("/helper", "", () => {});
else tell("/run", run, (answer) => {
  if (args[0] === "--version") return console.log("firecrawl-local ${version}");
  if (answer === "hang") {
    require("node:child_process").spawn(process.execPath, [__filename, "helper"], { stdio: "ignore" });
    return setInterval(() => {}, 1000);
  }
  process.stdout.write(answer);
  process.exitCode = JSON.parse(answer).success ? 0 : 1;
});
`;

const answerFor = (metadata: object = {}) =>
  JSON.stringify({
    success: true,
    data: {
      rawHtml: "<p>finished",
      metadata: { url: ADDRESS.href, statusCode: 200, engine: "local-browser", ...metadata },
    },
    source: "local",
  });

/** A computer with a home folder, and a server that the stand-in and the download talk to. */
const makeComputer = Effect.fnUntraced(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "firecrawl-local-" });
  const home = NodePath.join(folder, "home");
  const fileName =
    (yield* HostProcess.Platform) === "win32" ? "firecrawl-local.exe" : "firecrawl-local";
  const runs: Run[] = [];
  const state = {
    answer: answerFor(),
    file: Buffer.from(""),
    /** Whether a download stops halfway and waits. */
    halfway: false,
    holdVersion: false,
  };
  const started = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const downloadClosed = yield* Deferred.make<void>();
  let releaseVersion: () => void = () => {};
  let open = 0;
  const server = NodeHttp.createServer((request, response) => {
    if (request.url === "/download") {
      response.once("close", () => Deferred.doneUnsafe(downloadClosed, Effect.void));
      if (!state.halfway) return void response.end(state.file);
      return void response.write(state.file.subarray(0, 10));
    }
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      if (request.url === "/run") runs.push(JSON.parse(body) as Run);
      if (
        request.url === "/run" &&
        state.holdVersion &&
        runs.at(-1)?.arguments[0] === "--version"
      ) {
        releaseVersion = () => response.end();
        Deferred.doneUnsafe(started, Effect.void);
        return;
      }
      const isScrape = request.url === "/run" && runs.at(-1)?.arguments[0] === "scrape";
      if (request.url !== "/helper" && !(isScrape && state.answer === "hang")) {
        return void response.end(isScrape ? state.answer : "");
      }
      open += 1;
      if (request.url === "/run") response.end("hang");
      else Deferred.doneUnsafe(started, Effect.void);
      request.socket.once("close", () => {
        open -= 1;
        if (open === 0) Deferred.doneUnsafe(stopped, Effect.void);
      });
    });
  });
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      server.listen(0, "127.0.0.1", () => resume(Effect.void));
    }),
    () =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  );
  const { port } = server.address() as NodeNet.AddressInfo;
  const bin = NodePath.join(home, ".cargo", "bin");
  const copy = NodePath.join(bin, fileName);
  const putCopy = (version = "0.1.1") => {
    NodeFS.mkdirSync(bin, { recursive: true });
    NodeFS.writeFileSync(copy, program(port, version), { mode: 0o755 });
  };
  state.file = Buffer.from(program(port, "0.1.1"));

  /** Starts the service, as one start of the server does. */
  const start = (
    options: {
      readonly browser?: Effect.Effect<string | undefined>;
      readonly canDownload?: boolean;
      readonly enabled?: boolean;
      readonly fileSystem?: (fs: FileSystem.FileSystem) => FileSystem.FileSystem;
    } = {},
  ) => {
    const settings = ServerSettings.layerTest({
      webPageReader: { enabled: options.enabled ?? false },
    });
    const service = Layer.effect(
      FirecrawlLocal.FirecrawlLocal,
      FirecrawlLocal.make({
        home,
        build: options.canDownload
          ? {
              url: `http://127.0.0.1:${port}/download`,
              size: state.file.length,
              sha256: NodeCrypto.createHash("sha256").update(state.file).digest("hex"),
            }
          : undefined,
        browser: options.browser ?? Effect.succeed(process.execPath),
        command: (file) => [process.execPath, file],
      }),
    );
    const wiredService = options.fileSystem
      ? service.pipe(
          Layer.provide(
            Layer.effect(
              FileSystem.FileSystem,
              Effect.map(FileSystem.FileSystem, options.fileSystem),
            ),
          ),
        )
      : service;
    return wiredService.pipe(
      Layer.provideMerge(settings),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        Layer.succeed(HostProcess.Environment, {
          ...process.env,
          FIRECRAWL_API_KEY: "saved",
          HTTPS_PROXY: "http://proxy.test",
        }),
      ),
      Layer.provideMerge(ServerConfig.layerTest(folder, folder)),
      Layer.provideMerge(Layer.merge(NodeServices.layer, EffectNodeCrypto.layer)),
    );
  };
  return {
    copy,
    downloadClosed,
    fileName,
    putCopy,
    releaseVersion: () => releaseVersion(),
    runs,
    start,
    started,
    state,
    stopped,
  };
});

const until = (matches: (status: WebPageReaderStatus) => boolean) =>
  Effect.gen(function* () {
    const reader = yield* FirecrawlLocal.FirecrawlLocal;
    const found = yield* reader.changes.pipe(Stream.filter(matches), Stream.runHead);
    return yield* Effect.fromOption(found);
  });

it.live("uses the copy on the computer after a click, and never lets it reach the cloud", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy();
    const seen: unknown[] = [];
    const spans: Tracer.NativeSpan[] = [];
    const logger = Logger.make((entry) => void seen.push(entry.message, entry.cause));
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      expect(yield* until(() => true)).toMatchObject({
        enabled: false,
        copy: { source: "found", folder: NodePath.dirname(computer.copy) },
        downloadBytes: null,
        work: null,
      });
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "off" });
      expect(yield* reader.isOn).toBe(false);
      expect(computer.runs).toEqual([]);

      expect(yield* reader.install({ allowDownload: false })).toMatchObject({
        enabled: true,
        copy: { source: "found" },
        work: null,
        problem: null,
      });
      expect(computer.runs.map((run) => run.arguments)).toEqual([["--version"]]);
      expect(yield* reader.isOn).toBe(true);

      expect(yield* reader.render(ADDRESS)).toEqual({
        url: ADDRESS.href,
        status: 200,
        html: "<p>finished",
      });
      const { arguments: given, folder, variables } = computer.runs.at(-1)!;
      expect(given).toEqual([
        "scrape",
        ADDRESS.href,
        "--public-only",
        "--browser",
        "always",
        "--format",
        "rawHtml",
        "--timeout",
        "40000",
      ]);
      expect(variables).toMatchObject({ FIRECRAWL_CLOUD: "off", FIRECRAWL_LOCAL_HOME: folder });
      expect(variables.FIRECRAWL_CHROME_PATH).toBe(process.execPath);
      expect(Object.keys(variables)).not.toContain("FIRECRAWL_API_KEY");
      expect(Object.keys(variables)).not.toContain("HTTPS_PROXY");
      for (const name of ["HOME", "USERPROFILE", "TMPDIR"]) expect(variables[name]).toBe(folder);
      expect(NodeFS.existsSync(folder)).toBe(false);

      yield* reader.render(new URL("https://site.test/page#part"));
      expect(computer.runs.at(-1)!.arguments[1]).toBe("https://site.test/page");

      // Without a browser the program sends a plain request and calls that a success.
      computer.state.answer = answerFor({ engine: "http" });
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "failed" });
      computer.state.answer = JSON.stringify({ success: false, code: "RENDER_FAILED" });
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "failed" });
      computer.state.answer = JSON.stringify({ success: false, code: "SCRAPE_TIMEOUT" });
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "timeout" });

      computer.state.answer = answerFor() + " ".repeat(17 * 1024 * 1024);
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "failed" });

      const before = NodeFS.readFileSync(computer.copy);
      expect(yield* reader.remove).toMatchObject({ enabled: false, copy: { source: "found" } });
      expect(NodeFS.readFileSync(computer.copy).equals(before)).toBe(true);
      yield* reader.install({ allowDownload: false });
      NodeFS.rmSync(computer.copy);
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "off" });
      expect(yield* until(() => true)).toMatchObject({ enabled: true, copy: null, work: null });
      expect(yield* reader.isOn).toBe(false);
    }).pipe(
      Effect.provide(Layer.merge(computer.start(), Logger.layer([logger]))),
      Effect.withTracer(tracer),
    );
    for (const { attributes, events, name, status } of spans) {
      // What a span gave back is written nowhere, only that it did.
      const failure = status._tag === "Ended" && Exit.isFailure(status.exit) && status.exit;
      seen.push(name, attributes, events, failure);
    }
    const written = NodeUtil.inspect(seen, { depth: 12, showHidden: true });
    expect(written).toContain("RENDER_FAILED");
    expect(written).not.toContain("k3y");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("the first tutor requests after restart share the saved reader's version check", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy();
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      expect(yield* Effect.all([reader.isOn, reader.isOn], { concurrency: 2 })).toEqual([
        true,
        true,
      ]);
      expect(computer.runs.map((run) => run.arguments)).toEqual([["--version"]]);
    }).pipe(Effect.provide(computer.start({ enabled: true })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "a stalled version check leaves other tools available and finishes in the background",
  () =>
    Effect.gen(function* () {
      const computer = yield* makeComputer();
      computer.putCopy();
      computer.state.holdVersion = true;
      yield* Effect.gen(function* () {
        const reader = yield* FirecrawlLocal.FirecrawlLocal;
        const first = yield* Effect.forkChild(reader.isOn);
        yield* Deferred.await(computer.started);
        yield* TestClock.adjust("1 second");
        expect(yield* Fiber.join(first)).toBe(false);
        expect(yield* reader.isOn).toBe(false);
        computer.releaseVersion();
        yield* until((status) => status.work === null);
        expect(yield* reader.isOn).toBe(true);
        expect(computer.runs).toHaveLength(1);
      }).pipe(Effect.provide(computer.start({ enabled: true })));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("does not use a copy of another version, or one behind a link", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy("0.1.2");
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      const settings = yield* ServerSettings.ServerSettingsService;
      expect(yield* reader.install({ allowDownload: false })).toMatchObject({
        enabled: false,
        copy: null,
        problem: "copy-unusable",
      });
      computer.putCopy();
      expect(yield* reader.install({ allowDownload: false })).toMatchObject({ enabled: true });

      // The user updated it.
      computer.putCopy("0.1.10");
      expect(yield* reader.isOn).toBe(false);
      expect(yield* until((status) => status.problem !== null)).toMatchObject({
        enabled: false,
        problem: "copy-unusable",
      });

      const bin = NodePath.dirname(computer.copy);
      NodeFS.renameSync(bin, `${bin}-real`);
      NodeFS.symlinkSync(`${bin}-real`, bin, "junction");
      expect(yield* reader.install({ allowDownload: false })).toMatchObject({
        enabled: false,
        copy: null,
      });
      expect((yield* settings.getSettings).webPageReader).toEqual({
        enabled: false,
        offered: true,
      });
    }).pipe(Effect.provide(computer.start()));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("downloads its own copy, once, and only starts the file it expects", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.state.halfway = true;
    const layer = computer.start({ canDownload: true });
    const right = computer.state.file;
    // Left by a server that stopped in the middle, and by an older version.
    const { stateDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(layer));
    NodeFS.mkdirSync(NodePath.join(stateDir, "web-reader", "firecrawl-local-0.1.0"), {
      recursive: true,
    });
    NodeFS.writeFileSync(NodePath.join(stateDir, "web-reader", "download.part"), "half");
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      const settings = yield* ServerSettings.ServerSettingsService;
      const filesIn = (...parts: string[]) =>
        NodeFS.readdirSync(NodePath.join(stateDir, "web-reader", ...parts));
      expect(yield* reader.install({ allowDownload: false })).toMatchObject({
        enabled: false,
        downloadBytes: right.length,
      });

      yield* reader.install({ allowDownload: true });
      yield* until(
        (status) => status.work?.type === "downloading" && status.work.receivedBytes > 0,
      );
      expect(yield* reader.install({ allowDownload: true })).toMatchObject({
        enabled: true,
        work: { type: "downloading" },
      });
      yield* settings.updateSettings({ webPageReader: { enabled: false } });
      yield* Deferred.await(computer.downloadClosed);
      expect(yield* until((status) => status.work === null)).toMatchObject({
        enabled: false,
        problem: null,
      });
      yield* reader.cancel;
      expect(filesIn()).toEqual(["firecrawl-local-0.1.1"]);

      computer.state.halfway = false;
      computer.state.file = right.subarray(0, 10);
      yield* reader.install({ allowDownload: true });
      expect(yield* until((status) => status.problem !== null)).toMatchObject({
        copy: null,
        problem: "download",
      });
      computer.state.file = Buffer.concat([right, Buffer.from("extra")]);
      yield* reader.install({ allowDownload: true });
      expect(yield* until((status) => status.problem !== null)).toMatchObject({
        copy: null,
        problem: "unverified",
      });
      computer.state.file = Buffer.alloc(right.length, "x");
      yield* reader.install({ allowDownload: true });
      expect(yield* until((status) => status.problem !== null)).toMatchObject({
        enabled: true,
        copy: null,
        work: null,
        problem: "unverified",
      });
      expect(filesIn("firecrawl-local-0.1.1")).toEqual([]);

      computer.state.file = right;
      yield* reader.install({ allowDownload: true });
      expect(yield* until((status) => status.copy !== null)).toMatchObject({
        copy: { source: "heurel" },
        problem: null,
      });
      yield* reader.render(ADDRESS);

      const subscribed = yield* Deferred.make<void>();
      const watch = yield* reader.changes.pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.filter((status) => !status.enabled && status.copy === null),
        Stream.runHead,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      yield* reader.remove;
      yield* Fiber.join(watch);

      yield* reader.install({ allowDownload: true });
      yield* until((status) => status.copy?.source === "heurel");
      // Something changed the file: it is not started again.
      const own = NodePath.join(stateDir, "web-reader", "firecrawl-local-0.1.1", computer.fileName);
      NodeFS.writeFileSync(own, Buffer.alloc(right.length, "y"));
      const before = computer.runs.length;
      expect(yield* Effect.flip(reader.render(ADDRESS))).toMatchObject({ reason: "off" });
      expect(computer.runs).toHaveLength(before);
      yield* reader.remove;
      expect(filesIn()).not.toContain("firecrawl-local-0.1.1");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("times out a hung browser and stops its helpers", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy();
    computer.state.answer = "hang";
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      yield* reader.install({ allowDownload: false });
      const page = yield* Effect.forkChild(Effect.flip(reader.render(ADDRESS)));
      yield* Deferred.await(computer.started);
      yield* TestClock.adjust("45 seconds");
      expect(yield* Fiber.join(page)).toMatchObject({ reason: "timeout" });
      yield* Deferred.await(computer.stopped);
      expect(NodeFS.existsSync(computer.runs.at(-1)!.folder)).toBe(false);
    }).pipe(Effect.provide(computer.start()));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("stops the program and everything it started when it is removed", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy();
    computer.state.answer = "hang";
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      yield* reader.install({ allowDownload: false });
      const page = yield* Effect.forkChild(Effect.flip(reader.render(ADDRESS)));
      yield* Deferred.await(computer.started);
      yield* reader.remove;
      yield* Deferred.await(computer.stopped);
      expect(yield* Fiber.join(page)).toMatchObject({ reason: "failed" });
      expect(NodeFS.existsSync(computer.runs.at(-1)!.folder)).toBe(false);
    }).pipe(Effect.provide(computer.start()));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("cleans up a failed download before clearing active work for retries", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    const right = computer.state.file;
    const cleanupStarted = yield* Deferred.make<void>();
    const releaseCleanup = yield* Deferred.make<void>();
    let pausedOnce = false;
    const layer = computer.start({
      canDownload: true,
      fileSystem: (fs) => ({
        ...fs,
        remove: (target, options) => {
          if (!pausedOnce && target.endsWith(".part")) {
            pausedOnce = true;
            return Deferred.succeed(cleanupStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseCleanup)),
              Effect.andThen(fs.remove(target, options)),
            );
          }
          return fs.remove(target, options);
        },
      }),
    });
    computer.state.file = right.subarray(0, 10);
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      yield* reader.install({ allowDownload: true });
      yield* Deferred.await(cleanupStarted);
      expect(yield* until(() => true)).toMatchObject({ work: { type: "checking" }, problem: null });
      yield* Deferred.succeed(releaseCleanup, undefined);
      expect(
        yield* until((status) => status.work === null && status.problem === "download"),
      ).toMatchObject({ copy: null, work: null, problem: "download" });

      computer.state.file = right;
      yield* reader.install({ allowDownload: true });
      expect(yield* until((status) => status.copy?.source === "heurel")).toMatchObject({
        copy: { source: "heurel" },
        work: null,
        problem: null,
      });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("does not wait on a starting render when the reader is removed", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    computer.putCopy();
    const browserStarted = yield* Deferred.make<void>();
    const neverBrowser = yield* Deferred.make<string | undefined>();
    let holdBrowser = false;
    const layer = computer.start({
      browser: Effect.suspend(() =>
        holdBrowser
          ? Deferred.succeed(browserStarted, undefined).pipe(
              Effect.andThen(Deferred.await(neverBrowser)),
            )
          : Effect.succeed(process.execPath),
      ),
    });
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      yield* reader.install({ allowDownload: false });
      holdBrowser = true;
      const page = yield* Effect.forkChild(Effect.flip(reader.render(ADDRESS)));
      yield* Deferred.await(browserStarted);
      holdBrowser = false;
      expect(yield* reader.remove).toMatchObject({ enabled: false });
      expect(yield* Fiber.join(page)).toMatchObject({ reason: "off" });
      expect(computer.runs.filter((run) => run.arguments[0] === "scrape")).toEqual([]);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("notifies status subscribers when remove deletes the binary but fails on its folder", () =>
  Effect.gen(function* () {
    const computer = yield* makeComputer();
    let failFolder = false;
    const layer = computer.start({
      canDownload: true,
      fileSystem: (fs) => ({
        ...fs,
        remove: (target, options) => {
          if (failFolder && NodePath.basename(target) === "firecrawl-local-0.1.1") {
            return fs
              .remove(NodePath.join(target, computer.fileName), { force: true })
              .pipe(Effect.andThen(fs.remove(NodePath.join(target, "missing-lock"))));
          }
          return fs.remove(target, options);
        },
      }),
    });
    yield* Effect.gen(function* () {
      const reader = yield* FirecrawlLocal.FirecrawlLocal;
      yield* reader.install({ allowDownload: true });
      yield* until((status) => status.copy?.source === "heurel");

      const subscribed = yield* Deferred.make<void>();
      const watch = yield* reader.changes.pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.filter((status) => !status.enabled && status.copy === null),
        Stream.runHead,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);

      failFolder = true;
      expect(yield* Effect.flip(reader.remove)).toMatchObject({ operation: "remove" });
      expect(yield* Fiber.join(watch)).toMatchObject({ _tag: "Some" });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
