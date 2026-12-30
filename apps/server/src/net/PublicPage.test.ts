// oxlint-disable-next-line effecttsgo/node-builtin-import -- a raw website that misbehaves on its socket
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeZlib from "node:zlib";

import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import * as PublicPage from "./PublicPage.ts";

const PUBLIC = "93.184.215.14";
type Answer = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => void;

/** A website on this computer. Its names resolve to a public address, whose connections end here. */
const website = Effect.fn("test.website")(function* (
  answers: Record<string, Answer>,
  resolve: (host: string) => string | undefined = (host) =>
    host.endsWith(".test") ? PUBLIC : undefined,
) {
  const requests: string[] = [];
  const server = yield* Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const created = NodeHttp.createServer((request, response) => {
        requests.push(request.url ?? "");
        const answer = answers[(request.url ?? "").split("?", 1)[0]!];
        if (answer !== undefined) return answer(request, response);
        response.writeHead(404).end("<h1>Nothing here</h1>");
      });
      created.listen(0, "127.0.0.1", () => resume(Effect.succeed(created)));
    }),
    (created) =>
      Effect.callback<void>((resume) => {
        created.closeAllConnections();
        created.close(() => resume(Effect.void));
      }),
  );
  const { port } = server.address() as NodeNet.AddressInfo;
  const layer = PublicPage.layerTest({ resolve, address: PUBLIC, port });
  const open = (address: string) =>
    PublicPage.PublicPage.use((pages) => pages.open(new URL(address))).pipe(Effect.provide(layer));
  const openIfChanged = (address: string, known: PublicPage.PageValidators) =>
    PublicPage.PublicPage.use((pages) => pages.openIfChanged(new URL(address), known)).pipe(
      Effect.provide(layer),
    );
  return {
    requests,
    open,
    openIfChanged,
    problem: (address: string) => Effect.map(Effect.flip(open(address)), (error) => error.reason),
  };
});

const html =
  (body: string, status = 200): Answer =>
  (_request, response) =>
    response.writeHead(status, { "content-type": "text/html; charset=Shift_JIS" }).end(body);
const redirect =
  (location: string): Answer =>
  (_request, response) =>
    response.writeHead(302, { location }).end();

const PRIVATE = [
  "http://127.0.0.1/",
  "http://[::1]/",
  "http://0x7f000001/",
  "http://2130706433/",
  "http://169.254.169.254/latest/meta-data",
  "http://192.168.1.1/",
  "http://[2002:7f00:1::]/",
  "http://[::ffff:127.0.0.1]/",
  "http://home.test/",
  "http://site.test:8080/",
  "ftp://site.test/",
];

it.effect("connects to nothing private, asked directly or sent on by a public page", () =>
  Effect.gen(function* () {
    const site = yield* website(
      Object.fromEntries(PRIVATE.map((address, index) => [`/${index}`, redirect(address)])),
      (host) => (host === "home.test" ? "127.0.0.1" : PUBLIC),
    );
    for (const [index, address] of PRIVATE.entries()) {
      expect([address, yield* site.problem(address)]).toEqual([address, "private-address"]);
      expect([address, yield* site.problem(`http://site.test/${index}`)]).toEqual([
        address,
        "private-address",
      ]);
    }
    expect(site.requests).toEqual(PRIVATE.map((_, index) => `/${index}`));
    expect(yield* site.problem("http://me:secret@site.test/")).toBe("bad-address");
  }).pipe(Effect.scoped),
);

