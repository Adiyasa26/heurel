import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@heurel/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as LearnObservationBroker from "./LearnObservationBroker.ts";

const threadA = ThreadId.make("thread-learn-obs-a");
const threadB = ThreadId.make("thread-learn-obs-b");
const ownerA = { connectionId: "socket-a" };
const ownerB = { connectionId: "socket-b" };

describe("LearnObservationBroker", () => {
  it.effect("returns unsupported when no desktop host is connected for the thread", () =>
    Effect.gen(function* () {
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const result = yield* broker.requestSnapshot({ threadId: threadA, reason: "Check formula" });
      expect(result.status).toBe("unsupported");
      expect(result.error).toContain("Snap");
    }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );

  it.effect("delivers requests to the connected host and settles with its response", () =>
    Effect.gen(function* () {
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const received = yield* Queue.unbounded<unknown>();
      const stream = yield* broker.connect({ threadId: threadA, ...ownerA });
      const consumer = yield* Stream.runForEach(stream, (event) =>
        Effect.gen(function* () {
          yield* Queue.offer(received, event);
          yield* broker.respond(
            {
              requestId: event.requestId,
              status: "captured",
              appName: "Excel",
              windowTitle: "Practice.xlsx - Excel",
              accessibleText: "C2: =XLOOKUP(A2,Prices!A:A,Prices!B:B)",
              screenshot: {
                mimeType: "image/jpeg",
                dataBase64: Buffer.from("fake-jpeg").toString("base64"),
                width: 800,
                height: 600,
              },
            },
            ownerA,
          );
        }),
      ).pipe(Effect.forkChild);

      yield* Effect.yieldNow;
      const response = yield* broker.requestSnapshot({
        threadId: threadA,
        reason: "Inspect cell C2",
      });
      expect(response.status).toBe("captured");
      expect(response.appName).toBe("Excel");
      expect(response.screenshot?.mimeType).toBe("image/jpeg");

      // Different thread has no host.
      const other = yield* broker.requestSnapshot({ threadId: threadB });
      expect(other.status).toBe("unsupported");

      yield* Fiber.interrupt(consumer);
    }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );

  it.effect(
    "fails in-flight requests as unavailable when the host stream closes or is replaced",
    () =>
      Effect.gen(function* () {
        const broker = yield* LearnObservationBroker.LearnObservationBroker;
        const stream1 = yield* broker.connect({ threadId: threadA, ...ownerA });
        const firstReceived = yield* Queue.unbounded<string>();
        const consumer1 = yield* Stream.runForEach(stream1, (event) =>
          Queue.offer(firstReceived, event.requestId),
        ).pipe(Effect.forkChild);

        yield* Effect.yieldNow;
        const pending1 = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
        yield* Queue.take(firstReceived);

        // Interrupting the host stream cleanly settles the in-flight request as unavailable.
        yield* Fiber.interrupt(consumer1);
        const res1 = yield* Fiber.join(pending1);
        expect(res1.status).toBe("unavailable");

        // A newer host for the same thread replaces the older one and settles its pending request.
        const stream2 = yield* broker.connect({ threadId: threadA, ...ownerA });
        const secondReceived = yield* Queue.unbounded<string>();
        const consumer2 = yield* Stream.runForEach(stream2, (event) =>
          Queue.offer(secondReceived, event.requestId),
        ).pipe(Effect.forkChild);
        yield* Effect.yieldNow;

        const pending2 = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
        yield* Queue.take(secondReceived);

        const stream3 = yield* broker.connect({ threadId: threadA, ...ownerA });
        const consumer3 = yield* Stream.runForEach(stream3, (event) =>
          broker.respond(
            { requestId: event.requestId, status: "denied", askReason: "no-grant" },
            ownerA,
          ),
        ).pipe(Effect.forkChild);
        yield* Effect.yieldNow;

        const res2 = yield* Fiber.join(pending2);
        expect(res2.status).toBe("unavailable");

        const res3 = yield* broker.requestSnapshot({ threadId: threadA });
        expect(res3.status).toBe("denied");
        expect(res3.askReason).toBe("no-grant");

        yield* Fiber.interrupt(consumer2);
        yield* Fiber.interrupt(consumer3);
      }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );

  it.effect("expires a request cleanly after the bounded timeout", () =>
    Effect.gen(function* () {
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const stream = yield* broker.connect({ threadId: threadA, ...ownerA });
      const consumer = yield* Stream.runDrain(stream).pipe(Effect.forkChild);
      yield* Effect.yieldNow;

      const pending = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("65 seconds");

      const result = yield* Fiber.join(pending);
      expect(result.status).toBe("expired");

      // Late responses after expiry are ignored idempotently.
      yield* broker.respond({ requestId: result.requestId, status: "denied" }, ownerA);

      yield* Fiber.interrupt(consumer);
    }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );

  it.effect("uses unguessable request ids and only lets the owning connection settle them", () =>
    Effect.gen(function* () {
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const stream = yield* broker.connect({ threadId: threadA, ...ownerA });
      const received = yield* Queue.unbounded<string>();
      const consumer = yield* Stream.runForEach(stream, (event) =>
        Queue.offer(received, event.requestId),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;

      const pending = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
      const requestId = yield* Queue.take(received);
      expect(requestId).toMatch(
        /^learn-obs-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );

      // Another socket that learns or guesses the id cannot settle it.
      yield* broker.respond({ requestId, status: "captured", appName: "Forged" }, ownerB);
      yield* Effect.yieldNow;
      expect(pending.pollUnsafe()).toBeUndefined();

      yield* broker.respond({ requestId, status: "denied", askReason: "no-grant" }, ownerA);
      const result = yield* Fiber.join(pending);
      expect(result.status).toBe("denied");

      yield* Fiber.interrupt(consumer);
    }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );

  it.effect("ignores a late response from a host that a newer connection replaced", () =>
    Effect.gen(function* () {
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const first = yield* broker.connect({ threadId: threadA, ...ownerA });
      const firstReceived = yield* Queue.unbounded<string>();
      const consumer1 = yield* Stream.runForEach(first, (event) =>
        Queue.offer(firstReceived, event.requestId),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const pending1 = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
      const staleId = yield* Queue.take(firstReceived);

      const second = yield* broker.connect({ threadId: threadA, ...ownerB });
      const secondReceived = yield* Queue.unbounded<string>();
      const consumer2 = yield* Stream.runForEach(second, (event) =>
        Queue.offer(secondReceived, event.requestId),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const replaced = yield* Fiber.join(pending1);
      expect(replaced.status).toBe("unavailable");

      const pending2 = yield* Effect.forkChild(broker.requestSnapshot({ threadId: threadA }));
      const liveId = yield* Queue.take(secondReceived);
      // The replaced socket cannot settle the new host's request, nor its own stale one.
      yield* broker.respond({ requestId: staleId, status: "captured" }, ownerA);
      yield* broker.respond({ requestId: liveId, status: "captured" }, ownerA);
      yield* Effect.yieldNow;
      expect(pending2.pollUnsafe()).toBeUndefined();
      yield* broker.respond({ requestId: liveId, status: "no-target" }, ownerB);
      const settled = yield* Fiber.join(pending2);
      expect(settled.status).toBe("no-target");

      yield* Fiber.interrupt(consumer1);
      yield* Fiber.interrupt(consumer2);
    }).pipe(Effect.provide(LearnObservationBroker.layer)),
  );
});
