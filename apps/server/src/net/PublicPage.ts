import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import packageJson from "../../package.json" with { type: "json" };
import { HUMAN_CHECK_SCAN_CHARS, isHumanCheck } from "./humanCheck.ts";
import * as PublicAddress from "@heurel/shared/publicAddress";

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT = "20 seconds";

/**
 * Carries no cause on purpose: the errors of the client, the resolver and the socket all name the
 * address, which can hold a private key, and a cause ends up in logs and traces.
 */
export class PublicPageError extends Schema.TaggedError<PublicPageError>()("PublicPageError", {
  reason: Schema.Literals([
    "bad-address",
    "private-address",
    "no-such-site",
    "no-connection",
    "needs-sign-in",
    "page-not-found",
    "site-refused",
    "site-down",
    "needs-browser",
    "timeout",
    "too-large",
    "no-text",
    "unsupported",
  ]),
  /** A browser may still get what the website did not give Heurel. */
  mayOpenInBrowser: Schema.optionalKey(Schema.Boolean),
}) {
  override get message(): string {
    return `Could not open the web page: ${this.reason}.`;
  }
}

export interface FetchedPage {
  /** Where the redirects ended. */
  readonly url: URL;
  readonly bytes: Uint8Array;
  /** Lower case, without its parameters; empty when the website named none. */
  readonly contentType: string;
  readonly charset: string | undefined;
  /** What the website wants to hear next time, to say whether the page changed. */
  readonly validators?: PageValidators;
}

export interface PageValidators {
  readonly etag?: string | undefined;
  readonly lastModified?: string | undefined;
}

/** Opens a page of the public internet, and nothing else: no private network, sign-in or cookie. */
export class PublicPage extends Context.Service<
  PublicPage,
  {
    readonly open: (address: URL) => Effect.Effect<FetchedPage, PublicPageError>;
    /**
     * Undefined when the website says that the page is still the one with these validators. A page
     * behind a redirect is always read: the redirect can lead to another page by now.
     */
    readonly openIfChanged: (
      address: URL,
      known: PageValidators,
    ) => Effect.Effect<FetchedPage | undefined, PublicPageError>;
    /** The same rules for a page that another program opened. Gives where it ended. */
    readonly accept: (page: {
      readonly url: string;
      readonly status: number;
    }) => Effect.Effect<URL, PublicPageError>;
  }
>()("heurel/net/PublicPage") {}

const fail = (reason: PublicPageError["reason"]) => Effect.fail(new PublicPageError({ reason }));

/** The error an error came from: Node, Effect's client and our own checks wrap one another. */
function rootsOf(error: unknown): ReadonlyArray<object> {
  const roots: object[] = [];
  let current = error;
  while (typeof current === "object" && current !== null && roots.length < 8) {
    roots.push(current);
    current =
      "reason" in current && typeof current.reason === "object" ? current.reason : undefined;
    const last = roots.at(-1)!;
    if (current === undefined && "cause" in last) current = last.cause;
  }
  return roots;
}

const hasNetwork = () =>
  Object.values(NodeOS.networkInterfaces()).some((addresses) =>
    addresses?.some(({ internal }) => !internal),
  );

function connectionProblem(error: unknown): PublicPageError["reason"] {
  const roots = rootsOf(error);
  if (
    roots.some((root) => PublicAddress.isPublicAddressError(root) && root.reason === "not-public")
  )
    return "private-address";
  const codes = roots.flatMap((root) =>
    "code" in root && typeof root.code === "string" ? [root.code] : [],
  );
  if (codes.some((code) => ["ENETUNREACH", "ENETDOWN", "EAI_AGAIN"].includes(code))) {
    return "no-connection";
  }
  if (
    codes.includes("ETIMEDOUT") ||
    roots.some((root) => "_tag" in root && root._tag === "TimeoutError")
  ) {
    return "timeout";
  }
  if (codes.some((code) => ["ENOTFOUND", "ENODATA"].includes(code))) {
    return hasNetwork() ? "no-such-site" : "no-connection";
  }
  return "site-down";
}

function statusProblem(status: number): PublicPageError["reason"] | undefined {
  if (status >= 200 && status < 300) return undefined;
  if (status === 401 || status === 402) return "needs-sign-in";
  if (status === 404 || status === 410) return "page-not-found";
  if (status === 408) return "timeout";
  return status >= 400 && status < 500 ? "site-refused" : "site-down";
}