it.effect("refuses a name that turns private between the check and the connection", () =>
  Effect.gen(function* () {
    let lookups = 0;
    const site = yield* website({ "/": html("reached") }, () => {
      lookups += 1;
      return lookups === 1 ? PUBLIC : "127.0.0.1";
    });
    expect(yield* site.problem("http://rebind.test/")).toBe("private-address");
    expect(lookups).toBe(2);
    expect(site.requests).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("sends nothing of the learner's and says what the website answered", () =>
  Effect.gen(function* () {
    let headers: NodeHttp.IncomingHttpHeaders = {};
    const challenge = "<title>Just a moment...</title><script>window._cf_chl_opt={}</script>";
    const site = yield* website({
      "/start": redirect("/end?key=1"),
      "/end": (request, response) => {
        headers = request.headers;
        html("<p>Hello")(request, response);
      },
      "/loop": redirect("/loop"),
      "/401": html("", 401),
      "/403": html("", 403),
      "/challenge": html(challenge, 503),
      "/429": html("", 429),
      "/503": html("", 503),
    });
    const page = yield* site.open("http://site.test/start#/hooks");
    expect(page.url.href).toBe("http://site.test/end?key=1#/hooks");
    expect(page).toMatchObject({ contentType: "text/html", charset: "Shift_JIS" });
    expect(Object.keys(headers).toSorted()).toEqual([
      "accept",
      "accept-encoding",
      "connection",
      "host",
      "user-agent",
    ]);
    expect(headers["user-agent"]).toMatch(/^Heurel\/[\d.]+$/);
    expect(site.requests).toContain("/end?key=1");

    const problems = yield* Effect.forEach(
      ["401", "403", "challenge", "404", "429", "503", "loop"],
      (path) => Effect.map(site.problem(`http://site.test/${path}`), (reason) => [path, reason]),
    );
    expect(Object.fromEntries(problems)).toEqual({
      "401": "needs-sign-in",
      "403": "site-refused",
      challenge: "site-refused",
      "404": "page-not-found",
      "429": "site-refused",
      "503": "site-down",
      loop: "needs-browser",
    });
    const inBrowser = yield* Effect.flip(site.open("http://site.test/403"));
    expect(inBrowser.mayOpenInBrowser).toBe(true);
    expect(yield* site.problem("http://unknown.example/")).toMatch(/^no-(such-site|connection)$/);
  }).pipe(Effect.scoped),
);

it.effect("asks whether a page changed, and takes 304 for an answer only then", () =>
  Effect.gen(function* () {
    const conditions: unknown[] = [];
    const site = yield* website({
      "/moved": redirect("/page"),
      "/page": ({ headers }, response) => {
        conditions.push([headers["if-none-match"], headers["if-modified-since"]]);
        const isSame = headers["if-none-match"] === '"2"';
        response.writeHead(isSame ? 304 : 200, { etag: '"2"', "last-modified": "yesterday" });
        response.end(isSame ? undefined : "Hello");
      },
      "/odd": (_request, response) => response.writeHead(304).end(),
    });
    const page = yield* site.openIfChanged("http://site.test/page", { lastModified: "last week" });
    expect(page?.validators).toEqual({ etag: '"2"', lastModified: "yesterday" });
    expect(yield* site.openIfChanged("http://site.test/page", page!.validators!)).toBeUndefined();
    // The validators can belong to the page that the redirect led to before.
    const moved = yield* site.openIfChanged("http://site.test/moved", page!.validators!);
    expect(moved?.validators).toEqual({});
    expect(conditions).toEqual([
      [undefined, "last week"],
      ['"2"', undefined],
      [undefined, undefined],
    ]);
    expect(yield* site.problem("http://site.test/odd")).toBe("site-down");
    expect(yield* Effect.flip(site.openIfChanged("http://site.test/odd", {}))).toMatchObject({
      reason: "site-down",
    });
  }).pipe(Effect.scoped),
);

it.effect(
  "stops at 16 MB, also of what a small answer unpacks to, and waits for no body it will not use",
  () =>
    Effect.gen(function* () {
      const bomb = NodeZlib.gzipSync(Buffer.alloc(17 * 1024 * 1024));
      const site = yield* website({
        "/bomb": (_request, response) =>
          response.writeHead(200, { "content-encoding": "gzip" }).end(bomb),
        "/endless": (_request, response) => {
          const chunk = Buffer.alloc(256 * 1024, "a");
          const more = () => {
            while (!response.destroyed && response.write(chunk));
          };
          response.on("drain", more);
          more();
        },
        // Neither ever sends its body.
        "/announced": (_request, response) =>
          response.writeHead(200, { "content-length": 50_000_000 }).flushHeaders(),
        "/moved": (_request, response) =>
          response
            .writeHead(302, { location: "/packed", "transfer-encoding": "chunked" })
            .flushHeaders(),
        "/packed": (_request, response) =>
          response
            .writeHead(200, { "content-encoding": "br" })
            .end(NodeZlib.brotliCompressSync("Hello")),
      });
      expect(yield* site.problem("http://site.test/bomb")).toBe("too-large");
      expect(yield* site.problem("http://site.test/endless")).toBe("too-large");
      expect(yield* site.problem("http://site.test/announced")).toBe("too-large");
      const packed = yield* site.open("http://site.test/moved");
      expect(Buffer.from(packed.bytes).toString()).toBe("Hello");
    }).pipe(Effect.scoped),
);

it.effect("closes the connection when the learner stops and when a website takes too long", () =>
  Effect.gen(function* () {
    const started = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const closed = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    let count = 0;
    const site = yield* website({
      "/slow": (request, response) => {
        const index = count;
        count += 1;
        response.writeHead(200, { "content-type": "text/html" }).write("a");
        request.socket.once("close", () => Deferred.doneUnsafe(closed[index]!, Effect.void));
        Deferred.doneUnsafe(started[index]!, Effect.void);
      },
    });
    const stopped = yield* Effect.forkChild(site.open("http://site.test/slow"));
    yield* Deferred.await(started[0]!);
    yield* Fiber.interrupt(stopped);
    yield* Deferred.await(closed[0]!);

    const waiting = yield* Effect.forkChild(site.problem("http://site.test/slow"));
    yield* Deferred.await(started[1]!);
    yield* TestClock.adjust("20 seconds");
    expect(yield* Fiber.join(waiting)).toBe("timeout");
    yield* Deferred.await(closed[1]!);
  }).pipe(Effect.scoped),
);
