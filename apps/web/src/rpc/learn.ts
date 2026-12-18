import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type LearnAppendJournalInput,
  type LearnPreflightInput,
  type LearnCompileCourseInput,
  type LearnRecordWagerInput,
  type LearnDisputeEvidenceInput,
  type LearnPreflightResult,
  type LearnCourseCompileReport,
  type LearnGetTreeInput,
  type LearnInitStarterCourseInput,
  type LearnMarkReadInput,
  type LearnNodeDocument,
  type LearnObservationRequestEvent,
  type LearnObservationResponseInput,
  type LearnPatchRecord,
  type LearnProposePatchInput,
  type LearnReadNodeInput,
  type LearnRecordLessonCheckInput,
  type LearnRecordMistakeInput,
  type LearnRecordReviewInput,
  type LearnRedoClusterInput,
  type LearnRemoveJournalEntryInput,
  type LearnRequestHintInput,
  type LearnResolveMistakeInput,
  type LearnResolvePatchInput,
  type LearnRunCheckInput,
  type LearnSetDepthInput,
  type LearnStartTwinRepInput,
  type LearnTestOutClusterInput,
  type LearnTestOutClusterResult,
  type LearnTreeSnapshot,
  type LearnUpdateRoutesInput,
  type LearnVerifyObservationInput,
  type LearnVerifyObservationResult,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AsyncResult } from "effect/reactivity";
import { LearnRpcError } from "@t3tools/contracts/learn";

import { connectionAtomRuntime } from "../connection/runtime";
import type { MessageResolver } from "../i18n/messages";
import { useAtomCommand } from "../state/use-atom-command";
import { appAtomRegistry } from "./atomRegistry";
import { msg, useMessages } from "gt-react";

const learnEnvironment = {
  preflight: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:preflight",
    tag: WS_METHODS.learnPreflight,
  }),
  compileCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:compileCourse",
    tag: WS_METHODS.learnCompileCourse,
  }),
  recordWager: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:recordWager",
    tag: WS_METHODS.learnRecordWager,
  }),
  disputeEvidence: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:disputeEvidence",
    tag: WS_METHODS.learnDisputeEvidence,
  }),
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
  startTwinRep: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:startTwinRep",
    tag: WS_METHODS.learnStartTwinRep,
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
  updateRoutes: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateRoutes",
    tag: WS_METHODS.learnUpdateRoutes,
  }),
  markRead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:markRead",
    tag: WS_METHODS.learnMarkRead,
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
  verifyObservation: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:verifyObservation",
    tag: WS_METHODS.learnVerifyObservation,
  }),
  appendJournal: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:appendJournal",
    tag: WS_METHODS.learnAppendJournal,
  }),
  removeJournalEntry: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:removeJournalEntry",
    tag: WS_METHODS.learnRemoveJournalEntry,
  }),
  testOutCluster: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:testOutCluster",
    tag: WS_METHODS.learnTestOutCluster,
  }),
  redoCluster: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:redoCluster",
    tag: WS_METHODS.learnRedoCluster,
  }),
  observationRequests: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:observationRequests",
    tag: WS_METHODS.learnSubscribeObservationRequests,
    // Dispose immediately when Hands-On ends or switches threads so zero streams stay open at rest.
    idleTtlMs: 0,
    // Stream atoms publish only the last value per chunk; every observation request must arrive.
    transform: (stream) => stream.pipe(Stream.rechunk(1)),
  }),
  respondObservationRequest: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:respondObservationRequest",
    tag: WS_METHODS.learnRespondObservationRequest,
  }),
};

/**
 * Subscribes the desktop Hands-On host to server observation requests for one tutor thread.
 * Disposes immediately on cleanup (`idleTtlMs: 0`) so nothing stays open at rest.
 */
export function subscribeLearnObservationRequests(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onRequest: (event: LearnObservationRequestEvent) => void;
}): () => void {
  const atom = learnEnvironment.observationRequests({
    environmentId: input.environmentId,
    input: { threadId: input.threadId },
  });
  const seenRequestIds = new Set<string>();
  return appAtomRegistry.subscribe(
    atom,
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const event = result.value;
      if (seenRequestIds.has(event.requestId)) return;
      seenRequestIds.add(event.requestId);
      input.onRequest(event);
    },
    { immediate: true },
  );
}