/** The body up to `limit` bytes, and whether there was more. */
const readBody = (response: HttpClientResponse.HttpClientResponse, limit: number) =>
  Effect.suspend(() => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    return response.stream.pipe(
      Stream.takeWhile((chunk) => {
        size += chunk.byteLength;
        if (size <= limit) chunks.push(chunk);
        return size <= limit;
      }),
      Stream.runDrain,
      Effect.map(() => ({ bytes: Buffer.concat(chunks), isWhole: size <= limit })),
    );
  });

const gunzip = NodeUtil.promisify(NodeZlib.gunzip);
const inflate = NodeUtil.promisify(NodeZlib.inflate);
const brotli = NodeUtil.promisify(NodeZlib.brotliDecompress);

const unpack = (bytes: Buffer, encoding: string) => {
  const options = { maxOutputLength: MAX_BYTES };
  const run =
    encoding === "" || encoding === "identity"
      ? undefined
      : encoding === "gzip" || encoding === "x-gzip"
        ? () => gunzip(bytes, options)
        : encoding === "deflate"
          ? () => inflate(bytes, options)
          : encoding === "br"
            ? () => brotli(bytes, options)
            : null;
  if (run === undefined) return Effect.succeed(bytes);
  if (run === null) return fail("unsupported");
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new PublicPageError({
        reason:
          cause instanceof RangeError ||
          (cause instanceof Error && "code" in cause && cause.code === "ERR_BUFFER_TOO_LARGE")
            ? "too-large"
            : "site-down",
      }),
  });
};

/** Header values are sent back as they came, so one that is not plain text is left alone. */
const VALIDATOR = /^[\x20-\x7e]{1,500}$/;
const conditionsFor = ({ etag, lastModified }: PageValidators): Record<string, string> => {
  // A website that has an ETag must not look at the date as well.
  if (etag !== undefined && VALIDATOR.test(etag)) return { "if-none-match": etag };
  return lastModified !== undefined && VALIDATOR.test(lastModified)
    ? { "if-modified-since": lastModified }
    : {};
};

const parseContentType = (header: string | undefined) => {
  const [type = "", ...parameters] = (header ?? "").split(";");
  const charset = parameters
    .map((parameter) => /^\s*charset\s*=\s*"?([\w.:-]{1,40})"?\s*$/i.exec(parameter)?.[1])
    .find((value) => value !== undefined);
  return { contentType: type.trim().toLowerCase(), charset };
};

