// oxlint-disable effecttsgo/node-builtin-import -- FileSystem has no lstat, and Effect no streaming hash.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  WebPageReaderError,
  type WebPageReaderInstallInput,
  type WebPageReaderStatus,
} from "@heurel/contracts/webPageReader";
import { isWindowsRenameLock } from "@heurel/shared/atomicWrite";
import * as HostProcess from "@heurel/shared/HostProcess";
import { pageRoute } from "@heurel/shared/pageAddress";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { windowsKillJob } from "../process/windowsJob.ts";
import * as ServerSettings from "../serverSettings.ts";
import { findBrowser } from "./findBrowser.ts";
import {
  FIRECRAWL_LOCAL_BUILDS,
  FIRECRAWL_LOCAL_VERSION,
  type FirecrawlLocalBuild,
  firecrawlLocalPlatform,
} from "./firecrawlLocalBuilds.ts";

const PROGRAM = "firecrawl-local";
const RELEASE = `${PROGRAM}-${FIRECRAWL_LOCAL_VERSION}`;
const PART_PREFIX = "download-";

/** The program's own limit is shorter, so that it can still say what went wrong. */
const RENDER_TIMEOUT = "45 seconds";
const RENDER_ARGUMENTS = [
  "--public-only",
  "--browser",
  "always",
  "--format",
  "rawHtml",
  "--timeout",
  "40000",
];
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
const VERSION_TIMEOUT = "5 seconds";
const DISCOVERY_WAIT = Duration.seconds(1);
const MAX_VERSION_BYTES = 4 * 1024;
const STALLED_DOWNLOAD = "1 minute";
const PROGRESS_EVERY_MS = 250;

/**
 * Process errors include arguments, and the address may contain a private key.
 */
export class FirecrawlLocalError extends Schema.TaggedError<FirecrawlLocalError>()(
  "FirecrawlLocalError",
  { reason: Schema.Literals(["off", "failed", "timeout"]) },
) {
  override get message(): string {
    if (this.reason === "timeout") return "Firecrawl Local took too long to open the page.";
    return this.reason === "off"
      ? "Firecrawl Local is not in use."
      : "Firecrawl Local could not open the page.";
  }
}

class DownloadError extends Schema.TaggedError<DownloadError>()("FirecrawlLocalDownloadError", {
  reason: Schema.String,
  isUnverified: Schema.optionalKey(Schema.Boolean),
}) {
  override get message(): string {
    return `Could not download Firecrawl Local: ${this.reason}.`;
  }
}

export interface RenderedPage {
  readonly url: string;
  /** The website's own answer. The program reports a 404 as a success. */
  readonly status: number;
  readonly html: string;
}

/** Firecrawl Local: a program that opens a web page in a browser and returns the finished HTML. */
export class FirecrawlLocal extends Context.Service<
  FirecrawlLocal,
  {
    /** The state now, and after every change. */
    readonly changes: Stream.Stream<WebPageReaderStatus>;
    /** Uses the copy on this computer, or starts a download. A second call joins the first. */
    readonly install: (
      input: WebPageReaderInstallInput,
    ) => Effect.Effect<WebPageReaderStatus, WebPageReaderError>;
    readonly cancel: Effect.Effect<WebPageReaderStatus, WebPageReaderError>;
    /** Deletes Heurel's own copy, never one that the user installed. */
    readonly remove: Effect.Effect<WebPageReaderStatus, WebPageReaderError>;
    /** Whether the user switched it on and there is a program for it. */
    readonly isOn: Effect.Effect<boolean>;
    readonly render: (address: URL) => Effect.Effect<RenderedPage, FirecrawlLocalError>;
  }
>()("heurel/webReader/FirecrawlLocal") {}

const Answer = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      success: Schema.Literal(true),
      data: Schema.Struct({
        rawHtml: Schema.String,
        metadata: Schema.Struct({
          url: Schema.String,
          statusCode: Schema.Int,
          // Without a browser the program quietly sends a plain request.
          engine: Schema.Literal("local-browser"),
        }),
      }),
    }),
    Schema.Struct({ success: Schema.Literal(false), code: Schema.String }),
  ]),
);
const decodeAnswer = Schema.decodeUnknownOption(Answer);