/**
 * Whether this client may attach a desktop Hands-On observation host for an environment.
 * Subscribing and responding share the operate scope, so one permission gates both.
 */
export function useCanHostLearnObservation(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(learnEnvironment.respondObservationRequest.permissionAtom(environmentId));
}

/** Sends a desktop Hands-On observation response back to the server broker. */
export async function respondLearnObservationRequest(input: {
  readonly environmentId: EnvironmentId;
  readonly response: LearnObservationResponseInput;
}): Promise<void> {
  await runAtomCommand(
    appAtomRegistry,
    learnEnvironment.respondObservationRequest,
    {
      environmentId: input.environmentId,
      input: input.response,
    },
    { reportFailure: false },
  );
}

export interface LearnPermissions {
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly canRequestHint: boolean;
  readonly canStartTwinRep: boolean;
  readonly canRunCheck: boolean;
  readonly canVerifyObservation: boolean;
  readonly canInitStarterCourse: boolean;
}

/** The pane's permissions plus the progress writes the workspace and hands-on overlay make. */
export interface LearnStudioPermissions extends LearnPermissions {
  readonly canPreflight: boolean;
  readonly canCompileCourse: boolean;
  readonly canRecordWager: boolean;
  readonly canDisputeEvidence: boolean;
  readonly canSetDepth: boolean;
  readonly canMarkRead: boolean;
  readonly canUpdateRoutes: boolean;
  readonly canRecordReview: boolean;
  readonly canRecordMistake: boolean;
  readonly canResolveMistake: boolean;
  readonly canRecordExternalCheck: boolean;
  readonly canAppendJournal: boolean;
  readonly canRemoveJournalEntry: boolean;
  readonly canTestOutCluster: boolean;
  readonly canRedoCluster: boolean;
}

