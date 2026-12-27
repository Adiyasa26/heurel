import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@heurel/client-runtime/state/runtime";
import { WS_METHODS } from "@heurel/contracts/rpc";

import { connectionAtomRuntime } from "../connection/runtime";

/** Firecrawl Local on one computer. Its switch is the `webPageReader` setting of that computer. */
export const webPageReaderEnvironment = {
  /** The state now, and after every change that any window makes. */
  status: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:web-page-reader:status",
    tag: WS_METHODS.webPageReaderStatus,
  }),
  install: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:web-page-reader:install",
    tag: WS_METHODS.webPageReaderInstall,
  }),
  cancel: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:web-page-reader:cancel",
    tag: WS_METHODS.webPageReaderCancel,
  }),
  remove: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:web-page-reader:remove",
    tag: WS_METHODS.webPageReaderRemove,
  }),
};
