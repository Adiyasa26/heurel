import { useAtomValue } from "@effect/atom-react";
import { AuthFilesystemReadScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnAddMaterialInput,
  LearnAllowMaterialInput,
  LearnAppendJournalInput,
  LearnAskMarginQuestionInput,
  LearnChapterProblem,
  LearnChooseResultsInput,
  LearnCompileCourseInput,
  LearnConnectedCourses,
  LearnConnectedCoursesInput,
  LearnCourseCompileReport,
  LearnCreateNoteInput,
  LearnDeleteCourseInput,
  LearnDeleteDraftInput,
  LearnCreateDraftFromNotesInput,
  LearnDeleteNoteInput,
  LearnDismissPretestInput,
  LearnDisputeEvidenceInput,
  LearnDraft,
  LearnDraftProblem,
  LearnDraftWriteResult,
  LearnEnsureDraftInput,
  LearnCancelCapstoneChallengeInput,
  LearnDismissEscalationInput,
  LearnStartCapstoneChallengeInput,
  LearnGenerateDraftInput,
  LearnGetDraftInput,
  LearnGetPretestInput,
  LearnGetPretestResult,
  LearnGetTreeInput,
  LearnGetKnownIdeasInput,
  LearnGetKnownIdeasResult,
  LearnSubmitKnownIdeasInput,
  LearnSubmitKnownIdeasResult,
  LearnGetUnlockCheckInput,
  LearnGetUnlockCheckResult,
  LearnLearnerProfile,
  LearnLibraryCourse,
  LearnLibrarySnapshot,
  LearnListMaterialsInput,
  LearnGetNotebookInput,
  LearnLessonNote,
  LearnListNotesInput,
  LearnNotebook,
  LearnListResultsInput,
  LearnManualNote,
  LearnMarginQaNote,
  LearnMarkReadInput,
  LearnMaterial,
  LearnMaterialList,
  LearnMaterialProblem,
  LearnNodeDocument,
  LearnNoteRecord,
  LearnPatchRecord,
  LearnPlanDraftWizardInput,
  LearnPreflightInput,
  LearnPreflightResult,
  LearnProfileProblem,
  LearnProposePatchInput,
  LearnReadNodeInput,
  LearnReanchorNoteInput,
  LearnRecordCourseOpenedInput,
  LearnRecordLessonCheckInput,
  LearnRecordMistakeInput,
  LearnRecordReviewInput,
  LearnRecordWagerInput,
  LearnRedoClusterInput,
  LearnRefreshMaterialInput,
  LearnRefreshMaterialResult,
  LearnRegenerateTitleInput,
  LearnRegenerateTitleResult,
  LearnRemoveJournalEntryInput,
  LearnRemoveMaterialInput,
  LearnRenameCourseInput,
  LearnRequestHintInput,
  LearnRequestProblem,
  LearnResolveMistakeInput,
  LearnResolvePatchInput,
  LearnResultsList,
  LearnReviewPracticeSnapshotInput,
  LearnReviewPracticeSnapshotResult,
  LearnRunCheckInput,
  LearnSaveProblem,
  LearnSeparateDuplicateCourseInput,
  LearnSetCourseArchivedInput,
  LearnSetDepthInput,
  LearnSetDraftArchivedInput,
  LearnSetNotePrivacyInput,
  LearnShelf,
  LearnStartTwinRepInput,
  LearnStopChapterInput,
  LearnStopChapterResult,
  LearnStopGenerationInput,
  LearnSubmitPretestInput,
  LearnSubmitPretestResult,
  LearnTestOutClusterInput,
  LearnTestOutClusterResult,
  LearnTreeSnapshot,
  LearnUnlockByCheckInput,
  LearnUpdateConnectedCourseInput,
  LearnUpdateDraftInput,
  LearnUpdateNoteInput,
  LearnSimplification,
  LearnListSimplificationsInput,
  LearnSimplifyPassageInput,
  LearnSetSimplificationActiveInput,
  LearnDeleteSimplificationInput,
  LearnUpdateProfileInput,
  LearnUpdateRoutesInput,
  LearnIdeaChange,
  LearnJoinIdeasInput,
  LearnKeepIdeasApartInput,
  LearnSeparateIdeaInput,
  LearnUpdateShelfInput,
  LearnVerifyObservationInput,
  LearnVerifyObservationResult,
  LearnWriteNextChapterInput,
  LearnWriteNextChapterResult,
  LearnSuggestChangesFromSourceInput,
  LearnSuggestChangesFromSourceResult,
  LearnCompareCourseSourcesInput,
  LearnCompareCourseSourcesResult,
  LearnListSourceConflictsInput,
  LearnListSourceConflictsResult,
  LearnResolveSourceConflictInput,
  LearnSourceConflict,
  LearnCheckFreshnessInput,
  LearnCheckFreshnessResult,
  LearnFreshness,
  LearnFreshnessInput,
} from "@heurel/contracts/learn";
import type {
  LearnObservationRequestEvent,
  LearnObservationResponseInput,
} from "@heurel/contracts/learnObservation";
import { WS_METHODS } from "@heurel/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@heurel/client-runtime/state/runtime";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  applyLearnDraftStreamEvent,
  applyLearnWritingStreamEvent,
  EMPTY_LEARN_DRAFTS,
  EMPTY_LEARN_WRITING,
  type LearnDraftsState,
  type LearnWritingState,
} from "@heurel/client-runtime/state/learn";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LearnRpcError } from "@heurel/contracts/learn";