const make = Effect.fnUntraced(function* (network: {
  readonly guard: ReturnType<typeof PublicAddress.make>;
  readonly ports: ReadonlySet<string>;
}) {
  // A connection closes with its request's scope, however much of the answer was read.
  const http = HttpClient.withScope(yield* HttpClient.HttpClient);

  /** For the learner's own address and for every one a website sends us on to. */
  const checkAddress = Effect.fnUntraced(function* (url: URL) {
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return yield* fail("private-address");
    if (url.username !== "" || url.password !== "") return yield* fail("bad-address");
    if (!network.ports.has(url.port)) return yield* fail("private-address");
    yield* network.guard
      .check(url)
      .pipe(Effect.mapError((error) => new PublicPageError({ reason: connectionProblem(error) })));
  });

  const request = (url: URL, conditions: Record<string, string>) =>
    http
      .execute(
        HttpClientRequest.get(url, {
          headers: {
            "user-agent": `Heurel/${packageJson.version}`,
            accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8",
            "accept-encoding": "gzip, deflate, br",
            ...conditions,
          },
        }),
      )
      .pipe(
        // Nor does a trace get the address.
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      );

  /** Asks one address. Answers with the page, or with the address that it sends us on to. */
  const visit = Effect.fnUntraced(function* (url: URL, conditions: Record<string, string>) {
    yield* checkAddress(url);
    const response = yield* request(url, conditions);
    const { headers, status } = response;
    if (status === 304 && Object.keys(conditions).length > 0) return undefined;
    if (status >= 300 && status < 400 && headers.location !== undefined) {
      if (!URL.canParse(headers.location, url.href)) return yield* fail("site-down");
      const next = new URL(headers.location, url);
      if (next.hash === "") next.hash = url.hash;
      return next;
    }
    const problem = statusProblem(status);
    const encoding = (headers["content-encoding"] ?? "").trim().toLowerCase();
    if (problem === "site-refused" && status !== 403) return yield* fail(problem);
    if (problem !== undefined) {
      const start = yield* readBody(response, HUMAN_CHECK_SCAN_CHARS).pipe(
        Effect.flatMap(({ bytes }) => unpack(bytes, encoding)),
        Effect.map((bytes) => bytes.toString("latin1")),
        Effect.timeout("3 seconds"),
        Effect.orElseSucceed(() => ""),
      );
      if (isHumanCheck(start)) return yield* fail("site-refused");
      return yield* new PublicPageError({
        reason: problem,
        // Some websites refuse every program that is not a browser.
        ...(status === 403 ? { mayOpenInBrowser: true } : {}),
      });
    }
    if (Number(headers["content-length"] ?? 0) > MAX_BYTES) return yield* fail("too-large");
    const body = yield* readBody(response, MAX_BYTES);
    if (!body.isWhole) return yield* fail("too-large");
    const bytes = yield* unpack(body.bytes, encoding);
    if (bytes.byteLength === 0) return yield* fail("no-text");
    return {
      url,
      bytes,
      ...parseContentType(headers["content-type"]),
      validators: { etag: headers.etag, lastModified: headers["last-modified"] },
    };
  }, Effect.scoped);

  const follow = Effect.fnUntraced(function* (address: URL, conditions: Record<string, string>) {
    return yield* Effect.gen(function* () {
      let url = address;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const answer = yield* visit(url, hop === 0 ? conditions : {});
        if (answer === undefined) return undefined;
        if (!(answer instanceof URL)) return hop === 0 ? answer : { ...answer, validators: {} };
        url = answer;
      }
      // Mostly a website that waits for a cookie to come back.
      return yield* new PublicPageError({ reason: "needs-browser", mayOpenInBrowser: true });
    }).pipe(
      Effect.catchTags({
        HttpClientError: (error) => fail(connectionProblem(error)),
      }),
      Effect.timeoutOrElse({ duration: TIMEOUT, orElse: () => fail("timeout") }),
    );
  });

  const open = Effect.fn("PublicPage.open")(function* (address: URL) {
    // Without conditions there is always a page.
    return (yield* follow(address, {})) ?? (yield* fail("site-down"));
  });

  const openIfChanged = Effect.fn("PublicPage.openIfChanged")(function* (
    address: URL,
    known: PageValidators,
  ) {
    return yield* follow(address, conditionsFor(known));
  });

  const accept = Effect.fn("PublicPage.accept")(function* (page: {
    readonly url: string;
    readonly status: number;
  }) {
    if (!URL.canParse(page.url)) return yield* fail("site-down");
    const url = new URL(page.url);
    yield* checkAddress(url);
    const problem = statusProblem(page.status);
    return problem === undefined ? url : yield* fail(problem);
  });

  return PublicPage.of({ open, openIfChanged, accept });
});

const layerWith = (
  guard: ReturnType<typeof PublicAddress.make>,
  ports: ReadonlySet<string>,
  agent: NodeHttpClient.HttpAgentOptions = {},
) =>
  Layer.effect(PublicPage, make({ guard, ports })).pipe(
    // Node's client follows no redirect and takes no proxy from the system.
    Layer.provide(NodeHttpClient.layerNodeHttpOptions({ ...agent, lookup: guard.lookup })),
  );

/** Port 80 or 443: `URL` leaves out the one that belongs to the protocol. */
const WEB_PORTS = new Set(["", "80", "443"]);

export const layer = layerWith(PublicAddress.make({}), WEB_PORTS);

/**
 * For tests: every rule holds, and only what is behind the rules is replaced. `resolve` answers
 * names, and a connection to `address`, a public one, ends at a local `port`.
 */
export const layerTest = (options: {
  readonly resolve: (host: string) => string | undefined;
  readonly address: string;
  readonly port: number;
}) => {
  const guard = PublicAddress.make({
    resolve: (host, _options, callback) => {
      const address = options.resolve(host);
      if (address === undefined) {
        return callback(Object.assign(new Error(`ENOTFOUND ${host}`), { code: "ENOTFOUND" }), []);
      }
      callback(null, [{ address, family: address.includes(":") ? 6 : 4 }]);
    },
  });
  const lookup: typeof guard.lookup = (host, lookupOptions, callback) =>
    guard.lookup(host, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error !== null || !Array.isArray(addresses)) return callback(error, "");
      const local = addresses.map((entry) =>
        entry.address === options.address ? { address: "127.0.0.1", family: 4 } : entry,
      );
      if (lookupOptions.all === true) return callback(null, local);
      return callback(null, local[0]!.address, local[0]!.family);
    });
  // An agent's port wins over the one in the address.
  return layerWith({ ...guard, lookup }, WEB_PORTS, { port: options.port });
};
