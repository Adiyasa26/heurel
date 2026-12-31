import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverSetTelemetryTier]: AuthSettingsWriteScope,
  [WS_METHODS.webPageReaderInstall]: AuthSettingsWriteScope,
  [WS_METHODS.webPageReaderCancel]: AuthSettingsWriteScope,
  [WS_METHODS.webPageReaderRemove]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // The agent's commands can read the stored key, as they can read what a sent message names.
  [WS_METHODS.secretsStorePasted]: AuthOrchestrationOperateScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Learn writes land in the workspace's .heurel-learn folder; only a starter course creates course/.
  [WS_METHODS.learnProposePatch]: AuthFilesystemWriteScope,
  [WS_METHODS.learnResolvePatch]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRequestHint]: AuthFilesystemWriteScope,
  [WS_METHODS.learnStartTwinRep]: AuthFilesystemWriteScope,
  [WS_METHODS.learnSetDepth]: AuthFilesystemWriteScope,
  // Creates a project, as projects.createNew does.
  [WS_METHODS.learnCreateCourseFolder]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnMarkRead]: AuthFilesystemWriteScope,
  [WS_METHODS.learnChooseResults]: AuthFilesystemWriteScope,
  [WS_METHODS.learnUpdateRoutes]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRecordReview]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRecordMistake]: AuthFilesystemWriteScope,
  [WS_METHODS.learnResolveMistake]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRecordExternalCheck]: AuthFilesystemWriteScope,
  [WS_METHODS.learnVerifyObservation]: AuthFilesystemWriteScope,
  [WS_METHODS.learnAppendJournal]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRemoveJournalEntry]: AuthFilesystemWriteScope,
  [WS_METHODS.learnTestOutCluster]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRedoCluster]: AuthFilesystemWriteScope,
  [WS_METHODS.learnUnlockByCheck]: AuthFilesystemWriteScope,
  [WS_METHODS.learnSubmitPretest]: AuthFilesystemWriteScope,
  [WS_METHODS.learnDismissPretest]: AuthFilesystemWriteScope,
  [WS_METHODS.learnStartCapstoneChallenge]: AuthFilesystemWriteScope,
  [WS_METHODS.learnCancelCapstoneChallenge]: AuthFilesystemWriteScope,
  [WS_METHODS.learnDismissEscalation]: AuthFilesystemWriteScope,
  [WS_METHODS.learnRecordWager]: AuthFilesystemWriteScope,
  [WS_METHODS.learnDisputeEvidence]: AuthFilesystemWriteScope,
  // Supplying a live desktop observation settles a tutor turn's request on the active thread.
  [WS_METHODS.learnSubscribeObservationRequests]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRespondObservationRequest]: AuthOrchestrationOperateScope,
  // Intake planning and warm-up generation run a model on this environment's providers.
  [WS_METHODS.learnPlanIntake]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnGenerateWarmup]: AuthOrchestrationOperateScope,
  // Drafts and the course registry are server state; generating also starts an authoring agent.
  [WS_METHODS.learnEnsureDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnUpdateDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnGenerateDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnPlanDraftWizard]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSetDraftArchived]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnDeleteDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnStopGeneration]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnWriteNextChapter]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnStopChapter]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnAddMaterial]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRemoveMaterial]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnAllowMaterial]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRefreshMaterial]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnUpdateConnectedCourse]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnListMaterials]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSetCourseArchived]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRecordCourseOpened]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSeparateDuplicateCourse]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnUpdateShelf]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRenameCourse]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnDeleteCourse]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnRegenerateTitle]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnUpdateProfile]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnReviewPracticeSnapshot]: AuthOrchestrationOperateScope,
  // Private notes are kept from every client that can only read the workspace.
  [WS_METHODS.learnListNotes]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnGetNotebook]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnAskMarginQuestion]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnCreateNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnUpdateNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSetNotePrivacy]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnReanchorNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnDeleteNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnCreateDraftFromNotes]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnListSimplifications]: AuthFilesystemReadScope,
  [WS_METHODS.learnSimplifyPassage]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSetSimplificationActive]: AuthFilesystemWriteScope,
  [WS_METHODS.learnDeleteSimplification]: AuthFilesystemWriteScope,
  [WS_METHODS.learnSuggestChangesFromSource]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnListSourceConflicts]: AuthFilesystemReadScope,
  [WS_METHODS.learnGetKnowledge]: AuthFilesystemReadScope,
  [WS_METHODS.learnGetKnownIdeas]: AuthFilesystemReadScope,
  [WS_METHODS.learnSubmitKnownIdeas]: AuthFilesystemWriteScope,
  [WS_METHODS.learnJoinIdeas]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnKeepApart]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnSeparateIdea]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnCompareCourseSources]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnResolveSourceConflict]: AuthFilesystemWriteScope,
  [WS_METHODS.learnGetFreshness]: AuthFilesystemReadScope,
  [WS_METHODS.learnCheckFreshnessNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.learnDismissFreshness]: AuthFilesystemWriteScope,
  // A check runs the course's command in the workspace, as a terminal does.
  [WS_METHODS.learnRunCheck]: AuthTerminalOperateScope,
  // Preflight probes the toolchain and compiling may dry-run checks, both as a terminal does.
  [WS_METHODS.learnPreflight]: AuthTerminalOperateScope,
  [WS_METHODS.learnCompileCourse]: AuthTerminalOperateScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  // The server runs an approved layout command: approving one is running code there, as a terminal does.
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsApplyEdits]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Moving a thread ends its work here and starts it on the linked environment.
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
  [WS_METHODS.agentFeedbackAnswerRequest]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Handing out access takes holding it: the caller gets back a credential it can spend itself.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined) {
    const held = mcpClientScopes(decodeLinkPairing(input).access);
    return [AuthAccessWriteScope, ...held];
  }
  if (method === WS_METHODS.guestShareCreate) {
    return [AuthAccessWriteScope, AuthOrchestrationReadScope];
  }
  // Checking a secret source resolves a caller-named reference and applies it to providers.
  if (method === WS_METHODS.serverCheckSecretSource) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