import { connectionAtomRuntime } from "../connection/runtime";
import type { MessageResolver } from "../i18n/messages";
import { useLearnStudioStore } from "../learnStudioStore";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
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
  getKnownIdeas: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getKnownIdeas",
    tag: WS_METHODS.learnGetKnownIdeas,
  }),
  submitKnownIdeas: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:submitKnownIdeas",
    tag: WS_METHODS.learnSubmitKnownIdeas,
  }),
  getUnlockCheck: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getUnlockCheck",
    tag: WS_METHODS.learnGetUnlockCheck,
  }),
  unlockByCheck: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:unlockByCheck",
    tag: WS_METHODS.learnUnlockByCheck,
  }),
  getPretest: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getPretest",
    tag: WS_METHODS.learnGetPretest,
  }),
  submitPretest: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:submitPretest",
    tag: WS_METHODS.learnSubmitPretest,
  }),
  dismissPretest: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:dismissPretest",
    tag: WS_METHODS.learnDismissPretest,
  }),
  startCapstoneChallenge: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:startCapstoneChallenge",
    tag: WS_METHODS.learnStartCapstoneChallenge,
  }),
  cancelCapstoneChallenge: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:cancelCapstoneChallenge",
    tag: WS_METHODS.learnCancelCapstoneChallenge,
  }),
  dismissEscalation: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:dismissEscalation",
    tag: WS_METHODS.learnDismissEscalation,
  }),
  listResults: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listResults",
    tag: WS_METHODS.learnListResults,
  }),
  chooseResults: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:chooseResults",
    tag: WS_METHODS.learnChooseResults,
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
  planIntake: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:planIntake",
    tag: WS_METHODS.learnPlanIntake,
  }),
  generateWarmup: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:generateWarmup",
    tag: WS_METHODS.learnGenerateWarmup,
  }),
  listLibraryQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:listLibrary",
    tag: WS_METHODS.learnListLibrary,
    staleTimeMs: 10_000,
  }),
  landQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:getLand",
    tag: WS_METHODS.learnGetLand,
    staleTimeMs: 10_000,
  }),
  knowledgeQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:getKnowledge",
    tag: WS_METHODS.learnGetKnowledge,
    staleTimeMs: 10_000,
  }),
  joinIdeas: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:joinIdeas",
    tag: WS_METHODS.learnJoinIdeas,
  }),
  keepApart: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:keepApart",
    tag: WS_METHODS.learnKeepApart,
  }),
  separateIdea: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:separateIdea",
    tag: WS_METHODS.learnSeparateIdea,
  }),
  listLibrary: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listLibrary",
    tag: WS_METHODS.learnListLibrary,
  }),
  getDraft: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getDraft",
    tag: WS_METHODS.learnGetDraft,
  }),
  drafts: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:drafts",
    tag: WS_METHODS.learnSubscribeDrafts,
    idleTtlMs: 0,
    // Folded here, so the shared atom holds every draft and a later subscriber starts complete.
    transform: (stream) =>
      stream.pipe(
        Stream.scan(
          (): LearnDraftsState | null => null,
          (state, event) =>
            state === null && event._tag !== "Snapshot"
              ? null
              : applyLearnDraftStreamEvent(state ?? EMPTY_LEARN_DRAFTS, event),
        ),
        Stream.filter((state): state is LearnDraftsState => state !== null),
      ),
  }),
  ensureDraft: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:ensureDraft",
    tag: WS_METHODS.learnEnsureDraft,
  }),
  updateDraft: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateDraft",
    tag: WS_METHODS.learnUpdateDraft,
  }),
  generateDraft: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:generateDraft",
    tag: WS_METHODS.learnGenerateDraft,
  }),
  planDraftWizard: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:planDraftWizard",
    tag: WS_METHODS.learnPlanDraftWizard,
  }),
  addMaterial: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:addMaterial",
    tag: WS_METHODS.learnAddMaterial,
  }),
  removeMaterial: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:removeMaterial",
    tag: WS_METHODS.learnRemoveMaterial,
  }),
  allowMaterial: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:allowMaterial",
    tag: WS_METHODS.learnAllowMaterial,
  }),
  refreshMaterial: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:refreshMaterial",
    tag: WS_METHODS.learnRefreshMaterial,
  }),
  listMaterials: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listMaterials",
    tag: WS_METHODS.learnListMaterials,
  }),
  connectedCourses: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:connectedCourses",
    tag: WS_METHODS.learnConnectedCourses,
  }),
  updateConnectedCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateConnectedCourse",
    tag: WS_METHODS.learnUpdateConnectedCourse,
  }),
  stopGeneration: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:stopGeneration",
    tag: WS_METHODS.learnStopGeneration,
  }),
  writeNextChapter: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:writeNextChapter",
    tag: WS_METHODS.learnWriteNextChapter,
  }),
  stopChapter: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:stopChapter",
    tag: WS_METHODS.learnStopChapter,
  }),
  writing: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:writing",
    tag: WS_METHODS.learnSubscribeWriting,
    idleTtlMs: 0,
    transform: (stream) =>
      stream.pipe(
        Stream.scan(
          (): LearnWritingState | null => null,
          (state, event) =>
            state === null && event._tag !== "Snapshot"
              ? null
              : applyLearnWritingStreamEvent(state ?? EMPTY_LEARN_WRITING, event),
        ),
        Stream.filter((state): state is LearnWritingState => state !== null),
      ),
  }),
  setDraftArchived: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:setDraftArchived",
    tag: WS_METHODS.learnSetDraftArchived,
  }),
  deleteDraft: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:deleteDraft",
    tag: WS_METHODS.learnDeleteDraft,
  }),
  setCourseArchived: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:setCourseArchived",
    tag: WS_METHODS.learnSetCourseArchived,
  }),
  recordCourseOpened: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:recordCourseOpened",
    tag: WS_METHODS.learnRecordCourseOpened,
  }),
  separateDuplicateCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:separateDuplicateCourse",
    tag: WS_METHODS.learnSeparateDuplicateCourse,
  }),
  updateShelf: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateShelf",
    tag: WS_METHODS.learnUpdateShelf,
  }),
  renameCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:renameCourse",
    tag: WS_METHODS.learnRenameCourse,
  }),
  deleteCourse: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:deleteCourse",
    tag: WS_METHODS.learnDeleteCourse,
  }),
  regenerateTitle: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:regenerateTitle",
    tag: WS_METHODS.learnRegenerateTitle,
  }),
  getProfileQuery: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:learn:getProfile",
    tag: WS_METHODS.learnGetProfile,
    staleTimeMs: 30_000,
  }),
  updateProfile: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateProfile",
    tag: WS_METHODS.learnUpdateProfile,
  }),
  reviewPracticeSnapshot: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:reviewPracticeSnapshot",
    tag: WS_METHODS.learnReviewPracticeSnapshot,
  }),
  listNotes: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listNotes",
    tag: WS_METHODS.learnListNotes,
  }),
  getNotebook: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getNotebook",
    tag: WS_METHODS.learnGetNotebook,
  }),
  askMarginQuestion: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:askMarginQuestion",
    tag: WS_METHODS.learnAskMarginQuestion,
  }),
  createNote: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:createNote",
    tag: WS_METHODS.learnCreateNote,
  }),
  setNotePrivacy: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:setNotePrivacy",
    tag: WS_METHODS.learnSetNotePrivacy,
  }),
  updateNote: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:updateNote",
    tag: WS_METHODS.learnUpdateNote,
  }),
  reanchorNote: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:reanchorNote",
    tag: WS_METHODS.learnReanchorNote,
  }),
  createDraftFromNotes: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:createDraftFromNotes",
    tag: WS_METHODS.learnCreateDraftFromNotes,
  }),
  deleteNote: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:deleteNote",
    tag: WS_METHODS.learnDeleteNote,
  }),
  listSimplifications: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listSimplifications",
    tag: WS_METHODS.learnListSimplifications,
  }),
  simplifyPassage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:simplifyPassage",
    tag: WS_METHODS.learnSimplifyPassage,
  }),
  setSimplificationActive: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:setSimplificationActive",
    tag: WS_METHODS.learnSetSimplificationActive,
  }),
  deleteSimplification: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:deleteSimplification",
    tag: WS_METHODS.learnDeleteSimplification,
  }),
  suggestChangesFromSource: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:suggestChangesFromSource",
    tag: WS_METHODS.learnSuggestChangesFromSource,
  }),
  listSourceConflicts: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:listSourceConflicts",
    tag: WS_METHODS.learnListSourceConflicts,
  }),
  compareCourseSources: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:compareCourseSources",
    tag: WS_METHODS.learnCompareCourseSources,
  }),
  resolveSourceConflict: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:resolveSourceConflict",
    tag: WS_METHODS.learnResolveSourceConflict,
  }),
  getFreshness: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:getFreshness",
    tag: WS_METHODS.learnGetFreshness,
  }),
  checkFreshnessNow: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:checkFreshnessNow",
    tag: WS_METHODS.learnCheckFreshnessNow,
  }),
  dismissFreshness: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:learn:dismissFreshness",
    tag: WS_METHODS.learnDismissFreshness,
  }),
};

