import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type LearnGetTreeInput,
  type LearnInitStarterCourseInput,
  type LearnNodeDocument,
  type LearnPatchRecord,
  type LearnProposePatchInput,
  type LearnReadNodeInput,
  type LearnRequestHintInput,
  type LearnResolvePatchInput,
  type LearnRunCheckInput,
  type LearnTreeSnapshot,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import * as Schema from "effect/Schema";
import { LearnRpcError } from "@t3tools/contracts/learn";

import { connectionAtomRuntime } from "../connection/runtime";
import { m } from "../i18n/messages";
import { useAtomCommand } from "../state/use-atom-command";
import { msg } from "gt-react";

const learnEnvironment = {
  getTreeQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:getTree",
    tag: WS_METHODS.learnGetTree,
    staleTimeMs: 10_000,
  }),
  readNodeQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:readNode",
    tag: WS_METHODS.learnReadNode,
    staleTimeMs: 10_000,
  }),
  getTree: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getTree",
    tag: WS_METHODS.learnGetTree,
  }),
  readNode: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:readNode",
    tag: WS_METHODS.learnReadNode,
  }),
  proposePatch: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:proposePatch",
    tag: WS_METHODS.learnProposePatch,
  }),
  resolvePatch: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:resolvePatch",
    tag: WS_METHODS.learnResolvePatch,
  }),
  requestHint: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:requestHint",
    tag: WS_METHODS.learnRequestHint,
  }),
  runCheck: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:runCheck",
    tag: WS_METHODS.learnRunCheck,
  }),
  initStarterCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:initStarterCourse",
    tag: WS_METHODS.learnInitStarterCourse,
  }),
};

export interface LearnPermissions {
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly canRequestHint: boolean;
  readonly canRunCheck: boolean;
  readonly canInitStarterCourse: boolean;
}

export function useLearnPermissions(environmentId: EnvironmentId | null): LearnPermissions {
  const canProposePatch = useAtomValue(learnEnvironment.proposePatch.permissionAtom(environmentId));
  const canResolvePatch = useAtomValue(learnEnvironment.resolvePatch.permissionAtom(environmentId));
  const canRequestHint = useAtomValue(learnEnvironment.requestHint.permissionAtom(environmentId));
  const canRunCheck = useAtomValue(learnEnvironment.runCheck.permissionAtom(environmentId));
  const canInitStarterCourse = useAtomValue(
    learnEnvironment.initStarterCourse.permissionAtom(environmentId),
  );
  return {
    canProposePatch,
    canResolvePatch,
    canRequestHint,
    canRunCheck,
    canInitStarterCourse,
  };
}

export type LearnCallResult<A> =
  | { readonly ok: true; readonly data: A }
  | {
      readonly ok: false;
      readonly code: LearnRpcError["code"] | "unknown";
      readonly message: string;
    };

const isLearnRpcError = Schema.is(LearnRpcError);

function toLearnCallResult<A>(
  result: AtomCommandResult<A, unknown>,
  fallbackMessage: string,
): LearnCallResult<A> {
  if (result._tag === "Success") {
    return { ok: true, data: result.value };
  }
  const failure = squashAtomCommandFailure(result);
  if (isLearnRpcError(failure)) {
    return { ok: false, code: failure.code, message: failure.message };
  }
  return {
    ok: false,
    code: "unknown",
    message: thrownErrorMessage(failure, m) ?? fallbackMessage,
  };
}

export interface LearnRpcClient {
  readonly getTree: (input: LearnGetTreeInput) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly readNode: (input: LearnReadNodeInput) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly proposePatch: (
    input: LearnProposePatchInput,
  ) => Promise<LearnCallResult<LearnPatchRecord>>;
  readonly resolvePatch: (
    input: LearnResolvePatchInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly requestHint: (
    input: LearnRequestHintInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly runCheck: (input: LearnRunCheckInput) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly initStarterCourse: (
    input: LearnInitStarterCourseInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
}

export function useLearnRpcClient(environmentId: EnvironmentId | null): LearnRpcClient {
  const runGetTree = useAtomCommand(learnEnvironment.getTree, { reportFailure: false });
  const runReadNode = useAtomCommand(learnEnvironment.readNode, { reportFailure: false });
  const runProposePatch = useAtomCommand(learnEnvironment.proposePatch, { reportFailure: false });
  const runResolvePatch = useAtomCommand(learnEnvironment.resolvePatch, { reportFailure: false });
  const runRequestHint = useAtomCommand(learnEnvironment.requestHint, { reportFailure: false });
  const runCheckCommand = useAtomCommand(learnEnvironment.runCheck, { reportFailure: false });
  const runInitStarterCourse = useAtomCommand(learnEnvironment.initStarterCourse, {
    reportFailure: false,
  });

  const requireEnvironment = <A>(): LearnCallResult<A> => ({
    ok: false,
    code: "unavailable",
    message: m(msg("No connected environment is available.")),
  });

  return {
    getTree: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runGetTree({ environmentId, input }),
        m(msg("Failed to load course tree.")),
      );
    },
    readNode: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runReadNode({ environmentId, input }),
        m(msg("Failed to read course node.")),
      );
    },
    proposePatch: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runProposePatch({ environmentId, input }),
        m(msg("Failed to propose patch.")),
      );
    },
    resolvePatch: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runResolvePatch({ environmentId, input }),
        m(msg("Failed to resolve patch.")),
      );
    },
    requestHint: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runRequestHint({ environmentId, input }),
        m(msg("Failed to reveal hint.")),
      );
    },
    runCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runCheckCommand({ environmentId, input }),
        m(msg("Failed to run verification check.")),
      );
    },
    initStarterCourse: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runInitStarterCourse({ environmentId, input }),
        m(msg("Failed to initialize starter course.")),
      );
    },
  };
}
