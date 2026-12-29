import * as NodeDns from "node:dns";
import * as NodeNet from "node:net";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** `cause` is what the resolver said, so `unresolved` can tell an unknown name from no network. */
export class PublicAddressError extends Schema.TaggedError<PublicAddressError>()(
  "PublicAddressError",
  {
    reason: Schema.Literals(["unresolved", "not-public"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "unresolved"
      ? "The host could not be resolved."
      : "The host is not a public address.";
  }
}

export const isPublicAddressError = Schema.is(PublicAddressError);

// The IANA special-purpose ranges that are not globally reachable. An IPv6 address must also be
// in global unicast (2000::/3), which leaves out every form that embeds an IPv4 address. Two
// lists, because a list checks an IPv4 address against its IPv4-mapped IPv6 rules too.
const notGlobalV4 = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  notGlobalV4.addSubnet(network, prefix, "ipv4");
}
const globalUnicastV6 = new NodeNet.BlockList();
globalUnicastV6.addSubnet("2000::", 3, "ipv6");
const notGlobalV6 = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  notGlobalV6.addSubnet(network, prefix, "ipv6");
}

export const isGloballyRoutable = (address: string): boolean => {
  const family = NodeNet.isIP(address);
  if (family === 4) return !notGlobalV4.check(address, "ipv4");
  return (
    family === 6 && globalUnicastV6.check(address, "ipv6") && !notGlobalV6.check(address, "ipv6")
  );
};

const arePublic = (addresses: ReadonlyArray<NodeDns.LookupAddress>) =>
  addresses.length > 0 && addresses.every(({ address }) => isGloballyRoutable(address));

/** A URL's host as the resolver takes it: an IPv6 address without its brackets. */
export const hostOf = (url: URL) => url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();

export type PublicAddressResolve = (
  host: string,
  options: NodeDns.LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: NodeDns.LookupAddress[]) => void,
) => void;

/**
 * Two checks, and a client needs both. `check` runs before connecting: Node resolves nothing for a
 * host that is already an address, so `lookup` alone would let `127.0.0.1` through. `lookup` runs
 * as the client connects, to the address it checks, so a name that changes its answer in between
 * (DNS rebinding) cannot reach a private address.
 */
export const make = (options: {
  readonly allows?: (host: string) => boolean;
  /** Tests answer names themselves. */
  readonly resolve?: PublicAddressResolve;
}) => {
  const allows = options.allows ?? (() => false);
  const resolve = options.resolve ?? NodeDns.lookup;

  const check = Effect.fn("PublicAddress.check")(function* (url: URL) {
    const host = hostOf(url);
    if (allows(host)) return;
    const family = NodeNet.isIP(host);
    const addresses =
      family !== 0
        ? [{ address: host, family }]
        : yield* Effect.callback<ReadonlyArray<NodeDns.LookupAddress>, Error>((resume) => {
            resolve(host, { all: true }, (error, resolved) =>
              resume(error === null ? Effect.succeed(resolved) : Effect.fail(error)),
            );
          }).pipe(
            Effect.timeout("5 seconds"),
            Effect.mapError((cause) => new PublicAddressError({ reason: "unresolved", cause })),
          );
    if (!arePublic(addresses)) return yield* new PublicAddressError({ reason: "not-public" });
  });

  const lookup: NodeNet.LookupFunction = (hostname, lookupOptions, callback) => {
    resolve(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error !== null) return callback(error, "");
      if (!allows(hostname.toLowerCase()) && !arePublic(addresses)) {
        return callback(new PublicAddressError({ reason: "not-public" }), "");
      }
      if (lookupOptions.all === true) return callback(null, addresses);
      const [first] = addresses;
      if (first === undefined)
        return callback(new PublicAddressError({ reason: "unresolved" }), "");
      return callback(null, first.address, first.family);
    });
  };

  return { check, lookup };
};