export function useLearnPermissions(environmentId: EnvironmentId | null): LearnStudioPermissions {
  const canProposePatch = useAtomValue(learnEnvironment.proposePatch.permissionAtom(environmentId));
  const canResolvePatch = useAtomValue(learnEnvironment.resolvePatch.permissionAtom(environmentId));
  const canRequestHint = useAtomValue(learnEnvironment.requestHint.permissionAtom(environmentId));
  const canStartTwinRep = useAtomValue(learnEnvironment.startTwinRep.permissionAtom(environmentId));
  const canRunCheck = useAtomValue(learnEnvironment.runCheck.permissionAtom(environmentId));
  const canVerifyObservation = useAtomValue(
    learnEnvironment.verifyObservation.permissionAtom(environmentId),
  );
  const canInitStarterCourse = useAtomValue(
    learnEnvironment.initStarterCourse.permissionAtom(environmentId),
  );
  const canPreflight = useAtomValue(learnEnvironment.preflight.permissionAtom(environmentId));
  const canCompileCourse = useAtomValue(
    learnEnvironment.compileCourse.permissionAtom(environmentId),
  );
  const canRecordWager = useAtomValue(learnEnvironment.recordWager.permissionAtom(environmentId));
  const canDisputeEvidence = useAtomValue(
    learnEnvironment.disputeEvidence.permissionAtom(environmentId),
  );
  const canSetDepth = useAtomValue(learnEnvironment.setDepth.permissionAtom(environmentId));
  const canMarkRead = useAtomValue(learnEnvironment.markRead.permissionAtom(environmentId));
  const canUpdateRoutes = useAtomValue(learnEnvironment.updateRoutes.permissionAtom(environmentId));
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
  const canAppendJournal = useAtomValue(
    learnEnvironment.appendJournal.permissionAtom(environmentId),
  );
  const canRemoveJournalEntry = useAtomValue(
    learnEnvironment.removeJournalEntry.permissionAtom(environmentId),
  );
  const canTestOutCluster = useAtomValue(
    learnEnvironment.testOutCluster.permissionAtom(environmentId),
  );
  const canRedoCluster = useAtomValue(learnEnvironment.redoCluster.permissionAtom(environmentId));
  return {
    canProposePatch,
    canResolvePatch,
    canRequestHint,
    canStartTwinRep,
    canRunCheck,
    canVerifyObservation,
    canInitStarterCourse,
    canPreflight,
    canCompileCourse,
    canRecordWager,
    canDisputeEvidence,
    canSetDepth,
    canMarkRead,
    canUpdateRoutes,
    canRecordReview,
    canRecordMistake,
    canResolveMistake,
    canRecordExternalCheck,
    canAppendJournal,
    canRemoveJournalEntry,
    canTestOutCluster,
    canRedoCluster,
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
  m: MessageResolver,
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
  readonly startTwinRep: (
    input: LearnStartTwinRepInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly runCheck: (input: LearnRunCheckInput) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly verifyObservation: (
    input: LearnVerifyObservationInput,
  ) => Promise<LearnCallResult<LearnVerifyObservationResult>>;
  readonly initStarterCourse: (
    input: LearnInitStarterCourseInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
}

export interface LearnStudioRpcClient extends LearnRpcClient {
  readonly preflight: (
    input: LearnPreflightInput,
  ) => Promise<LearnCallResult<LearnPreflightResult>>;
  readonly compileCourse: (
    input: LearnCompileCourseInput,
  ) => Promise<LearnCallResult<LearnCourseCompileReport>>;
  readonly recordWager: (
    input: LearnRecordWagerInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly disputeEvidence: (
    input: LearnDisputeEvidenceInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly setDepth: (input: LearnSetDepthInput) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly markRead: (input: LearnMarkReadInput) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly updateRoutes: (
    input: LearnUpdateRoutesInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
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
    input: LearnRecordLessonCheckInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly appendJournal: (
    input: LearnAppendJournalInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly removeJournalEntry: (
    input: LearnRemoveJournalEntryInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly testOutCluster: (
    input: LearnTestOutClusterInput,
  ) => Promise<LearnCallResult<LearnTestOutClusterResult>>;
  readonly redoCluster: (
    input: LearnRedoClusterInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
}

type LearnCourseProbeResult =
  | { readonly status: "present" }
  | { readonly status: "empty" }
  | { readonly status: "interrupted" }
  | { readonly status: "error"; readonly message: string };

/** Probes whether a folder on an environment holds a course; only explicit `not_found` is empty. */
export function useLearnCourseProbe() {
  const m = useMessages();
  const runGetTree = useAtomCommand(learnEnvironment.getTree, { reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    workspaceRoot: string,
  ): Promise<LearnCourseProbeResult> => {
    const result = await runGetTree({ environmentId, input: { workspaceRoot } });
    if (result._tag === "Success") return { status: "present" };
    if (isAtomCommandInterrupted(result)) return { status: "interrupted" };
    const call = toLearnCallResult(m, result, m(msg("Failed to load course tree.")));
    if (call.ok) return { status: "present" };
    if (call.code === "not_found") return { status: "empty" };
    return { status: "error", message: call.message };
  };
}

export function useLearnRpcClient(environmentId: EnvironmentId | null): LearnStudioRpcClient {
  const m = useMessages();
  const runGetTree = useAtomCommand(learnEnvironment.getTree, { reportFailure: false });
  const runReadNode = useAtomCommand(learnEnvironment.readNode, { reportFailure: false });
  const runProposePatch = useAtomCommand(learnEnvironment.proposePatch, { reportFailure: false });
  const runResolvePatch = useAtomCommand(learnEnvironment.resolvePatch, { reportFailure: false });
  const runRequestHint = useAtomCommand(learnEnvironment.requestHint, { reportFailure: false });
  const runStartTwinRep = useAtomCommand(learnEnvironment.startTwinRep, { reportFailure: false });
  const runCheckCommand = useAtomCommand(learnEnvironment.runCheck, { reportFailure: false });
  const runVerifyObservation = useAtomCommand(learnEnvironment.verifyObservation, {
    reportFailure: false,
  });
  const runInitStarterCourse = useAtomCommand(learnEnvironment.initStarterCourse, {
    reportFailure: false,
  });
  const runPreflight = useAtomCommand(learnEnvironment.preflight, { reportFailure: false });
  const runCompileCourse = useAtomCommand(learnEnvironment.compileCourse, { reportFailure: false });
  const runRecordWager = useAtomCommand(learnEnvironment.recordWager, { reportFailure: false });
  const runDisputeEvidence = useAtomCommand(learnEnvironment.disputeEvidence, {
    reportFailure: false,
  });
  const runSetDepth = useAtomCommand(learnEnvironment.setDepth, { reportFailure: false });
  const runMarkRead = useAtomCommand(learnEnvironment.markRead, { reportFailure: false });
  const runUpdateRoutes = useAtomCommand(learnEnvironment.updateRoutes, { reportFailure: false });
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
  const runAppendJournal = useAtomCommand(learnEnvironment.appendJournal, {
    reportFailure: false,
  });
  const runRemoveJournalEntry = useAtomCommand(learnEnvironment.removeJournalEntry, {
    reportFailure: false,
  });
  const runTestOutCluster = useAtomCommand(learnEnvironment.testOutCluster, {
    reportFailure: false,
  });
  const runRedoCluster = useAtomCommand(learnEnvironment.redoCluster, {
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
        m,
        await runGetTree({ environmentId, input }),
        m(msg("Failed to load course tree.")),
      );
    },
    readNode: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runReadNode({ environmentId, input }),
        m(msg("Failed to read course node.")),
      );
    },
    proposePatch: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runProposePatch({ environmentId, input }),
        m(msg("Failed to propose patch.")),
      );
    },
    resolvePatch: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runResolvePatch({ environmentId, input }),
        m(msg("Failed to resolve patch.")),
      );
    },
    requestHint: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRequestHint({ environmentId, input }),
        m(msg("Failed to reveal hint.")),
      );
    },
    startTwinRep: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runStartTwinRep({ environmentId, input }),
        m(msg("Failed to start the Twin Rep.")),
      );
    },
    runCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCheckCommand({ environmentId, input }),
        m(msg("Failed to run verification check.")),
      );
    },
    verifyObservation: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runVerifyObservation({ environmentId, input }),
        m(msg("Failed to run verification check.")),
      );
    },
    initStarterCourse: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runInitStarterCourse({ environmentId, input }),
        m(msg("Failed to initialize starter course.")),
      );
    },
    preflight: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runPreflight({ environmentId, input }),
        m(msg("Learn request failed.")),
      );
    },
    compileCourse: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCompileCourse({ environmentId, input }),
        m(msg("Learn request failed.")),
      );
    },
    recordWager: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRecordWager({ environmentId, input }),
        m(msg("Learn request failed.")),
      );
    },
    disputeEvidence: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDisputeEvidence({ environmentId, input }),
        m(msg("Learn request failed.")),
      );
    },
    setDepth: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSetDepth({ environmentId, input }),
        m(msg("Failed to change course depth.")),
      );
    },
    markRead: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runMarkRead({ environmentId, input }),
        m(msg("Failed to save reading progress.")),
      );
    },
    updateRoutes: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runUpdateRoutes({ environmentId, input }),
        m(msg("Failed to save your route.")),
      );
    },
    recordReview: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRecordReview({ environmentId, input }),
        m(msg("Failed to record review.")),
      );
    },
    recordMistake: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRecordMistake({ environmentId, input }),
        m(msg("Failed to log mistake.")),
      );
    },
    resolveMistake: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runResolveMistake({ environmentId, input }),
        m(msg("Failed to update mistake.")),
      );
    },
    recordExternalCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRecordExternalCheck({ environmentId, input }),
        m(msg("Failed to record check result.")),
      );
    },
    appendJournal: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runAppendJournal({ environmentId, input }),
        m(msg("Failed to save journal entry.")),
      );
    },
    removeJournalEntry: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRemoveJournalEntry({ environmentId, input }),
        m(msg("Failed to update journal.")),
      );
    },
    testOutCluster: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runTestOutCluster({ environmentId, input }),
        m(msg("Failed to run cluster test-out.")),
      );
    },
    redoCluster: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runRedoCluster({ environmentId, input }),
        m(msg("Failed to reset cluster progress.")),
      );
    },
  };
}