/** Library Home's snapshot query atom, keyed `{ environmentId, input: {} }`. */
export const learnLibraryQuery = learnEnvironment.listLibraryQuery;
export const learnLandQuery = learnEnvironment.landQuery;
export const learnKnowledgeQuery = learnEnvironment.knowledgeQuery;
export const learnTreeQuery = learnEnvironment.getTreeQuery;
export const learnProfileQuery = learnEnvironment.getProfileQuery;

/**
 * Follows every draft on an environment's server, calling `onChange` with the whole set after
 * each event. Disposes immediately on cleanup (`idleTtlMs: 0`).
 */
export function subscribeLearnDrafts(input: {
  readonly environmentId: EnvironmentId;
  readonly onChange: (drafts: LearnDraftsState) => void;
}): () => void {
  const atom = learnEnvironment.drafts({ environmentId: input.environmentId, input: {} });
  let state: LearnDraftsState | null = null;
  return appAtomRegistry.subscribe(
    atom,
    (result) => {
      if (!AsyncResult.isSuccess(result) || result.value === state) return;
      state = result.value;
      input.onChange(state);
    },
    { immediate: true },
  );
}

/**
 * Follows every live chapter write on an environment's server, calling `onChange` with the whole
 * map after each event. Disposes immediately on cleanup (`idleTtlMs: 0`).
 */
export function subscribeLearnWriting(input: {
  readonly environmentId: EnvironmentId;
  readonly includeAutoWrite?: boolean | undefined;
  readonly onChange: (writing: LearnWritingState) => void;
}): () => void {
  const atom = learnEnvironment.writing({
    environmentId: input.environmentId,
    input: input.includeAutoWrite ? { includeAutoWrite: true } : {},
  });
  let state: LearnWritingState | null = null;
  return appAtomRegistry.subscribe(
    atom,
    (result) => {
      if (!AsyncResult.isSuccess(result) || result.value === state) return;
      state = result.value;
      input.onChange(state);
    },
    { immediate: true },
  );
}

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

function unwrapLearnCommand<A>(result: AtomCommandResult<A, unknown>, fallbackMessage: string): A {
  if (result._tag === "Success") return result.value;
  const failure = squashAtomCommandFailure(result);
  if (failure instanceof Error) throw failure;
  throw new Error(fallbackMessage);
}

export async function planLearnIntake(
  environmentId: EnvironmentId,
  input: import("@heurel/contracts/learn").LearnPlanIntakeInput,
): Promise<import("@heurel/contracts/learn").LearnPlanIntakeResult> {
  const result = await runAtomCommand(
    appAtomRegistry,
    learnEnvironment.planIntake,
    { environmentId, input },
    { reportFailure: false },
  );
  return unwrapLearnCommand(result, "Failed to plan course intake.");
}

export async function generateLearnWarmup(
  environmentId: EnvironmentId,
  input: import("@heurel/contracts/learn").LearnGenerateWarmupInput,
): Promise<{ readonly html: string }> {
  const result = await runAtomCommand(
    appAtomRegistry,
    learnEnvironment.generateWarmup,
    { environmentId, input },
    { reportFailure: false },
  );
  return unwrapLearnCommand(result, "Failed to build warm-up activity.");
}

export interface LearnPermissions {
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly canRequestHint: boolean;
  readonly canStartTwinRep: boolean;
  readonly canRunCheck: boolean;
  readonly canVerifyObservation: boolean;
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
  readonly canSubmitKnownIdeas: boolean;
  readonly canGetUnlockCheck: boolean;
  readonly canUnlockByCheck: boolean;
  readonly canGetPretest: boolean;
  readonly canSubmitPretest: boolean;
  readonly canDismissPretest: boolean;
  readonly canStartCapstoneChallenge: boolean;
  readonly canCancelCapstoneChallenge: boolean;
  readonly canDismissEscalation: boolean;
  readonly canChooseResults: boolean;
  readonly canReviewPracticeSnapshot: boolean;
  readonly canUseNotes: boolean;
  readonly canReadSimplifications: boolean;
  readonly canSimplify: boolean;
  readonly canSwitchSimplification: boolean;
  readonly canSuggestSourceChanges: boolean;
  readonly canReadSourceConflicts: boolean;
  readonly canCompareSources: boolean;
  readonly canResolveSourceConflict: boolean;
  readonly canReadFreshness: boolean;
  readonly canCheckFreshness: boolean;
  readonly canDismissFreshness: boolean;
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
  const canGetUnlockCheck = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canUnlockByCheck = useAtomValue(
    learnEnvironment.unlockByCheck.permissionAtom(environmentId),
  );
  const canSubmitKnownIdeas = useAtomValue(
    learnEnvironment.submitKnownIdeas.permissionAtom(environmentId),
  );
  const canGetPretest = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canSubmitPretest = useAtomValue(
    learnEnvironment.submitPretest.permissionAtom(environmentId),
  );
  const canDismissPretest = useAtomValue(
    learnEnvironment.dismissPretest.permissionAtom(environmentId),
  );
  const canStartCapstoneChallenge = useAtomValue(
    learnEnvironment.startCapstoneChallenge.permissionAtom(environmentId),
  );
  const canDismissEscalation = useAtomValue(
    learnEnvironment.dismissEscalation.permissionAtom(environmentId),
  );
  const canCancelCapstoneChallenge = useAtomValue(
    learnEnvironment.cancelCapstoneChallenge.permissionAtom(environmentId),
  );
  const canChooseResults = useAtomValue(
    learnEnvironment.chooseResults.permissionAtom(environmentId),
  );
  const canReviewPracticeSnapshot = useAtomValue(
    learnEnvironment.reviewPracticeSnapshot.permissionAtom(environmentId),
  );
  // Every note method needs the same scope.
  const canUseNotes = useAtomValue(learnEnvironment.listNotes.permissionAtom(environmentId));
  const canReadSimplifications = useAtomValue(
    learnEnvironment.listSimplifications.permissionAtom(environmentId),
  );
  const canSimplify = useAtomValue(learnEnvironment.simplifyPassage.permissionAtom(environmentId));
  // To remove one needs the same scope.
  const canSwitchSimplification = useAtomValue(
    learnEnvironment.setSimplificationActive.permissionAtom(environmentId),
  );
  const canSuggestSourceChanges = useAtomValue(
    learnEnvironment.suggestChangesFromSource.permissionAtom(environmentId),
  );
  const canReadSourceConflicts = useAtomValue(
    learnEnvironment.listSourceConflicts.permissionAtom(environmentId),
  );
  const canCompareSources = useAtomValue(
    learnEnvironment.compareCourseSources.permissionAtom(environmentId),
  );
  const canResolveSourceConflict = useAtomValue(
    learnEnvironment.resolveSourceConflict.permissionAtom(environmentId),
  );
  const canReadFreshness = useAtomValue(
    learnEnvironment.getFreshness.permissionAtom(environmentId),
  );
  const canCheckFreshness = useAtomValue(
    learnEnvironment.checkFreshnessNow.permissionAtom(environmentId),
  );
  const canDismissFreshness = useAtomValue(
    learnEnvironment.dismissFreshness.permissionAtom(environmentId),
  );
  return {
    canProposePatch,
    canResolvePatch,
    canRequestHint,
    canStartTwinRep,
    canRunCheck,
    canVerifyObservation,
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
    canSubmitKnownIdeas,
    canGetUnlockCheck,
    canUnlockByCheck,
    canGetPretest,
    canSubmitPretest,
    canDismissPretest,
    canStartCapstoneChallenge,
    canCancelCapstoneChallenge,
    canDismissEscalation,
    canChooseResults,
    canReviewPracticeSnapshot,
    canUseNotes,
    canReadSimplifications,
    canSimplify,
    canSwitchSimplification,
    canSuggestSourceChanges,
    canReadSourceConflicts,
    canCompareSources,
    canResolveSourceConflict,
    canReadFreshness,
    canCheckFreshness,
    canDismissFreshness,
  };
}

