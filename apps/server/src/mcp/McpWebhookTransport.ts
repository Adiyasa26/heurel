import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as PublicAddress from "@heurel/shared/publicAddress";

/**
 * Hosts that may receive webhooks although they are private or plain `http:`, for testing
 * against a local receiver. Comma-separated host names or addresses; unset denies them all.
 */
export const ALLOWED_HOSTS_ENV = "HEUREL_MCP_WEBHOOK_ALLOWED_HOSTS";

export const allowedHosts = Config.String(ALLOWED_HOSTS_ENV).pipe(
  Config.withDefault(""),
  Config.map((value) => value.split(",").filter((host) => host.trim() !== "")),
);

export class WebhookAddressRejected extends Schema.TaggedError<WebhookAddressRejected>()(
  "WebhookAddressRejected",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * The webhook address check and the client deliveries go through. TLS still sees the host name.
 * Node's client never follows redirects.
 */
export const make = (hosts: ReadonlyArray<string>) => {
  const allowed = new Set(hosts.map((host) => host.trim().toLowerCase()));
  const guard = PublicAddress.make({ allows: (host) => allowed.has(host) });
  return {
    check: Effect.fn("McpWebhookTransport.check")(function* (url: URL) {
      const host = PublicAddress.hostOf(url);
      yield* guard.check(url).pipe(
        Effect.mapError(
          ({ cause, reason }) =>
            new WebhookAddressRejected({
              message:
                reason === "unresolved"
                  ? `${host} could not be resolved`
                  : `${host} is not a public address`,
              cause,
            }),
        ),
      );
    }),
    allowsPlaintext: (url: URL) => allowed.has(PublicAddress.hostOf(url)),
    // The Undici client statically imports undici, which a single-executable cannot load.
    layerClient: NodeHttpClient.layerNodeHttpOptions({ lookup: guard.lookup }),
  };
};