class Copy extends Data.Class<{
  readonly source: "heurel" | "found";
  readonly file: string;
  /** Changes with the file, so a verdict is about this file only. */
  readonly identity: string;
}> {}

const lstat = (target: string) =>
  Effect.promise(() => NodeFSP.lstat(target).catch(() => undefined));

const identityOf = (info: { size: number; mtimeMs: number; dev: number; ino: number }) =>
  [info.size, info.mtimeMs, info.dev, info.ino].join(":");

export interface FirecrawlLocalOptions {
  readonly build: FirecrawlLocalBuild | undefined;
  /** Home folder of the account that runs the server, whatever `HOME` says. */
  readonly home: string | undefined;
  /** Path of a Chrome or Edge on this computer. */
  readonly browser: Effect.Effect<string | undefined>;
  /** Tests run a script in place of the program. */
  readonly command?: (file: string) => readonly [string, ...string[]];
}

export const make = Effect.fnUntraced(function* (options: FirecrawlLocalOptions) {
  const { browser, build, home } = options;
  const command = options.command ?? ((file: string) => [file] as const);
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;

  const fileName = platform === "win32" ? `${PROGRAM}.exe` : PROGRAM;
  const root = path.join(config.stateDir, "web-reader");
  const ownFile = path.join(root, RELEASE, fileName);
  // Chrome puts a socket in its temp folder, and a socket's path may have about 100 characters.
  const runsRoot = platform === "win32" ? path.join(root, "runs") : "/tmp";
  const runPrefix = `heurel-web-${NodeCrypto.createHash("sha256").update(root).digest("hex").slice(0, 8)}-`;

  // Windows keeps a file locked for a moment after its program or a virus scanner is done.
  const discard = (target: string) =>
    fileSystem
      .remove(target, { recursive: true, force: true })
      .pipe(Effect.retry({ times: 5, schedule: Schedule.exponential("100 millis") }));

  /** One at a time: installing, removing, and a check of the copy that was found. */
  const changing = yield* Semaphore.make(1);
  const running = yield* Semaphore.make(1);
  const downloading = yield* FiberHandle.make<void>();
  const verifying = yield* FiberHandle.make<void, never>();
  const live = yield* SubscriptionRef.make<Pick<WebPageReaderStatus, "work" | "problem">>({
    work: null,
    problem: null,
  });
  const report = (next: Partial<Pick<WebPageReaderStatus, "work" | "problem">>) =>
    SubscriptionRef.update(live, (current) => ({ ...current, ...next }));
  /** Whether a file is the program, by the file's identity. */
  const verdicts = new Map<string, boolean>();
  let stopRun = yield* Deferred.make<void>();
  let removing = false;

  const wanted = settings.getSettings.pipe(
    Effect.map(({ webPageReader }) => webPageReader.enabled),
    Effect.orElseSucceed(() => false),
  );
  const choose = (choice: { readonly enabled: boolean; readonly offered?: boolean }) =>
    settings.updateSettings({ webPageReader: choice });

  const isTheBuild = Effect.fnUntraced(function* (file: string, expected: FirecrawlLocalBuild) {
    const hash = NodeCrypto.createHash("sha256");
    yield* fileSystem
      .stream(file)
      .pipe(Stream.runForEach((chunk) => Effect.sync(() => void hash.update(chunk))));
    return hash.digest("hex") === expected.sha256;
  });

  const lookForOwn = Effect.fnUntraced(function* () {
    if (build === undefined) return undefined;
    const info = yield* lstat(ownFile);
    if (info?.isFile() !== true || info.size !== build.size) return undefined;
    const identity = `own:${identityOf(info)}`;
    if (!verdicts.has(identity)) {
      const isRight = yield* isTheBuild(ownFile, build).pipe(Effect.orElseSucceed(() => false));
      verdicts.set(identity, isRight);
    }
    return verdicts.get(identity) === true
      ? new Copy({ source: "heurel", file: ownFile, identity })
      : undefined;
  });

  /** Where `cargo install` puts it. Nothing that a project or a variable names is looked at. */
  const lookForFound = Effect.fnUntraced(function* () {
    if (home === undefined) return undefined;
    const bin = path.join(home, ".cargo", "bin");
    const file = path.join(bin, fileName);
    const places = [path.join(home, ".cargo"), bin, file];
    let identity = "";
    for (const place of places) {
      const info = yield* lstat(place);
      if (info === undefined || info.isSymbolicLink()) return undefined;
      if (place === file ? !info.isFile() : !info.isDirectory()) return undefined;
      // Windows has neither owners nor these rights here.
      const isOthers = platform !== "win32" && info.uid !== process.getuid?.();
      const isOpenToAll = platform !== "win32" && (info.mode & 0o002) !== 0;
      if (isOthers || isOpenToAll) return undefined;
      identity = `found:${identityOf(info)}`;
    }
    return new Copy({ source: "found", file, identity });
  });

  const look = Effect.gen(function* () {
    return (yield* lookForOwn()) ?? (yield* lookForFound());
  });
  const verdictOf = (copy: Copy) => verdicts.get(copy.identity);

  /** An empty folder that stands in for the home folder, and is gone after the run. */
  const holdRunFolder = Effect.acquireRelease(
    Effect.gen(function* () {
      const folder = path.join(runsRoot, `${runPrefix}${(yield* random.uuidV4()).slice(0, 8)}`);
      if (platform === "win32") yield* fileSystem.makeDirectory(runsRoot, { recursive: true });
      yield* fileSystem.makeDirectory(folder, { mode: 0o700 });
      return folder;
    }),
    (folder) => discard(folder).pipe(Effect.ignore({ log: true })),
  );

  /** A short list on purpose: a saved key or login could switch Firecrawl's cloud on. */
  const variablesFor = Effect.fnUntraced(function* (folder: string, chrome: string | undefined) {
    const own = {
      HOME: folder,
      USERPROFILE: folder,
      TEMP: folder,
      TMP: folder,
      TMPDIR: folder,
      FIRECRAWL_CLOUD: "off",
      FIRECRAWL_LOCAL_HOME: folder,
      FIRECRAWL_CLI_CREDENTIALS: path.join(folder, "no-login.json"),
      ...(chrome === undefined ? {} : { FIRECRAWL_CHROME_PATH: chrome }),
    };
    // Chrome for Linux starts with a script that needs the usual commands.
    if (platform !== "win32") return { ...own, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
    // Chrome does not start without these two folders.
    const local = path.join(folder, "AppData", "Local");
    const roaming = path.join(folder, "AppData", "Roaming");
    yield* fileSystem.makeDirectory(local, { recursive: true });
    yield* fileSystem.makeDirectory(roaming, { recursive: true });
    const system = ["SystemRoot", "WINDIR", "SystemDrive", "ComSpec"].map(
      (name) => [name, environment[name]] as const,
    );
    return { ...Object.fromEntries(system), ...own, LOCALAPPDATA: local, APPDATA: roaming };
  });

  /** Starts the program and gives what it wrote. Everything it started is stopped in the end. */
  const run = Effect.fnUntraced(
    function* (
      copy: Copy,
      input: {
        readonly arguments: ReadonlyArray<string>;
        readonly chrome?: string;
        readonly maxBytes: number;
      },
    ) {
      const work = Effect.gen(function* () {
        const folder = yield* holdRunFolder;
        const [file, ...before] = command(copy.file);
        const child = yield* spawner.spawn(
          ChildProcess.make(file, [...before, ...input.arguments], {
            cwd: folder,
            env: yield* variablesFor(folder, input.chrome),
            stdin: "ignore",
            stderr: "ignore",
            killSignal: "SIGKILL",
          }),
        );
        // Chrome's helpers outlive the program on Windows, and then lock the folder.
        const job = platform === "win32" ? windowsKillJob(child.pid) : undefined;
        yield* Effect.addFinalizer(() => Effect.sync(() => job?.stop()));
        let size = 0;
        const chunks: Uint8Array[] = [];
        yield* child.stdout.pipe(
          Stream.takeWhile((chunk) => {
            size += chunk.byteLength;
            chunks.push(chunk);
            return size <= input.maxBytes;
          }),
          Stream.runDrain,
        );
        if (size > input.maxBytes) return undefined;
        return { code: yield* child.exitCode, text: Buffer.concat(chunks).toString("utf8") };
      });
      return yield* Effect.scoped(work);
    },
    // Node throws some errors of a start, such as a policy that blocks the program.
    Effect.catchDefect(() => Effect.undefined),
    Effect.orElseSucceed(() => undefined),
  );

  /**
   * Asks a copy that was found for its version, once for each file. Needs `changing`. After a bad
   * answer `work` stays until `turnOff`, so that nobody sees a state in between.
   */
  const check = Effect.fnUntraced(
    function* (copy: Copy, tries: number) {
      yield* report({ work: { type: "checking" } });
      let isRight = false;
      for (let attempt = 0; attempt < tries && !isRight; attempt += 1) {
        const answer = yield* run(copy, {
          arguments: ["--version"],
          maxBytes: MAX_VERSION_BYTES,
        }).pipe(
          Effect.timeoutOrElse({ duration: VERSION_TIMEOUT, orElse: () => Effect.undefined }),
        );
        isRight =
          answer?.code === 0 &&
          answer.text.replace(/\r?\n$/, "") === `${PROGRAM} ${FIRECRAWL_LOCAL_VERSION}`;
      }
      verdicts.set(copy.identity, isRight);
      if (isRight) yield* report({ work: null });
      return isRight;
    },
    Effect.onInterrupt(() => report({ work: null })),
  );
  const turnOff = choose({ enabled: false }).pipe(
    Effect.ensuring(report({ work: null, problem: "copy-unusable" })),
  );

  /** Checks again after a restart, or when the user changed their copy, before it counts as on. */
  const recheck = changing.withPermits(1)(
    Effect.gen(function* () {
      if (!(yield* wanted)) return;
      const copy = yield* look;
      if (copy === undefined || verdictOf(copy) !== undefined) return;
      // The computer may just have started, with much else to do.
      if (!(yield* check(copy, 2))) yield* turnOff;
    }).pipe(Effect.ignore({ log: true })),
  );

  // A tutor can cache its first tool list. All requests in the MCP handshake share one wait.
  let waitUntilNanos = 0n;
  const verifyInBackground = FiberHandle.run(
    verifying,
    Effect.gen(function* () {
      waitUntilNanos = (yield* Clock.monotonicTimeNanos) + Duration.toNanosUnsafe(DISCOVERY_WAIT);
      yield* recheck;
    }),
    { onlyIfMissing: true },
  );

  const status = Effect.gen(function* () {
    const enabled = yield* wanted;
    const copy = yield* look;
    const { problem, work } = yield* SubscriptionRef.get(live);
    const needsCheck = enabled && copy !== undefined && verdictOf(copy) === undefined;
    if (needsCheck) yield* verifyInBackground;
    const isUsable = copy !== undefined && verdictOf(copy) !== false;
    return {
      enabled,
      copy: isUsable ? { source: copy.source, folder: path.dirname(copy.file) } : null,
      downloadBytes: build?.size ?? null,
      hasBrowser: (yield* browser) !== undefined,
      work: work ?? (needsCheck ? { type: "checking" as const } : null),
      problem,
    } satisfies WebPageReaderStatus;
  });

  const isOn = Effect.gen(function* () {
    if (!(yield* wanted)) return false;
    const copy = yield* look;
    if (copy === undefined) return false;
    const verified = verdictOf(copy);
    if (verified !== undefined) return verified;
    yield* verifyInBackground;
    const remaining = waitUntilNanos - (yield* Clock.monotonicTimeNanos);
    if (remaining > 0n) {
      yield* FiberHandle.awaitEmpty(verifying).pipe(
        Effect.timeoutOption(Duration.nanos(remaining)),
      );
    }
    const current = (yield* wanted) ? yield* look : undefined;
    return current !== undefined && verdictOf(current) === true;
  }).pipe(Effect.timeoutOrElse({ duration: DISCOVERY_WAIT, orElse: () => Effect.succeed(false) }));

  const changes = Stream.unwrap(
    settings.subscribeChanges.pipe(
      Effect.map((settingsChanges) =>
        Stream.merge(SubscriptionRef.changes(live), settingsChanges).pipe(
          Stream.mapEffect(() => status),
          Stream.changes,
        ),
      ),
    ),
  );

  const download = Effect.fnUntraced(
    function* (expected: FirecrawlLocalBuild) {
      const partFile = path.join(
        root,
        `${PART_PREFIX}${(yield* random.uuidV4()).slice(0, 8)}.part`,
      );
      yield* Effect.gen(function* () {
        yield* fileSystem.makeDirectory(path.dirname(ownFile), { recursive: true });
        const response = yield* http.execute(HttpClientRequest.get(expected.url));
        if (response.status !== 200) {
          return yield* new DownloadError({ reason: `status ${response.status}` });
        }
        let receivedBytes = 0;
        let reportedAt = 0;
        yield* response.stream.pipe(
          Stream.timeoutOrElse({
            duration: STALLED_DOWNLOAD,
            orElse: () => Stream.fail(new DownloadError({ reason: "stalled" })),
          }),
          Stream.tap((chunk) =>
            Effect.gen(function* () {
              receivedBytes += chunk.byteLength;
              if (receivedBytes > expected.size) {
                return yield* new DownloadError({ reason: "too large", isUnverified: true });
              }
              const now = yield* Clock.currentTimeMillis;
              if (now - reportedAt < PROGRESS_EVERY_MS) return;
              reportedAt = now;
              yield* report({ work: { type: "downloading", receivedBytes } });
            }),
          ),
          Stream.run(fileSystem.sink(partFile, { mode: 0o700 })),
        );
        yield* report({ work: { type: "checking" } });
        if (receivedBytes < expected.size) {
          return yield* new DownloadError({ reason: "cut short" });
        }
        if (!(yield* isTheBuild(partFile, expected))) {
          return yield* new DownloadError({ reason: "not the expected file", isUnverified: true });
        }
        yield* fileSystem.rename(partFile, ownFile).pipe(
          Effect.retry({
            times: 20,
            schedule: Schedule.spaced("100 millis"),
            while: isWindowsRenameLock,
          }),
        );
      }).pipe(Effect.ensuring(discard(partFile).pipe(Effect.ignore({ log: true }))));
    },
    (effect) =>
      effect.pipe(
        Effect.andThen(report({ work: null })),
        Effect.catch((error) =>
          Effect.logWarning("Could not install Firecrawl Local.", error).pipe(
            Effect.andThen(
              report({
                work: null,
                problem:
                  error._tag === "FirecrawlLocalDownloadError" && error.isUnverified === true
                    ? "unverified"
                    : "download",
              }),
            ),
          ),
        ),
        Effect.onInterrupt(() => report({ work: null })),
      ),
  );

  const change = <A, E>(operation: WebPageReaderError["operation"], work: Effect.Effect<A, E>) =>
    changing
      .withPermits(1)(work)
      .pipe(
        Effect.mapError((cause) => new WebPageReaderError({ operation, cause })),
        Effect.andThen(status),
        Effect.withSpan(`FirecrawlLocal.${operation}`),
      );

  const installNow = Effect.fnUntraced(function* (allowed: FirecrawlLocalBuild | undefined) {
    if ((yield* SubscriptionRef.get(live)).work !== null) return;
    yield* report({ problem: null });
    const copy = yield* look;
    const isKnownBad = copy !== undefined && verdictOf(copy) === false;
    if ((copy === undefined || isKnownBad) && allowed === undefined) {
      return yield* choose({ enabled: false, offered: true });
    }
    yield* choose({ enabled: true, offered: true });
    if (copy !== undefined && !isKnownBad) {
      if (verdictOf(copy) === true || (yield* check(copy, 1))) return;
    }
    if (allowed === undefined) return yield* turnOff;
    yield* report({ work: { type: "downloading", receivedBytes: 0 } });
    yield* FiberHandle.run(downloading, download(allowed));
  });
  const install = ({ allowDownload }: WebPageReaderInstallInput) =>
    change("install", installNow(allowDownload ? build : undefined));

  const cancel = change(
    "cancel",
    choose({ enabled: false }).pipe(
      Effect.andThen(FiberHandle.clear(downloading)),
      Effect.andThen(report({ problem: null })),
    ),
  );

  const remove = change(
    "remove",
    Effect.gen(function* () {
      yield* choose({ enabled: false });
      yield* FiberHandle.clear(downloading);
      yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          removing = true;
        }),
        () =>
          Deferred.succeed(stopRun, undefined).pipe(
            Effect.andThen(running.withPermits(1)(discard(path.dirname(ownFile)))),
          ),
        (_, exit) =>
          Effect.sync(() => {
            removing = false;
          }).pipe(Effect.andThen(Exit.isSuccess(exit) ? Effect.void : report({}))),
      );
      yield* report({ problem: null });
    }),
  );

  const failed = new FirecrawlLocalError({ reason: "failed" });
  const timedOut = new FirecrawlLocalError({ reason: "timeout" });
  const render = Effect.fn("FirecrawlLocal.render")(function* (address: URL) {
    yield* recheck;
    return yield* running.withPermits(1)(
      Effect.gen(function* () {
        const stop = (stopRun = yield* Deferred.make<void>());
        if (removing) return yield* new FirecrawlLocalError({ reason: "off" });
        const copy = (yield* wanted) ? yield* look : undefined;
        const chrome = yield* browser.pipe(
          Effect.raceFirst(Deferred.await(stop).pipe(Effect.as(undefined))),
        );
        if (
          removing ||
          copy === undefined ||
          verdictOf(copy) !== true ||
          chrome === undefined ||
          !(yield* wanted)
        ) {
          return yield* new FirecrawlLocalError({ reason: "off" });
        }
        const target = new URL(address);
        target.hash = pageRoute(address);
        const answer = yield* run(copy, {
          arguments: ["scrape", target.href, ...RENDER_ARGUMENTS],
          chrome,
          maxBytes: MAX_ANSWER_BYTES,
        }).pipe(
          Effect.timeoutOrElse({ duration: RENDER_TIMEOUT, orElse: () => Effect.fail(timedOut) }),
          Effect.raceFirst(Deferred.await(stop)),
        );
        const page = Option.getOrUndefined(decodeAnswer(answer?.text));
        if (answer?.code !== 0 || page?.success !== true) {
          const code = page?.success === false ? page.code : "";
          yield* Effect.logWarning("Firecrawl Local could not open a web page.", {
            code: /^[A-Z_]{1,40}$/.test(code) ? code : "NO_ANSWER",
          });
          // It may be gone, or be another file by now.
          yield* report({});
          return yield* code === "SCRAPE_TIMEOUT" ? timedOut : failed;
        }
        const { metadata, rawHtml } = page.data;
        return { url: metadata.url, status: metadata.statusCode, html: rawHtml };
      }),
    );
  });

  // Left by a server that stopped while it was at work.
  const runs = yield* fileSystem.readDirectory(runsRoot).pipe(Effect.orElseSucceed(() => []));
  const others = yield* fileSystem.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
  yield* Effect.forEach(
    [
      ...runs.filter((name) => name.startsWith(runPrefix)).map((name) => path.join(runsRoot, name)),
      ...others
        .filter((name) => name !== RELEASE && name !== "runs")
        .map((name) => path.join(root, name)),
    ],
    (leftover) => discard(leftover).pipe(Effect.ignore({ log: true })),
    { discard: true },
  ).pipe(changing.withPermits(1), Effect.forkScoped);

  // The switch in Settings changes only the setting.
  const settingsChanges = yield* settings.subscribeChanges;
  yield* settingsChanges.pipe(
    Stream.runForEach(() =>
      wanted.pipe(
        Effect.flatMap((enabled) => (enabled ? Effect.void : FiberHandle.clear(downloading))),
      ),
    ),
    Effect.forkScoped,
  );

  return FirecrawlLocal.of({ changes, install, cancel, remove, isOn, render });
});

const accountHome = () => {
  try {
    return NodeOS.userInfo().homedir || undefined;
  } catch {
    return undefined;
  }
};

export const layer = Layer.effect(
  FirecrawlLocal,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const environment = yield* HostProcess.Environment;
    const home = accountHome();
    const target = firecrawlLocalPlatform({
      platform,
      architecture: yield* HostProcess.Architecture,
      glibc: yield* HostProcess.GlibcVersion,
    });
    return yield* make({
      build: target === undefined ? undefined : FIRECRAWL_LOCAL_BUILDS[target],
      home,
      browser: findBrowser({ platform, environment, home }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      ),
    });
  }),
);