export interface LearnLibraryPermissions {
  readonly canEnsureDraft: boolean;
  readonly canUpdateDraft: boolean;
  readonly canGenerateDraft: boolean;
  /** Also false on a server that cannot stop a course yet. */
  readonly canStopGeneration: boolean;
  readonly canPlanDraftWizard: boolean;
  /** Add, remove, or allow a file or course that a draft or course builds on. */
  readonly canChangeMaterial: boolean;
  /** Refresh a connected course's saved picture and tutor text. */
  readonly canUpdateConnectedCourse: boolean;
  readonly canSetDraftArchived: boolean;
  readonly canDeleteDraft: boolean;
  readonly canSetCourseArchived: boolean;
  readonly canRecordCourseOpened: boolean;
  readonly canSeparateDuplicateCourse: boolean;
  readonly canUpdateShelf: boolean;
  readonly canChangeIdeas: boolean;
  readonly canRenameCourse: boolean;
  readonly canDeleteCourse: boolean;
  readonly canRegenerateTitle: boolean;
  readonly canChooseResults: boolean;
}

export function useLearnLibraryPermissions(
  environmentId: EnvironmentId | null,
): LearnLibraryPermissions {
  const canEnsureDraft = useAtomValue(learnEnvironment.ensureDraft.permissionAtom(environmentId));
  const canUpdateDraft = useAtomValue(learnEnvironment.updateDraft.permissionAtom(environmentId));
  const canGenerateDraft = useAtomValue(
    learnEnvironment.generateDraft.permissionAtom(environmentId),
  );
  const mayStopGeneration = useAtomValue(
    learnEnvironment.stopGeneration.permissionAtom(environmentId),
  );
  const configs = useServerConfigs();
  const canStopGeneration =
    mayStopGeneration &&
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnStopGeneration === true;
  const canPlanDraftWizard = useAtomValue(
    learnEnvironment.planDraftWizard.permissionAtom(environmentId),
  );
  const canChangeMaterial = useAtomValue(
    learnEnvironment.addMaterial.permissionAtom(environmentId),
  );
  const canUpdateConnectedCourse = useAtomValue(
    learnEnvironment.updateConnectedCourse.permissionAtom(environmentId),
  );
  const canSetDraftArchived = useAtomValue(
    learnEnvironment.setDraftArchived.permissionAtom(environmentId),
  );
  const canDeleteDraft = useAtomValue(learnEnvironment.deleteDraft.permissionAtom(environmentId));
  const canSetCourseArchived = useAtomValue(
    learnEnvironment.setCourseArchived.permissionAtom(environmentId),
  );
  const canRecordCourseOpened = useAtomValue(
    learnEnvironment.recordCourseOpened.permissionAtom(environmentId),
  );
  const canSeparateDuplicateCourse = useAtomValue(
    learnEnvironment.separateDuplicateCourse.permissionAtom(environmentId),
  );
  const canUpdateShelf = useAtomValue(learnEnvironment.updateShelf.permissionAtom(environmentId));
  const canChangeIdeas = useAtomValue(learnEnvironment.joinIdeas.permissionAtom(environmentId));
  const canRenameCourse = useAtomValue(learnEnvironment.renameCourse.permissionAtom(environmentId));
  const canDeleteCourse = useAtomValue(learnEnvironment.deleteCourse.permissionAtom(environmentId));
  const canRegenerateTitle = useAtomValue(
    learnEnvironment.regenerateTitle.permissionAtom(environmentId),
  );
  const canChooseResults = useAtomValue(
    learnEnvironment.chooseResults.permissionAtom(environmentId),
  );
  return {
    canEnsureDraft,
    canUpdateDraft,
    canGenerateDraft,
    canStopGeneration,
    canPlanDraftWizard,
    canChangeMaterial,
    canUpdateConnectedCourse,
    canSetDraftArchived,
    canDeleteDraft,
    canSetCourseArchived,
    canRecordCourseOpened,
    canSeparateDuplicateCourse,
    canUpdateShelf,
    canChangeIdeas,
    canRenameCourse,
    canDeleteCourse,
    canRegenerateTitle,
    canChooseResults,
  };
}

