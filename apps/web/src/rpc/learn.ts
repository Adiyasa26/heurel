import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type LearnGetTreeInput,
  type LearnInitStarterCourseInput,
  type LearnNodeDocument,
  type LearnPatchRecord,
  type LearnProposePatchInput,
  type LearnReadNodeInput,
  type LearnRecordExternalCheckInput,
  type LearnRecordMistakeInput,
  type LearnRecordReviewInput,
  type LearnRequestHintInput,
  type LearnResolveMistakeInput,
  type LearnResolvePatchInput,
  type LearnRunCheckInput,
  type LearnSetDepthInput,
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
  setDepth: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:setDepth",
    tag: WS_METHODS.learnSetDepth,
  }),
  recordReview: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:recordReview",
    tag: WS_METHODS.learnRecordReview,
  }),
  recordMistake: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:recordMistake",
    tag: WS_METHODS.learnRecordMistake,
  }),
  resolveMistake: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:resolveMistake",
    tag: WS_METHODS.learnResolveMistake,
  }),
  recordExternalCheck: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:recordExternalCheck",
    tag: WS_METHODS.learnRecordExternalCheck,
  }),
};

export interface LearnPermissions {
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly canRequestHint: boolean;
  readonly canRunCheck: boolean;
  readonly canInitStarterCourse: boolean;
}

/** The pane's permissions plus the progress writes the workspace and hands-on overlay make. */
export interface LearnStudioPermissions extends LearnPermissions {
  readonly canSetDepth: boolean;
  readonly canRecordReview: boolean;
  readonly canRecordMistake: boolean;
  readonly canResolveMistake: boolean;
  readonly canRecordExternalCheck: boolean;
}

export function useLearnPermissions(environmentId: EnvironmentId | null): LearnStudioPermissions {
  const canProposePatch = useAtomValue(learnEnvironment.proposePatch.permissionAtom(environmentId));
  const canResolvePatch = useAtomValue(learnEnvironment.resolvePatch.permissionAtom(environmentId));
  const canRequestHint = useAtomValue(learnEnvironment.requestHint.permissionAtom(environmentId));
  const canRunCheck = useAtomValue(learnEnvironment.runCheck.permissionAtom(environmentId));
  const canInitStarterCourse = useAtomValue(
    learnEnvironment.initStarterCourse.permissionAtom(environmentId),
  );
  const canSetDepth = useAtomValue(learnEnvironment.setDepth.permissionAtom(environmentId));
  const canRecordReview = useAtomValue(learnEnvironment.recordReview.permissionAtom(environmentId));
  const canRecordMistake = useAtomValue(
    learnEnvironment.recordMistake.permissionAtom(environmentId),
  );
  const canResolveMistake = useAtomValue(
    learnEnvironment.resolveMistake.permissionAtom(environmentId),
  );
  const canRecordExternalCheck = useAtomValue(
    learnEnvironment.recordExternalCheck.permissionAtom(environmentId),
  );
  return {
    canProposePatch,
    canResolvePatch,
    canRequestHint,
    canRunCheck,
    canInitStarterCourse,
    canSetDepth,
    canRecordReview,
    canRecordMistake,
    canResolveMistake,
    canRecordExternalCheck,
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

export interface LearnStudioRpcClient extends LearnRpcClient {
  readonly setDepth: (input: LearnSetDepthInput) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly recordReview: (
    input: LearnRecordReviewInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly recordMistake: (
    input: LearnRecordMistakeInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly resolveMistake: (
    input: LearnResolveMistakeInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly recordExternalCheck: (
    input: LearnRecordExternalCheckInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
}

export function useLearnRpcClient(environmentId: EnvironmentId | null): LearnStudioRpcClient {
  const runGetTree = useAtomCommand(learnEnvironment.getTree, { reportFailure: false });
  const runReadNode = useAtomCommand(learnEnvironment.readNode, { reportFailure: false });
  const runProposePatch = useAtomCommand(learnEnvironment.proposePatch, { reportFailure: false });
  const runResolvePatch = useAtomCommand(learnEnvironment.resolvePatch, { reportFailure: false });
  const runRequestHint = useAtomCommand(learnEnvironment.requestHint, { reportFailure: false });
  const runCheckCommand = useAtomCommand(learnEnvironment.runCheck, { reportFailure: false });
  const runInitStarterCourse = useAtomCommand(learnEnvironment.initStarterCourse, {
    reportFailure: false,
  });
  const runSetDepth = useAtomCommand(learnEnvironment.setDepth, { reportFailure: false });
  const runRecordReview = useAtomCommand(learnEnvironment.recordReview, { reportFailure: false });
  const runRecordMistake = useAtomCommand(learnEnvironment.recordMistake, {
    reportFailure: false,
  });
  const runResolveMistake = useAtomCommand(learnEnvironment.resolveMistake, {
    reportFailure: false,
  });
  const runRecordExternalCheck = useAtomCommand(learnEnvironment.recordExternalCheck, {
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
    setDepth: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runSetDepth({ environmentId, input }),
        m(msg("Failed to change course depth.")),
      );
    },
    recordReview: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runRecordReview({ environmentId, input }),
        m(msg("Failed to record review.")),
      );
    },
    recordMistake: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runRecordMistake({ environmentId, input }),
        m(msg("Failed to log mistake.")),
      );
    },
    resolveMistake: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runResolveMistake({ environmentId, input }),
        m(msg("Failed to update mistake.")),
      );
    },
    recordExternalCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        await runRecordExternalCheck({ environmentId, input }),
        m(msg("Failed to record check result.")),
      );
    },
  };
}
