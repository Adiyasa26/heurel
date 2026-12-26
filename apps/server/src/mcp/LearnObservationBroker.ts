import type { ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnObservationRequestEvent,
  LearnObservationResponseInput,
} from "@heurel/contracts/learnObservation";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

const DEFAULT_SNAPSHOT_TIMEOUT_MS = 65_000;

const NO_HOST_ERROR =
  "No active desktop Hands-On session is attached to this thread. Ask the learner to Snap their window.";
const DISCONNECTED_ERROR = "Desktop observation host disconnected.";
const EXPIRED_ERROR = "Observation snapshot request timed out waiting for the learner.";

/** Input for requesting one live desktop snapshot from a thread's attached Hands-On host. */
export interface LearnObservationRequestSnapshotInput {
  readonly threadId: ThreadId;
  readonly reason?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Identifies the socket that attached a desktop host, so only it can settle that host's requests. */
export interface LearnObservationHostOwner {
  readonly connectionId: string;
}

/** Coordinates live desktop Hands-On observation streams and MCP snapshot requests per thread. */
export class LearnObservationBroker extends Context.Service<
  LearnObservationBroker,
  {
    readonly connect: (
      input: { readonly threadId: ThreadId } & LearnObservationHostOwner,
    ) => Effect.Effect<Stream.Stream<LearnObservationRequestEvent>>;
    /** Settles a pending request; ignored unless `owner` is the host connection it was sent to. */
    readonly respond: (
      input: LearnObservationResponseInput,
      owner: LearnObservationHostOwner,
    ) => Effect.Effect<void>;
    readonly requestSnapshot: (
      input: LearnObservationRequestSnapshotInput,
    ) => Effect.Effect<LearnObservationResponseInput>;
  }
>()("heurel/mcp/LearnObservationBroker") {}

interface HostConnection {
  readonly threadId: ThreadId;
  readonly connectionId: string;
  readonly queue: Queue.Queue<LearnObservationRequestEvent, Cause.Done>;
}

interface PendingRequest {
  readonly requestId: string;
  readonly threadId: ThreadId;
  readonly connectionId: string;
  readonly queue: HostConnection["queue"];
  readonly deferred: Deferred.Deferred<LearnObservationResponseInput>;
}

interface BrokerState {
  readonly hosts: ReadonlyMap<ThreadId, HostConnection>;
  readonly pending: ReadonlyMap<string, PendingRequest>;
}

const removeHostFromState = (
  current: BrokerState,
  threadId: ThreadId,
  queue: HostConnection["queue"],
): {
  readonly state: BrokerState;
  readonly disconnected: ReadonlyArray<PendingRequest>;
} => {
  const hosts = new Map(current.hosts);
  const pending = new Map(current.pending);
  const disconnected: PendingRequest[] = [];
  if (hosts.get(threadId)?.queue === queue) hosts.delete(threadId);
  for (const [requestId, entry] of pending) {
    if (entry.queue !== queue) continue;
    pending.delete(requestId);
    disconnected.push(entry);
  }
  return {
    state: { ...current, hosts, pending },
    disconnected,
  };
};

const make = Effect.gen(function* LearnObservationBrokerMake() {
  const state = yield* SynchronizedRef.make<BrokerState>({
    hosts: new Map(),
    pending: new Map(),
  });

  const closeConnection = Effect.fnUntraced(function* (
    queue: HostConnection["queue"],
    disconnected: ReadonlyArray<PendingRequest>,
  ) {
    yield* Queue.shutdown(queue);
    yield* Effect.forEach(
      disconnected,
      ({ requestId, deferred }) =>
        Deferred.succeed(deferred, {
          requestId,
          status: "unavailable",
          error: DISCONNECTED_ERROR,
        }),
      { discard: true },
    );
  });

  const disconnect = Effect.fn("LearnObservationBroker.disconnect")(function* (
    threadId: ThreadId,
    queue: HostConnection["queue"],
  ) {
    yield* SynchronizedRef.modifyEffect(state, (current) => {
      if (current.hosts.get(threadId)?.queue !== queue) {
        return Effect.succeed([undefined, current] as const);
      }
      const removed = removeHostFromState(current, threadId, queue);
      return closeConnection(queue, removed.disconnected).pipe(
        Effect.as([undefined, removed.state] as const),
      );
    });
  });

  const acquireConnection = Effect.fn("LearnObservationBroker.acquireConnection")(function* (
    threadId: ThreadId,
    connectionId: string,
  ) {
    const queue = yield* Queue.unbounded<LearnObservationRequestEvent, Cause.Done>();
    const connection: HostConnection = { threadId, connectionId, queue };
    const registration = yield* SynchronizedRef.modify(state, (current) => {
      const previous = current.hosts.get(threadId);
      const removed = previous
        ? removeHostFromState(current, threadId, previous.queue)
        : { state: current, disconnected: [] };
      const hosts = new Map(removed.state.hosts);
      hosts.set(threadId, connection);
      return [
        { previous, disconnected: removed.disconnected },
        { ...removed.state, hosts },
      ] as const;
    });
    if (registration.previous !== undefined) {
      yield* closeConnection(registration.previous.queue, registration.disconnected);
    }
    return connection;
  });

  const connect: LearnObservationBroker["Service"]["connect"] = Effect.fn(
    "LearnObservationBroker.connect",
  )(({ threadId, connectionId }) =>
    Effect.succeed(
      Stream.unwrap(
        Effect.acquireRelease(acquireConnection(threadId, connectionId), (connection) =>
          disconnect(connection.threadId, connection.queue),
        ).pipe(Effect.map((connection) => Stream.fromQueue(connection.queue))),
      ),
    ),
  );

  const respond: LearnObservationBroker["Service"]["respond"] = Effect.fn(
    "LearnObservationBroker.respond",
  )(function* (input, owner) {
    const entry = yield* SynchronizedRef.modify(state, (current) => {
      const found = current.pending.get(input.requestId);
      if (found === undefined || found.connectionId !== owner.connectionId) {
        return [undefined, current] as const;
      }
      const host = current.hosts.get(found.threadId);
      if (host?.queue !== found.queue) return [undefined, current] as const;
      const pending = new Map(current.pending);
      pending.delete(input.requestId);
      return [found, { ...current, pending }] as const;
    });
    if (entry === undefined) return;
    yield* Deferred.succeed(entry.deferred, input);
  });

  const requestSnapshot: LearnObservationBroker["Service"]["requestSnapshot"] = Effect.fn(
    "LearnObservationBroker.requestSnapshot",
  )(function* (input) {
    const deferred = yield* Deferred.make<LearnObservationResponseInput>();
    const route = yield* SynchronizedRef.modify(state, (current) => {
      const host = current.hosts.get(input.threadId);
      if (host === undefined) return [undefined, current] as const;
      // Unguessable, so a socket that never received the request cannot settle it.
      const requestId = `learn-obs-${SecureRandom.uuidV4Unsafe()}`;
      const pending = new Map(current.pending);
      pending.set(requestId, {
        requestId,
        threadId: input.threadId,
        connectionId: host.connectionId,
        queue: host.queue,
        deferred,
      });
      return [
        { host, requestId },
        { ...current, pending },
      ] as const;
    });

    if (route === undefined) {
      return {
        requestId: "learn-obs-unsupported",
        status: "unsupported",
        error: NO_HOST_ERROR,
      };
    }

    const { host, requestId } = route;
    const removePending = SynchronizedRef.update(state, (current) => {
      if (!current.pending.has(requestId)) return current;
      const pending = new Map(current.pending);
      pending.delete(requestId);
      return { ...current, pending };
    });

    return yield* Effect.gen(function* () {
      const offered = yield* SynchronizedRef.modifyEffect(state, (current) => {
        if (
          current.hosts.get(input.threadId)?.queue !== host.queue ||
          !current.pending.has(requestId)
        ) {
          return Effect.succeed([false, current] as const);
        }
        return Queue.offer(host.queue, {
          requestId,
          threadId: input.threadId,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        }).pipe(Effect.map((ok) => [ok, current] as const));
      });

      if (!offered) {
        const alreadySettled = yield* Deferred.poll(deferred);
        if (Option.isSome(alreadySettled)) {
          return yield* alreadySettled.value;
        }
        return {
          requestId,
          status: "unavailable" as const,
          error: DISCONNECTED_ERROR,
        };
      }

      const timeoutMs = input.timeoutMs ?? DEFAULT_SNAPSHOT_TIMEOUT_MS;
      const settled = yield* Deferred.await(deferred).pipe(Effect.timeoutOption(timeoutMs));
      if (Option.isNone(settled)) {
        return {
          requestId,
          status: "expired" as const,
          error: EXPIRED_ERROR,
        };
      }
      return settled.value;
    }).pipe(Effect.ensuring(removePending));
  });

  return LearnObservationBroker.of({ connect, respond, requestSnapshot });
}).pipe(Effect.withSpan("LearnObservationBroker.make"));

export const layer = Layer.effect(LearnObservationBroker, make);