export type LearnCallResult<A> =
  | { readonly ok: true; readonly data: A }
  | {
      readonly ok: false;
      readonly code: LearnRpcError["code"] | "unknown";
      readonly message: string;
      /** Why the learner's answer was not saved. Keep it on the screen and offer to try again. */
      readonly saveProblem?: LearnSaveProblem | undefined;
      /** Why a file or course could not be used. */
      readonly materialProblem?: LearnMaterialProblem | undefined;
      /** Why a course could not be started, stopped or deleted. */
      readonly draftProblem?: LearnDraftProblem | undefined;
      /** Why a chapter write could not be started. */
      readonly chapterProblem?: LearnChapterProblem | undefined;
      /** Why the learner profile could not be saved. */
      readonly profileProblem?: LearnProfileProblem | undefined;
      /** Why a note, a question beside the text, or a use of the course's material was refused. */
      readonly requestProblem?: LearnRequestProblem | undefined;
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
    // Chosen in another window or app, so the course on the screen has other results.
    if (failure.saveProblem === "results-changed") useLearnStudioStore.getState().reloadResults();
    return {
      ok: false,
      code: failure.code,
      message: failure.message,
      ...(failure.saveProblem === undefined ? {} : { saveProblem: failure.saveProblem }),
      ...(failure.materialProblem === undefined
        ? {}
        : { materialProblem: failure.materialProblem }),
      ...(failure.draftProblem === undefined ? {} : { draftProblem: failure.draftProblem }),
      ...(failure.chapterProblem === undefined ? {} : { chapterProblem: failure.chapterProblem }),
      ...(failure.profileProblem === undefined ? {} : { profileProblem: failure.profileProblem }),
      ...(failure.requestProblem === undefined ? {} : { requestProblem: failure.requestProblem }),
    };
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
  readonly getKnownIdeas: (
    input: LearnGetKnownIdeasInput,
  ) => Promise<LearnCallResult<LearnGetKnownIdeasResult>>;
  readonly submitKnownIdeas: (
    input: LearnSubmitKnownIdeasInput,
  ) => Promise<LearnCallResult<LearnSubmitKnownIdeasResult>>;
  readonly getUnlockCheck: (
    input: LearnGetUnlockCheckInput,
  ) => Promise<LearnCallResult<LearnGetUnlockCheckResult>>;
  readonly unlockByCheck: (
    input: LearnUnlockByCheckInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly getPretest: (
    input: LearnGetPretestInput,
  ) => Promise<LearnCallResult<LearnGetPretestResult>>;
  readonly submitPretest: (
    input: LearnSubmitPretestInput,
  ) => Promise<LearnCallResult<LearnSubmitPretestResult>>;
  readonly dismissPretest: (
    input: LearnDismissPretestInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly startCapstoneChallenge: (
    input: LearnStartCapstoneChallengeInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly cancelCapstoneChallenge: (
    input: LearnCancelCapstoneChallengeInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly dismissEscalation: (
    input: LearnDismissEscalationInput,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  /** The sets of results this course can use, for the question and for the course menu. */
  readonly listResults: (
    input: LearnListResultsInput,
  ) => Promise<LearnCallResult<LearnResultsList>>;
  readonly chooseResults: (
    input: LearnChooseResultsInput,
  ) => Promise<LearnCallResult<LearnTreeSnapshot>>;
  readonly reviewPracticeSnapshot: (
    input: LearnReviewPracticeSnapshotInput,
  ) => Promise<LearnCallResult<LearnReviewPracticeSnapshotResult>>;
  readonly listNotes: (
    input: LearnListNotesInput,
  ) => Promise<LearnCallResult<ReadonlyArray<LearnLessonNote>>>;
  readonly getNotebook: (input: LearnGetNotebookInput) => Promise<LearnCallResult<LearnNotebook>>;
  readonly askMarginQuestion: (
    input: LearnAskMarginQuestionInput,
  ) => Promise<LearnCallResult<LearnMarginQaNote>>;
  readonly createNote: (input: LearnCreateNoteInput) => Promise<LearnCallResult<LearnManualNote>>;
  readonly setNotePrivacy: (
    input: LearnSetNotePrivacyInput,
  ) => Promise<LearnCallResult<LearnNoteRecord>>;
  readonly updateNote: (input: LearnUpdateNoteInput) => Promise<LearnCallResult<LearnLessonNote>>;
  readonly reanchorNote: (
    input: LearnReanchorNoteInput,
  ) => Promise<LearnCallResult<LearnLessonNote>>;
  readonly createDraftFromNotes: (
    input: LearnCreateDraftFromNotesInput,
  ) => Promise<LearnCallResult<LearnDraft>>;
  readonly deleteNote: (input: LearnDeleteNoteInput) => Promise<LearnCallResult<void>>;
  readonly listSimplifications: (
    input: LearnListSimplificationsInput,
  ) => Promise<LearnCallResult<ReadonlyArray<LearnSimplification>>>;
  readonly simplifyPassage: (
    input: LearnSimplifyPassageInput,
  ) => Promise<LearnCallResult<LearnSimplification>>;
  readonly setSimplificationActive: (
    input: LearnSetSimplificationActiveInput,
  ) => Promise<LearnCallResult<LearnSimplification>>;
  readonly deleteSimplification: (
    input: LearnDeleteSimplificationInput,
  ) => Promise<LearnCallResult<void>>;
  /** Resolves once a model has read the source. Stopping it also stops the server. */
  readonly suggestChangesFromSource: (
    input: LearnSuggestChangesFromSourceInput,
    signal?: AbortSignal,
  ) => Promise<LearnCallResult<LearnSuggestChangesFromSourceResult>>;
  readonly listSourceConflicts: (
    input: LearnListSourceConflictsInput,
  ) => Promise<LearnCallResult<LearnListSourceConflictsResult>>;
  /** Resolves once a model has read the texts. Stopping it also stops the server. */
  readonly compareCourseSources: (
    input: LearnCompareCourseSourcesInput,
    signal: AbortSignal,
  ) => Promise<LearnCallResult<LearnCompareCourseSourcesResult>>;
  readonly resolveSourceConflict: (
    input: LearnResolveSourceConflictInput,
  ) => Promise<LearnCallResult<LearnSourceConflict>>;
  readonly getFreshness: (input: LearnFreshnessInput) => Promise<LearnCallResult<LearnFreshness>>;
  readonly checkFreshnessNow: (
    input: LearnCheckFreshnessInput,
  ) => Promise<LearnCallResult<LearnCheckFreshnessResult>>;
  readonly dismissFreshness: (
    input: LearnFreshnessInput,
  ) => Promise<LearnCallResult<LearnFreshness>>;
}

export interface LearnLibraryRpcClient {
  readonly listLibrary: () => Promise<LearnCallResult<LearnLibrarySnapshot>>;
  readonly getDraft: (input: LearnGetDraftInput) => Promise<LearnCallResult<LearnDraft | null>>;
  readonly ensureDraft: (input: LearnEnsureDraftInput) => Promise<LearnCallResult<LearnDraft>>;
  readonly updateDraft: (
    input: LearnUpdateDraftInput,
  ) => Promise<LearnCallResult<LearnDraftWriteResult>>;
  readonly generateDraft: (
    input: LearnGenerateDraftInput,
  ) => Promise<LearnCallResult<LearnDraftWriteResult>>;
  /** Fills `draft.wizard` from the topic; resolves with fallback questions when no model answers. */
  readonly planDraftWizard: (
    input: LearnPlanDraftWizardInput,
  ) => Promise<LearnCallResult<LearnDraft>>;
  /** Resolves once the item is read, so a caller shows its own wait. */
  /** Stopping it also stops the server, which then saves nothing. */
  readonly addMaterial: (
    input: LearnAddMaterialInput,
    signal?: AbortSignal,
  ) => Promise<LearnCallResult<LearnMaterial>>;
  readonly removeMaterial: (input: LearnRemoveMaterialInput) => Promise<LearnCallResult<void>>;
  readonly allowMaterial: (input: LearnAllowMaterialInput) => Promise<LearnCallResult<void>>;
  /** Reads a web page again. `signal` stops the wait. */
  readonly refreshMaterial: (
    input: LearnRefreshMaterialInput,
    signal: AbortSignal,
  ) => Promise<LearnCallResult<LearnRefreshMaterialResult>>;
  readonly listMaterials: (
    input: LearnListMaterialsInput,
  ) => Promise<LearnCallResult<LearnMaterialList>>;
  readonly connectedCourses: (
    input: LearnConnectedCoursesInput,
  ) => Promise<LearnCallResult<LearnConnectedCourses>>;
  readonly updateConnectedCourse: (
    input: LearnUpdateConnectedCourseInput,
  ) => Promise<LearnCallResult<void>>;
  readonly stopGeneration: (
    input: LearnStopGenerationInput,
  ) => Promise<LearnCallResult<LearnDraft>>;
  readonly setDraftArchived: (
    input: LearnSetDraftArchivedInput,
  ) => Promise<LearnCallResult<LearnDraft>>;
  readonly deleteDraft: (input: LearnDeleteDraftInput) => Promise<LearnCallResult<void>>;
  readonly setCourseArchived: (
    input: LearnSetCourseArchivedInput,
  ) => Promise<LearnCallResult<LearnLibraryCourse>>;
  readonly recordCourseOpened: (
    input: LearnRecordCourseOpenedInput,
  ) => Promise<LearnCallResult<void>>;
  readonly separateDuplicateCourse: (
    input: LearnSeparateDuplicateCourseInput,
  ) => Promise<LearnCallResult<LearnLibraryCourse>>;
  readonly updateShelf: (input: LearnUpdateShelfInput) => Promise<LearnCallResult<LearnShelf>>;
  readonly joinIdeas: (input: LearnJoinIdeasInput) => Promise<LearnCallResult<LearnIdeaChange>>;
  readonly keepApart: (
    input: LearnKeepIdeasApartInput,
  ) => Promise<LearnCallResult<LearnIdeaChange>>;
  readonly separateIdea: (
    input: LearnSeparateIdeaInput,
  ) => Promise<LearnCallResult<LearnIdeaChange>>;
  readonly renameCourse: (
    input: LearnRenameCourseInput,
  ) => Promise<LearnCallResult<LearnLibraryCourse>>;
  readonly deleteCourse: (input: LearnDeleteCourseInput) => Promise<LearnCallResult<void>>;
  readonly regenerateTitle: (
    input: LearnRegenerateTitleInput,
  ) => Promise<LearnCallResult<LearnRegenerateTitleResult>>;
}

/** Library Home and course drafts: every call answers with a {@link LearnCallResult}. */
export function useLearnLibraryRpcClient(
  environmentId: EnvironmentId | null,
): LearnLibraryRpcClient {
  const m = useMessages();
  const options = { reportFailure: false };
  const runListLibrary = useAtomCommand(learnEnvironment.listLibrary, options);
  const runGetDraft = useAtomCommand(learnEnvironment.getDraft, options);
  const runEnsureDraft = useAtomCommand(learnEnvironment.ensureDraft, options);
  const runUpdateDraft = useAtomCommand(learnEnvironment.updateDraft, options);
  const runGenerateDraft = useAtomCommand(learnEnvironment.generateDraft, options);
  const runPlanDraftWizard = useAtomCommand(learnEnvironment.planDraftWizard, options);
  const runAddMaterial = useAtomCommand(learnEnvironment.addMaterial, options);
  const runRemoveMaterial = useAtomCommand(learnEnvironment.removeMaterial, options);
  const runAllowMaterial = useAtomCommand(learnEnvironment.allowMaterial, options);
  const runRefreshMaterial = useAtomCommand(learnEnvironment.refreshMaterial, options);
  const runListMaterials = useAtomCommand(learnEnvironment.listMaterials, options);
  const runConnectedCourses = useAtomCommand(learnEnvironment.connectedCourses, options);
  const runUpdateConnectedCourse = useAtomCommand(learnEnvironment.updateConnectedCourse, options);
  const runStopGeneration = useAtomCommand(learnEnvironment.stopGeneration, options);
  const runSetDraftArchived = useAtomCommand(learnEnvironment.setDraftArchived, options);
  const runDeleteDraft = useAtomCommand(learnEnvironment.deleteDraft, options);
  const runSetCourseArchived = useAtomCommand(learnEnvironment.setCourseArchived, options);
  const runRecordCourseOpened = useAtomCommand(learnEnvironment.recordCourseOpened, options);
  const runSeparateDuplicateCourse = useAtomCommand(
    learnEnvironment.separateDuplicateCourse,
    options,
  );
  const runUpdateShelf = useAtomCommand(learnEnvironment.updateShelf, options);
  const runJoinIdeas = useAtomCommand(learnEnvironment.joinIdeas, options);
  const runKeepApart = useAtomCommand(learnEnvironment.keepApart, options);
  const runSeparateIdea = useAtomCommand(learnEnvironment.separateIdea, options);
  const runRenameCourse = useAtomCommand(learnEnvironment.renameCourse, options);
  const runDeleteCourse = useAtomCommand(learnEnvironment.deleteCourse, options);
  const runRegenerateTitle = useAtomCommand(learnEnvironment.regenerateTitle, options);
  const call = async <A>(
    run: (environmentId: EnvironmentId) => Promise<AtomCommandResult<A, unknown>>,
  ): Promise<LearnCallResult<A>> => {
    if (environmentId === null) {
      return {
        ok: false,
        code: "unavailable",
        message: m(msg("No connected environment is available.")),
      };
    }
    return toLearnCallResult(m, await run(environmentId), m(msg("Learn request failed.")));
  };
  return {
    listLibrary: () => call((environmentId) => runListLibrary({ environmentId, input: {} })),
    getDraft: (input) => call((environmentId) => runGetDraft({ environmentId, input })),
    ensureDraft: (input) => call((environmentId) => runEnsureDraft({ environmentId, input })),
    updateDraft: (input) => call((environmentId) => runUpdateDraft({ environmentId, input })),
    generateDraft: (input) => call((environmentId) => runGenerateDraft({ environmentId, input })),
    planDraftWizard: (input) =>
      call((environmentId) => runPlanDraftWizard({ environmentId, input })),
    addMaterial: (input, signal) =>
      call((environmentId) =>
        runAddMaterial({ environmentId, input }, signal === undefined ? undefined : { signal }),
      ),
    removeMaterial: (input) => call((environmentId) => runRemoveMaterial({ environmentId, input })),
    allowMaterial: (input) => call((environmentId) => runAllowMaterial({ environmentId, input })),
    refreshMaterial: (input, signal) =>
      call((environmentId) => runRefreshMaterial({ environmentId, input }, { signal })),
    listMaterials: (input) => call((environmentId) => runListMaterials({ environmentId, input })),
    connectedCourses: (input) =>
      call((environmentId) => runConnectedCourses({ environmentId, input })),
    updateConnectedCourse: (input) =>
      call((environmentId) => runUpdateConnectedCourse({ environmentId, input })),
    stopGeneration: (input) => call((environmentId) => runStopGeneration({ environmentId, input })),
    setDraftArchived: (input) =>
      call((environmentId) => runSetDraftArchived({ environmentId, input })),
    deleteDraft: (input) => call((environmentId) => runDeleteDraft({ environmentId, input })),
    setCourseArchived: (input) =>
      call((environmentId) => runSetCourseArchived({ environmentId, input })),
    recordCourseOpened: (input) =>
      call((environmentId) => runRecordCourseOpened({ environmentId, input })),
    separateDuplicateCourse: (input) =>
      call((environmentId) => runSeparateDuplicateCourse({ environmentId, input })),
    updateShelf: (input) => call((environmentId) => runUpdateShelf({ environmentId, input })),
    joinIdeas: (input) => call((environmentId) => runJoinIdeas({ environmentId, input })),
    keepApart: (input) => call((environmentId) => runKeepApart({ environmentId, input })),
    separateIdea: (input) => call((environmentId) => runSeparateIdea({ environmentId, input })),
    renameCourse: (input) => call((environmentId) => runRenameCourse({ environmentId, input })),
    deleteCourse: (input) => call((environmentId) => runDeleteCourse({ environmentId, input })),
    regenerateTitle: (input) =>
      call((environmentId) => runRegenerateTitle({ environmentId, input })),
  };
}

/** Creates a Learn-only course folder with its own Git history on the environment's server. */
export const learnCreateCourseFolder = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:learn:createCourseFolder",
  tag: WS_METHODS.learnCreateCourseFolder,
});

export interface LearnChapterWriterClient {
  /** True only when the environment server advertises `learnChapterWriter`. */
  readonly supported: boolean;
  /** True when the client holds operate scope to start or stop chapter writes. */
  readonly canOperate: boolean;
  readonly writeNextChapter: (
    input: LearnWriteNextChapterInput,
  ) => Promise<LearnCallResult<LearnWriteNextChapterResult>>;
  readonly stopChapter: (
    input: LearnStopChapterInput,
  ) => Promise<LearnCallResult<LearnStopChapterResult>>;
}

/** Server-owned staged chapter writer capability, permissions, and RPC commands. */
export function useLearnChapterWriter(
  environmentId: EnvironmentId | null,
): LearnChapterWriterClient {
  const m = useMessages();
  const configs = useServerConfigs();
  const supported =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnChapterWriter === true;
  const canWrite = useAtomValue(learnEnvironment.writeNextChapter.permissionAtom(environmentId));
  const canStop = useAtomValue(learnEnvironment.stopChapter.permissionAtom(environmentId));
  const runWriteNextChapter = useAtomCommand(learnEnvironment.writeNextChapter, {
    reportFailure: false,
  });
  const runStopChapter = useAtomCommand(learnEnvironment.stopChapter, {
    reportFailure: false,
  });
  const call = async <A>(
    run: (envId: EnvironmentId) => Promise<AtomCommandResult<A, unknown>>,
  ): Promise<LearnCallResult<A>> => {
    if (environmentId === null) {
      return {
        ok: false,
        code: "unavailable",
        message: m(msg("No connected environment is available.")),
      };
    }
    return toLearnCallResult(m, await run(environmentId), m(msg("Learn request failed.")));
  };
  return {
    supported,
    canOperate: canWrite && canStop,
    writeNextChapter: (input) =>
      call((envId) => runWriteNextChapter({ environmentId: envId, input })),
    stopChapter: (input) => call((envId) => runStopChapter({ environmentId: envId, input })),
  };
}

export interface LearnProfileClient {
  /** True only when the environment server advertises `learnProfile`. */
  readonly supported: boolean;
  readonly canRead: boolean;
  readonly canUpdate: boolean;
  readonly updateProfile: (
    input: LearnUpdateProfileInput,
  ) => Promise<LearnCallResult<LearnLearnerProfile>>;
}

/** Server-private "About you" learner profile capability, permissions, and mutation RPC. */
export function useLearnProfileClient(environmentId: EnvironmentId | null): LearnProfileClient {
  const m = useMessages();
  const configs = useServerConfigs();
  const supported =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnProfile === true;
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canUpdate = useAtomValue(learnEnvironment.updateProfile.permissionAtom(environmentId));
  const runUpdateProfile = useAtomCommand(learnEnvironment.updateProfile, {
    reportFailure: false,
  });
  return {
    supported,
    canRead,
    canUpdate,
    updateProfile: async (input) => {
      if (environmentId === null) {
        return {
          ok: false,
          code: "unavailable",
          message: m(msg("No connected environment is available.")),
        };
      }
      const result = toLearnCallResult(
        m,
        await runUpdateProfile({ environmentId, input }),
        m(msg("Failed to save your About you profile.")),
      );
      if (result.ok) {
        appAtomRegistry.refresh(learnProfileQuery({ environmentId, input: {} }));
      }
      return result;
    },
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
  const runGetKnownIdeas = useAtomCommand(learnEnvironment.getKnownIdeas, { reportFailure: false });
  const runSubmitKnownIdeas = useAtomCommand(learnEnvironment.submitKnownIdeas, {
    reportFailure: false,
  });
  const runGetUnlockCheck = useAtomCommand(learnEnvironment.getUnlockCheck, {
    reportFailure: false,
  });
  const runUnlockByCheck = useAtomCommand(learnEnvironment.unlockByCheck, { reportFailure: false });
  const runGetPretest = useAtomCommand(learnEnvironment.getPretest, {
    reportFailure: false,
  });
  const runSubmitPretest = useAtomCommand(learnEnvironment.submitPretest, {
    reportFailure: false,
  });
  const runDismissPretest = useAtomCommand(learnEnvironment.dismissPretest, {
    reportFailure: false,
  });
  const runStartCapstoneChallenge = useAtomCommand(learnEnvironment.startCapstoneChallenge, {
    reportFailure: false,
  });
  const runCancelCapstoneChallenge = useAtomCommand(learnEnvironment.cancelCapstoneChallenge, {
    reportFailure: false,
  });
  const runDismissEscalation = useAtomCommand(learnEnvironment.dismissEscalation, {
    reportFailure: false,
  });
  const runListResults = useAtomCommand(learnEnvironment.listResults, { reportFailure: false });
  const runChooseResults = useAtomCommand(learnEnvironment.chooseResults, {
    reportFailure: false,
  });
  const runReviewPracticeSnapshot = useAtomCommand(learnEnvironment.reviewPracticeSnapshot, {
    reportFailure: false,
  });
  const runListNotes = useAtomCommand(learnEnvironment.listNotes, { reportFailure: false });
  const runGetNotebook = useAtomCommand(learnEnvironment.getNotebook, { reportFailure: false });
  const runAskMarginQuestion = useAtomCommand(learnEnvironment.askMarginQuestion, {
    reportFailure: false,
  });
  const runCreateNote = useAtomCommand(learnEnvironment.createNote, { reportFailure: false });
  const runSetNotePrivacy = useAtomCommand(learnEnvironment.setNotePrivacy, {
    reportFailure: false,
  });
  const runUpdateNote = useAtomCommand(learnEnvironment.updateNote, { reportFailure: false });
  const runReanchorNote = useAtomCommand(learnEnvironment.reanchorNote, { reportFailure: false });
  const runCreateDraftFromNotes = useAtomCommand(learnEnvironment.createDraftFromNotes, {
    reportFailure: false,
  });
  const runDeleteNote = useAtomCommand(learnEnvironment.deleteNote, { reportFailure: false });
  const runListSimplifications = useAtomCommand(learnEnvironment.listSimplifications, {
    reportFailure: false,
  });
  const runSimplifyPassage = useAtomCommand(learnEnvironment.simplifyPassage, {
    reportFailure: false,
  });
  const runSetSimplificationActive = useAtomCommand(learnEnvironment.setSimplificationActive, {
    reportFailure: false,
  });
  const runDeleteSimplification = useAtomCommand(learnEnvironment.deleteSimplification, {
    reportFailure: false,
  });
  const runSuggestChangesFromSource = useAtomCommand(learnEnvironment.suggestChangesFromSource, {
    reportFailure: false,
  });
  const runListSourceConflicts = useAtomCommand(learnEnvironment.listSourceConflicts, {
    reportFailure: false,
  });
  const runCompareCourseSources = useAtomCommand(learnEnvironment.compareCourseSources, {
    reportFailure: false,
  });
  const runResolveSourceConflict = useAtomCommand(learnEnvironment.resolveSourceConflict, {
    reportFailure: false,
  });
  const runGetFreshness = useAtomCommand(learnEnvironment.getFreshness, {
    reportFailure: false,
  });
  const runCheckFreshnessNow = useAtomCommand(learnEnvironment.checkFreshnessNow, {
    reportFailure: false,
  });
  const runDismissFreshness = useAtomCommand(learnEnvironment.dismissFreshness, {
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
        await runGetTree({ environmentId, input: { ...input, showsResultsIssue: true } }),
        m(msg("Failed to load course tree.")),
      );
    },
    readNode: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runReadNode({ environmentId, input: { ...input, showsResultsIssue: true } }),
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
    listResults: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runListResults({ environmentId, input }),
        m(msg("Learn request failed.")),
      );
    },
    chooseResults: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runChooseResults({ environmentId, input }),
        m(msg("Learn request failed.")),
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
    reviewPracticeSnapshot: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runReviewPracticeSnapshot({ environmentId, input }),
        m(msg("Failed to review the practice picture.")),
      );
    },
    listNotes: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runListNotes({ environmentId, input }),
        m(msg("Failed to load your notes.")),
      );
    },
    getNotebook: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runGetNotebook({ environmentId, input }),
        m(msg("Failed to load your notebook.")),
      );
    },
    askMarginQuestion: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runAskMarginQuestion({ environmentId, input }),
        m(msg("Failed to answer your question.")),
      );
    },
    createNote: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCreateNote({ environmentId, input }),
        m(msg("Failed to save the note.")),
      );
    },
    setNotePrivacy: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSetNotePrivacy({ environmentId, input }),
        m(msg("Failed to change who can read the note.")),
      );
    },
    updateNote: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runUpdateNote({ environmentId, input }),
        m(msg("Failed to save the note.")),
      );
    },
    reanchorNote: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runReanchorNote({ environmentId, input }),
        m(msg("Failed to attach the note.")),
      );
    },
    createDraftFromNotes: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCreateDraftFromNotes({ environmentId, input }),
        m(msg("Failed to start a course from these notes.")),
      );
    },
    deleteNote: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDeleteNote({ environmentId, input }),
        m(msg("Failed to delete the note.")),
      );
    },
    listSimplifications: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runListSimplifications({ environmentId, input }),
        m(msg("Failed to load the simpler text.")),
      );
    },
    simplifyPassage: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSimplifyPassage({ environmentId, input }),
        m(msg("Failed to make this part simpler.")),
      );
    },
    setSimplificationActive: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSetSimplificationActive({ environmentId, input }),
        m(msg("Failed to switch the text.")),
      );
    },
    deleteSimplification: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDeleteSimplification({ environmentId, input }),
        m(msg("Failed to remove the simpler text.")),
      );
    },
    suggestChangesFromSource: async (input, signal) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSuggestChangesFromSource(
          { environmentId, input },
          signal === undefined ? undefined : { signal },
        ),
        m(msg("Failed to get suggestions from this source.")),
      );
    },
    listSourceConflicts: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runListSourceConflicts({ environmentId, input }),
        m(msg("Failed to load the disagreements between your sources.")),
      );
    },
    compareCourseSources: async (input, signal) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCompareCourseSources({ environmentId, input }, { signal }),
        m(msg("Failed to compare your sources.")),
      );
    },
    resolveSourceConflict: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runResolveSourceConflict({ environmentId, input }),
        m(msg("Failed to save your choice.")),
      );
    },
    getFreshness: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runGetFreshness({ environmentId, input }),
        m(msg("Failed to load what may be out of date.")),
      );
    },
    checkFreshnessNow: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCheckFreshnessNow({ environmentId, input }),
        m(msg("Failed to check for updates.")),
      );
    },
    dismissFreshness: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDismissFreshness({ environmentId, input }),
        m(msg("Failed to save your choice.")),
      );
    },
    getKnownIdeas: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runGetKnownIdeas({ environmentId, input }),
        m(msg("Failed to look for this idea in your other courses.")),
      );
    },
    submitKnownIdeas: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSubmitKnownIdeas({ environmentId, input }),
        m(msg("Failed to check your answers.")),
      );
    },
    getUnlockCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runGetUnlockCheck({ environmentId, input }),
        m(msg("Failed to load the prerequisite check.")),
      );
    },
    unlockByCheck: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runUnlockByCheck({ environmentId, input }),
        m(msg("Failed to unlock the lesson.")),
      );
    },
    getPretest: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runGetPretest({ environmentId, input }),
        m(msg("Failed to load pretest questions.")),
      );
    },
    submitPretest: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runSubmitPretest({ environmentId, input }),
        m(msg("Failed to grade pretest answers.")),
      );
    },
    dismissPretest: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDismissPretest({ environmentId, input }),
        m(msg("Failed to skip pretest.")),
      );
    },
    startCapstoneChallenge: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runStartCapstoneChallenge({ environmentId, input }),
        m(msg("Failed to open the final project.")),
      );
    },
    cancelCapstoneChallenge: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runCancelCapstoneChallenge({ environmentId, input }),
        m(msg("Failed to go back to the lessons.")),
      );
    },
    dismissEscalation: async (input) => {
      if (environmentId === null) return requireEnvironment();
      return toLearnCallResult(
        m,
        await runDismissEscalation({ environmentId, input }),
        m(msg("Failed to close the help offer.")),
      );
    },
  };
}
