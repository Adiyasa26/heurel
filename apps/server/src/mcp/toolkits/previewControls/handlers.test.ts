import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as PublicAddress from "@heurel/shared/publicAddress";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as Preview from "../../../preview/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import * as PreviewControlsHandlers from "./handlers.ts";
import { PreviewControlsToolkit } from "./tools.ts";

it.effect("list and close require the preview capability before closing a tab", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("preview-controls-thread");
    const makeScope = (
      capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
    ): McpInvocationContext.McpInvocationScope => ({
      environmentId: EnvironmentId.make("preview-controls-environment"),
      requestNamespace: "preview-controls-provider-session",
      thread: {
        threadId,
        providerSessionId: "preview-controls-provider-session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(capabilities),
      issuedAt: 0,
    });
    const manager = yield* Preview.make.pipe(
      Effect.provide(
        Layer.merge(
          ServerConfig.layerTest(process.cwd(), { prefix: "heurel-preview-controls-" }).pipe(
            Layer.provide(NodeServices.layer),
          ),
          NodeCrypto.layer,
        ),
      ),
    );
    const tab = yield* manager.open({ threadId, url: "http://localhost:3000" });
    const layerBase = Layer.mergeAll(
      PreviewAutomationBroker.layer.pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
      Layer.succeed(Preview.PreviewManager, manager),
      McpToolAccessTestkit.liveThreadsLayer,
    );
    const toolkit = yield* PreviewControlsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewControlsHandlers.layer).pipe(
          Layer.provide(layerBase),
        ),
      ),
    );
    const call = <Name extends keyof typeof PreviewControlsToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
      capabilities: ReadonlyArray<McpInvocationContext.McpCapability>,
    ) =>
      toolkit.handle(name, params).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provideService(McpInvocationContext.McpInvocationContext, makeScope(capabilities)),
        Effect.provide(layerBase),
      );

    for (const result of [
      yield* call("heurel_preview_list", {}, []),
      yield* call("heurel_preview_close", { tabId: tab.tabId }, []),
    ]) {
      expect(result).toMatchObject({
        _tag: "PreviewAutomationUnavailableError",
        capability: "preview",
        threadId,
      });
    }
    expect((yield* manager.list({ threadId })).sessions).toEqual([tab]);

    expect(yield* call("heurel_preview_list", {}, ["preview"])).toMatchObject({
      sessions: [tab],
      nextCursor: null,
    });
    expect(yield* call("heurel_preview_close", { tabId: tab.tabId }, ["preview"])).toEqual({});
    expect((yield* manager.list({ threadId })).sessions).toEqual([]);
  }),
);

it.effect("hides learnerOnly practice tabs from list and refuses to close them", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("preview-controls-learner-thread");
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId: EnvironmentId.make("preview-controls-environment"),
      requestNamespace: "preview-controls-provider-session",
      thread: {
        threadId,
        providerSessionId: "preview-controls-provider-session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["preview"]),
      issuedAt: 0,
    };
    const manager = yield* Preview.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(
            Preview.PreviewManagerPublicAddressGuard,
            PublicAddress.make({
              resolve: (_host, _options, callback) =>
                callback(null, [{ address: "93.184.216.34", family: 4 }]),
            }),
          ),
          ServerConfig.layerTest(process.cwd(), {
            prefix: "heurel-preview-controls-learner-",
          }).pipe(Layer.provide(NodeServices.layer)),
          NodeCrypto.layer,
        ),
      ),
    );
    const desktopPractice = yield* manager.open({
      threadId,
      url: "https://practice.example.com/",
      runtime: "desktop",
      learnerOnly: true,
    });
    const serverPractice = yield* manager.open({
      threadId,
      url: "https://practice.example.com/2",
      runtime: "server",
      learnerOnly: true,
    });
    const normalTab = yield* manager.open({ threadId, url: "http://localhost:3000" });

    const layerBase = Layer.mergeAll(
      PreviewAutomationBroker.layer.pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
      Layer.succeed(Preview.PreviewManager, manager),
      McpToolAccessTestkit.liveThreadsLayer,
    );
    const toolkit = yield* PreviewControlsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(PreviewControlsHandlers.layer).pipe(
          Layer.provide(layerBase),
        ),
      ),
    );
    const call = <Name extends keyof typeof PreviewControlsToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
    ) =>
      toolkit.handle(name, params).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        Effect.provide(layerBase),
      );

    expect(yield* call("heurel_preview_list", {})).toMatchObject({
      sessions: [normalTab],
      nextCursor: null,
    });
    for (const practiceTab of [desktopPractice, serverPractice]) {
      expect(yield* call("heurel_preview_close", { tabId: practiceTab.tabId })).toMatchObject({
        _tag: "OrchestratorMcpFailure",
      });
    }
    expect((yield* manager.list({ threadId })).sessions.map((s) => s.tabId)).toEqual([
      desktopPractice.tabId,
      serverPractice.tabId,
      normalTab.tabId,
    ]);
  }),
);
