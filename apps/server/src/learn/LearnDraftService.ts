import { CommandId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_SLUG_PATTERN,
  type LearnDeleteDraftInput,
  type LearnDraft,
  type LearnDraftDestination,
  type LearnDraftStreamEvent,
  type LearnDraftWriteResult,
  type LearnEnsureDraftInput,
  type LearnGenerateDraftInput,
  type LearnGenerationAttempt,
  type LearnGenerationFailureReason,
  type LearnGetDraftInput,
  type LearnPlanDraftWizardInput,
  type LearnSetDraftArchivedInput,
  type LearnStopGenerationInput,
  type LearnUpdateDraftInput,
} from "@heurel/contracts/learn";
import { DEFAULT_MODEL_BY_PROVIDER } from "@heurel/contracts/model";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2Run } from "@heurel/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { DEFAULT_RUNTIME_MODE } from "@heurel/contracts/providerPolicy";
import { isProviderAvailable } from "@heurel/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@heurel/contracts/settings";
import { LEARN_WIZARD_REFERENCES_MAX_CHARS } from "@heurel/provider-core/server/learnGenerationPrompts";
import {
  formatComposerContextReference,
  replaceComposerContextReferences,
} from "@heurel/shared/composerContextReferences";
import {
  applyLearnWizardAnswers,
  briefForReplannedWizard,
  buildCourseSpecFromBrief,
  buildGenerateCourseTurn,
  deriveLearnTitleFromTopic,
  isLearnDraftEditable,
  isLearnDraftPaused,
  isLearnProposalDraft,
  isLearnWizardTopic,
  isSameLearnTopic,
  mergeLearnDraftBrief,
} from "@heurel/shared/learnPlanning";
import { deriveLearnCourseId } from "@heurel/shared/learnTree";
import {
  formatLearnReferences,
  learnDraftMaterials,
  learnMaterialKey,
} from "@heurel/shared/learnMaterials";
import { latestRootProviderFailure } from "@heurel/shared/orchestrationV2ThreadError";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { removeLearnCourseStorage } from "./learnCourseCleanup.ts";
import * as LearnChats from "./LearnChats.ts";
import {
  LearnDraftConflictError,
  LearnDraftNotFoundError,
  type LearnError,
  LearnMaterialError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import * as LearnIntakeService from "./LearnIntakeService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";
import * as LearnShelfRepository from "./LearnShelfRepository.ts";

const PLANNING_SUMMARY_MAX_CHARS = 8_000;
const ATTEMPT_MESSAGE_MAX_CHARS = 1_000;

/**
 * Durable course drafts: one plan per draft with an optimistic `revision`, a wizard planned once
 * from its topic, and generation that claims one destination folder and one authoring thread per
 * attempt, however often it is asked.
 */
export class LearnDraftService extends Context.Service<
  LearnDraftService,
  {
    readonly list: Effect.Effect<ReadonlyArray<LearnDraft>>;
    readonly get: (input: LearnGetDraftInput) => Effect.Effect<LearnDraft | null>;
    readonly stream: Stream.Stream<LearnDraftStreamEvent>;
    readonly ensureDraft: (input: LearnEnsureDraftInput) => Effect.Effect<LearnDraft, LearnError>;
    readonly updateDraft: (
      input: LearnUpdateDraftInput,
    ) => Effect.Effect<LearnDraftWriteResult, LearnError>;
    /**
     * Plans the wizard's questions from the learner's topic, keeping what the topic already said
     * in the brief without overwriting a field the learner set. The provider runs outside the
     * draft's lock, and a slow or failed one yields fallback questions.
     */
    readonly planDraftWizard: (
      input: LearnPlanDraftWizardInput,
    ) => Effect.Effect<LearnDraft, LearnError>;
    readonly generateDraft: (
      input: LearnGenerateDraftInput,
    ) => Effect.Effect<LearnDraftWriteResult, LearnError>;
    readonly setDraftArchived: (
      input: LearnSetDraftArchivedInput,
    ) => Effect.Effect<LearnDraft, LearnError>;
    /** Ends an attempt that is being written or paused. One that just finished stays ready. */
    readonly stopGeneration: (
      input: LearnStopGenerationInput,
    ) => Effect.Effect<LearnDraft, LearnError>;
    readonly deleteDraft: (input: LearnDeleteDraftInput) => Effect.Effect<void, LearnError>;
    /**
     * Brings the draft that `threadId` writes in step with what that chat does now, however often
     * and in which order it is called. The course goes on when its chat does, also after a failure,
     * and becomes ready only when it loads. A run in a chat that was given up is stopped.
     */
    readonly follow: (threadId: ThreadId) => Effect.Effect<void, LearnError>;
    /** Follows every unfinished draft once, because its chat may have moved on without Heurel. */
    readonly reconcileOnStart: Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnDraftService") {}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

const isMaterialError = Schema.is(LearnMaterialError);

const written = (draft: LearnDraft): LearnDraftWriteResult => ({ _tag: "Written", draft });
const stale = (current: LearnDraft): LearnDraftWriteResult => ({ _tag: "Stale", current });

const sameData = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return (
    left.length === right.size &&
    left.every(([key, value]) => right.has(key) && sameData(value, right.get(key)))
  );
};

/** A write that changes nothing keeps its revision, so it never makes another tab's edit stale. */
const changesNothing = (draft: LearnDraft, next: Partial<LearnDraft>) => {
  const current = new Map(Object.entries(draft));
  return Object.entries(next).every(([key, value]) => sameData(current.get(key), value));
};

const uniqueCourseId = (base: string, taken: ReadonlySet<string>) => {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, 80 - String(suffix).length - 1)}-${suffix}`;
    if (!taken.has(candidate) && LEARN_SLUG_PATTERN.test(candidate)) return candidate;
  }
};

const make = Effect.gen(function* () {
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const shelf = yield* LearnShelfRepository.LearnShelfRepository;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const learn = yield* LearnService.LearnService;
  const intake = yield* LearnIntakeService.LearnIntakeService;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const chats = yield* LearnChats.LearnChats;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projects = yield* ProjectService.ProjectService;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const uuid = random.uuidV4().pipe(Effect.orDie);
  // Each draft's newest wizard request; an older one answering later must not overwrite it.
  const latestWizardPlan = new Map<string, number>();
  let nextWizardPlan = 0;

  const requireDraft = (draftId: string) =>
    drafts.get(draftId).pipe(
      Effect.filterOrFail(
        (draft): draft is LearnDraft => draft !== undefined,
        () => new LearnDraftNotFoundError({ draftId }),
      ),
    );

  const requireEditable = (draft: LearnDraft) =>
    isLearnDraftEditable(draft) && draft.archivedAt === undefined
      ? Effect.succeed(draft)
      : Effect.fail(new LearnDraftConflictError({ draftId: draft.id, reason: "not-editable" }));

  /** Every write raises the revision, so a learner edit based on an older read comes back stale. */
  const save = Effect.fnUntraced(function* (previous: LearnDraft, next: Partial<LearnDraft>) {
    return yield* drafts.put({
      ...previous,
      ...next,
      revision: previous.revision + 1,
      updatedAt: yield* nowIso,
    });
  });

  /**
   * Saves `next` and gives up the chat of the draft's attempt, if one is open. The write and the
   * start of the closing belong together, or an interrupted request would leave a tutor writing.
   */
  const saveAndGiveUp = Effect.fnUntraced(function* (
    draft: LearnDraft,
    next: Partial<LearnDraft> = {},
    options: { readonly stopped?: boolean } = {},
  ) {
    const givenUp = LearnChats.givenUpAttempt(draft, yield* nowIso, options.stopped);
    const saved = yield* save(draft, { ...next, ...givenUp });
    const threadId = givenUp?.lastAttempt?.threadId;
    if (threadId !== undefined) yield* chats.closeInBackground(threadId);
    return saved;
  }, Effect.uninterruptible);

  const get: LearnDraftService["Service"]["get"] = (input) =>
    (input.draftId !== undefined
      ? drafts.get(input.draftId)
      : input.planningThreadId !== undefined
        ? drafts.findByPlanningThread(input.planningThreadId)
        : Effect.undefined
    ).pipe(Effect.map((draft) => draft ?? null));

  const ensureDraft: LearnDraftService["Service"]["ensureDraft"] = Effect.fn(
    "LearnDraftService.ensureDraft",
  )(function* (input) {
    const { draftId, planningThreadId } = input;
    // The draft id is the key `updateDraft` and `generateDraft` lock, so a create never races a
    // first edit; the planning thread's key, always taken first, keeps one draft per thread.
    const byDraft = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      draftId === undefined ? effect : drafts.withLock(draftId)(effect);
    const locked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      planningThreadId === undefined
        ? byDraft(effect)
        : drafts.withLock(`planning:${planningThreadId}`)(byDraft(effect));
    return yield* locked(
      Effect.gen(function* () {
        const existing =
          (draftId === undefined ? undefined : yield* drafts.get(draftId)) ??
          (planningThreadId === undefined
            ? undefined
            : yield* drafts.findByPlanningThread(planningThreadId));
        if (existing !== undefined) return existing;
        const createdAt = yield* nowIso;
        const given =
          input.brief === undefined
            ? undefined
            : mergeLearnDraftBrief(undefined, input.brief, "learner");
        const brief =
          input.title === undefined
            ? given
            : mergeLearnDraftBrief(given, { title: input.title }, "learner");
        const title = input.title ?? brief?.title ?? input.proposal?.title;
        const topic = input.topic ?? input.proposal?.topic;
        return yield* drafts.put({
          id: draftId ?? (yield* uuid),
          revision: 1,
          phase: "drafting",
          ...(planningThreadId === undefined ? {} : { planningThreadId }),
          ...(title === undefined ? {} : { title }),
          ...(topic !== undefined
            ? { topic }
            : input.unsentTopic === undefined
              ? {}
              : { unsentTopic: input.unsentTopic }),
          ...(input.topicText === undefined ? {} : { topicText: input.topicText }),
          ...(brief === undefined ? {} : { brief }),
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
          ...(input.proposal === undefined
            ? {}
            : { proposal: input.proposal, proposalBasis: { origin: "learner" as const } }),
          sources: [],
          linkedCourses: [],
          createdAt,
          updatedAt: createdAt,
        });
      }),
    );
  });

  const updateDraft: LearnDraftService["Service"]["updateDraft"] = Effect.fn(
    "LearnDraftService.updateDraft",
  )(function* (input) {
    return yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId);
        if (draft.revision !== input.expectedRevision) return stale(draft);
        const changesPlan =
          input.proposal !== undefined ||
          input.acceptPendingProposal === true ||
          input.discardPendingProposal === true ||
          input.brief !== undefined ||
          input.topic !== undefined ||
          input.topicText !== undefined ||
          (input.wizardAnswers?.length ?? 0) > 0 ||
          input.modelSelection !== undefined;
        if (changesPlan && !isLearnDraftEditable(draft)) {
          return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "not-editable" });
        }
        const pending = draft.pendingAssistantProposal;
        const accepted = input.acceptPendingProposal === true ? pending : undefined;
        const discarded = input.discardPendingProposal === true ? pending : undefined;
        // A dismissed tutor plan becomes the basis, so its message never offers it again.
        const learnerBasisMessageId = discarded?.messageId ?? draft.proposalBasis?.messageId;
        const learnerBasis = {
          ...(learnerBasisMessageId === undefined ? {} : { messageId: learnerBasisMessageId }),
          origin: "learner" as const,
        };
        const adopted = accepted?.proposal ?? input.proposal;
        const plan: Partial<LearnDraft> =
          accepted !== undefined
            ? {
                proposal: accepted.proposal,
                proposalBasis: { messageId: accepted.messageId, origin: "assistant" },
              }
            : input.proposal !== undefined || discarded !== undefined
              ? {
                  ...(input.proposal === undefined ? {} : { proposal: input.proposal }),
                  proposalBasis: learnerBasis,
                }
              : {};
        const clearsPending = accepted !== undefined || discarded !== undefined;
        const answered =
          input.wizardAnswers === undefined || input.wizardAnswers.length === 0
            ? draft.brief
            : applyLearnWizardAnswers(
                draft.brief,
                draft.wizard,
                input.wizardAnswers,
                yield* nowIso,
              );
        const briefed =
          input.brief === undefined
            ? answered
            : mergeLearnDraftBrief(answered, input.brief, "learner");
        // A renamed draft keeps its name: a wizard planned meanwhile never retitles it.
        const brief =
          input.title === undefined
            ? briefed
            : mergeLearnDraftBrief(briefed, { title: input.title }, "learner");
        const sends = input.topic !== undefined || adopted !== undefined;
        // An autosave that lands after the topic was sent must not make the draft unsent again.
        const sent = draft.topic ?? draft.brief?.goal ?? draft.proposal;
        const typed = sends || sent !== undefined ? undefined : input.unsentTopic;
        const clearsUnsent =
          input.clearUnsentTopic === true && sent === undefined && typed === undefined && !sends;
        const rewords = sends || typed !== undefined || clearsUnsent;
        const next: Partial<LearnDraft> = {
          ...plan,
          ...(brief === undefined ? {} : { brief }),
          ...(adopted === undefined ? {} : { title: adopted.title, topic: adopted.topic }),
          ...(input.brief?.title === undefined ? {} : { title: input.brief.title }),
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.topic === undefined ? {} : { topic: input.topic }),
          ...(typed === undefined ? {} : { unsentTopic: typed }),
          ...(!rewords || input.topicText === undefined ? {} : { topicText: input.topicText }),
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
        };
        const drops =
          (rewords && input.topicText === undefined && draft.topicText !== undefined) ||
          (clearsUnsent && draft.unsentTopic !== undefined);
        if (changesNothing(draft, next) && !clearsPending && !drops) return written(draft);
        const { pendingAssistantProposal: waiting, topicText, unsentTopic, ...kept } = draft;
        const previous: LearnDraft = {
          ...kept,
          ...(clearsPending || waiting === undefined ? {} : { pendingAssistantProposal: waiting }),
          ...(sends || clearsUnsent || unsentTopic === undefined ? {} : { unsentTopic }),
          ...(rewords || topicText === undefined ? {} : { topicText }),
        };
        // A tutor that goes on later would write the old plan.
        return written(yield* changesPlan ? saveAndGiveUp(previous, next) : save(previous, next));
      }),
    );
  });

  /** What the tutor's questions may use of the draft's material. What cannot be read stays out. */
  const wizardReferences = Effect.fnUntraced(function* (draft: LearnDraft) {
    const owner = { _tag: "Draft", draftId: draft.id } as const;
    const read = yield* Effect.forEach(learnDraftMaterials(draft), (item) =>
      materials.read(owner, item.sourceId).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("A course draft's material could not be read for its questions.", {
            draftId: draft.id,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
        Effect.map((text) => (text === undefined ? [] : [{ item, text }])),
      ),
    );
    const items = read.flat();
    return items.length === 0
      ? undefined
      : formatLearnReferences(items, LEARN_WIZARD_REFERENCES_MAX_CHARS);
  });

  const planDraftWizard: LearnDraftService["Service"]["planDraftWizard"] = Effect.fn(
    "LearnDraftService.planDraftWizard",
  )(function* (input) {
    const request = yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId).pipe(Effect.flatMap(requireEditable));
        nextWizardPlan += 1;
        latestWizardPlan.set(draft.id, nextWizardPlan);
        return { token: nextWizardPlan, draft, materialKey: learnMaterialKey(draft) };
      }),
    );
    const { answers } = request.draft.brief ?? {};
    const hasNewMaterial =
      isLearnWizardTopic(request.draft.wizard, input.topic) &&
      request.draft.wizard?.materialKey !== request.materialKey;
    const references =
      request.materialKey === undefined ? undefined : yield* wizardReferences(request.draft);
    // The provider can take seconds; edits to the draft meanwhile must not wait on it.
    const selected = input.modelSelection ?? request.draft.modelSelection;
    const plan = yield* intake.planWizard({
      topic: input.topic,
      ...(selected === undefined
        ? {}
        : {
            // The learner waits for these questions; how hard to think is for writing the course.
            modelSelection: { instanceId: selected.instanceId, model: selected.model },
          }),
      ...(references === undefined ? {} : { references }),
      ...(hasNewMaterial && answers !== undefined && answers.length > 0
        ? { answered: answers.map(({ answer, question }) => ({ question, answer })) }
        : {}),
    });
    const wizard =
      request.materialKey === undefined
        ? plan.wizard
        : { ...plan.wizard, materialKey: request.materialKey };
    return yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId);
        const latest = latestWizardPlan.get(draft.id) === request.token;
        if (latest) latestWizardPlan.delete(draft.id);
        // A newer plan, a generation start, or a topic or file changed meanwhile wins over this one.
        const moved =
          (draft.topic !== request.draft.topic && draft.topic !== input.topic) ||
          learnMaterialKey(draft) !== request.materialKey;
        if (!latest || moved || !isLearnDraftEditable(draft) || draft.archivedAt !== undefined) {
          return draft;
        }
        const replanned = briefForReplannedWizard(draft.brief, draft.wizard, wizard);
        const extractedTitle = plan.extractedBrief.title ?? deriveLearnTitleFromTopic(input.topic);
        const extractedBrief =
          plan.extractedBrief.title !== undefined
            ? plan.extractedBrief
            : { ...plan.extractedBrief, title: extractedTitle };
        const brief = mergeLearnDraftBrief(replanned, extractedBrief, "extracted");
        const learnerTitled = brief.learnerFields?.includes("title") === true;
        const title = learnerTitled ? (draft.title ?? extractedTitle) : extractedTitle;
        const { title: _previousTitle, unsentTopic: _sent, ...untitled } = draft;
        const next = { brief, wizard, topic: input.topic, title };
        // Opening a failed draft plans it again by itself, which is no change of plan.
        const previousTopic = draft.topic ?? draft.brief?.goal;
        return yield* previousTopic !== undefined && isSameLearnTopic(previousTopic, input.topic)
          ? save(untitled, next)
          : saveAndGiveUp(untitled, next);
      }),
    );
  });

  /** A legacy chat-planned draft's learner messages, which its brief summary still carries. */
  const recentLearnerMessages = Effect.fnUntraced(function* (
    planningThreadId: ThreadId | undefined,
  ) {
    if (planningThreadId === undefined) return [];
    const records = yield* projections
      .getThreadRecords(planningThreadId, ["messages"])
      .pipe(Effect.option);
    if (Option.isNone(records)) return [];
    return records.value.messages
      .filter((message) => message.role === "user")
      .map((message) => replaceComposerContextReferences(message.text, () => "").trim())
      .filter((text) => text.length > 0);
  });

  /** A coding agent that is on, installed, signed in, and allowed in the course project. */
  const usableAgent = Effect.fnUntraced(function* (
    settings: ServerSettingsValue,
    instanceId: ProviderInstanceId,
    projectId: ProjectId | null = null,
  ) {
    const instance = yield* providers.getInstance(instanceId);
    if (instance === undefined || !instance.enabled) return undefined;
    if (!resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)) return undefined;
    const snapshot = yield* instance.snapshot.getSnapshot;
    const usable =
      snapshot.enabled &&
      snapshot.installed &&
      snapshot.auth.status !== "unauthenticated" &&
      snapshot.status !== "error" &&
      isProviderAvailable(snapshot);
    return usable ? { instance, snapshot } : undefined;
  });

  /**
   * The settings' default agent when it can run, else the first agent that can. Never the text
   * generation model: that may be an API-only text generator, which cannot author a course.
   */
  const defaultAgentSelection = Effect.fnUntraced(function* (
    settings: ServerSettingsValue | undefined,
  ) {
    if (settings === undefined) return undefined;
    const preferred = settings.defaultModelSelection;
    if (preferred != null && (yield* usableAgent(settings, preferred.instanceId)) !== undefined) {
      return preferred;
    }
    for (const instance of yield* providers.listInstances) {
      const usable = yield* usableAgent(settings, instance.instanceId);
      if (usable === undefined) continue;
      const models = usable.snapshot.models.map((model) => model.slug);
      const driverDefault = DEFAULT_MODEL_BY_PROVIDER[instance.driverKind];
      const model =
        driverDefault !== undefined && (models.length === 0 || models.includes(driverDefault))
          ? driverDefault
          : models[0];
      if (model !== undefined) {
        return { instanceId: instance.instanceId, model } satisfies ModelSelection;
      }
    }
    return undefined;
  });

  /**
   * The model and mode a course is written with: the request's, the draft's saved agent (if still
   * usable), a legacy chat's, or the default agent.
   */
  const authoringRuntime = Effect.fnUntraced(function* (
    draft: LearnDraft,
    requested: LearnGenerateDraftInput["modelSelection"],
  ) {
    const planning =
      draft.planningThreadId === undefined
        ? null
        : yield* projections
            .findThread(draft.planningThreadId)
            .pipe(Effect.orElseSucceed(() => null));
    const settings = Option.getOrUndefined(yield* serverSettings.getSettings.pipe(Effect.option));
    const projectId = draft.destination?.projectId ?? null;
    const savedSelection =
      requested === undefined &&
      draft.modelSelection !== undefined &&
      settings !== undefined &&
      (yield* usableAgent(settings, draft.modelSelection.instanceId, projectId)) !== undefined
        ? draft.modelSelection
        : undefined;
    const modelSelection =
      requested ??
      savedSelection ??
      planning?.modelSelection ??
      (yield* defaultAgentSelection(settings));
    return {
      modelSelection:
        draft.lastAttempt &&
        modelSelection &&
        modelSelection !== savedSelection &&
        (!settings || !(yield* usableAgent(settings, modelSelection.instanceId, projectId)))
          ? undefined
          : modelSelection,
      runtimeMode: planning?.runtimeMode ?? settings?.defaultRuntimeMode,
    };
  });

  /** Pins the course's identity in its folder; the destination keeps the folder's real path. */
  const pinIdentity = Effect.fnUntraced(function* (
    destination: LearnDraftDestination,
    createdAt: string,
  ) {
    const workspace = yield* overlay.resolveWorkspace(destination.workspaceRoot);
    yield* overlay.writeIdentity(workspace, {
      version: 2,
      courseId: destination.courseId,
      courseUid: destination.courseUid,
      createdAt,
    });
    return { ...destination, workspaceRoot: workspace.root };
  });

  const registerDestination = Effect.fnUntraced(function* (input: {
    readonly destination: LearnDraftDestination;
    readonly draft: LearnDraft;
    readonly title: string;
    readonly authoringThreadId: ThreadId;
    readonly at: string;
  }) {
    const { destination } = input;
    yield* registry.modify((entries) => {
      const existing = entries.find((entry) => entry.courseUid === destination.courseUid);
      const entry: LearnRegistryRepository.LearnRegistryEntry = {
        ...(existing ?? { edition: 1, authoringThreadIds: [], createdAt: input.at }),
        courseUid: destination.courseUid,
        courseId: destination.courseId,
        workspaceRoot: destination.workspaceRoot,
        projectId: destination.projectId,
        title: input.title,
        planningThreadId: input.draft.planningThreadId,
        authoringThreadIds: [
          ...(existing?.authoringThreadIds ?? []).filter((id) => id !== input.authoringThreadId),
          input.authoringThreadId,
        ],
        updatedAt: input.at,
      };
      return Effect.succeed({
        next: [...entries.filter((item) => item !== existing), entry],
        result: entry,
      });
    });
  });

  const forgetAuthoringThread = (courseUid: string, threadId: ThreadId) =>
    registry.modify((entries) => {
      const found = entries.find((entry) => entry.courseUid === courseUid);
      if (found === undefined || !found.authoringThreadIds.includes(threadId)) {
        return Effect.succeed({ next: entries, result: undefined });
      }
      const updated = {
        ...found,
        authoringThreadIds: found.authoringThreadIds.filter((id) => id !== threadId),
      };
      return Effect.succeed({
        next: entries.map((entry) => (entry === found ? updated : entry)),
        result: undefined,
      });
    });

  /**
   * Whether the draft's folder still holds the course that this draft made there. The learner can
   * have moved it, or put another one there. Fails when nobody can say.
   */
  const ownsFolder = ({ courseUid, workspaceRoot }: LearnDraftDestination) =>
    learn.findCourseUid({ workspaceRoot }).pipe(
      Effect.map((found) => found.courseUid === courseUid),
      Effect.catchTags({
        LearnWorkspaceInvalidError: (error) =>
          error.reason === "not-found" ? Effect.succeed(false) : Effect.fail(error),
      }),
    );

  /** Forgets a course that the draft left behind, unless the learner moved it somewhere else. */
  const forgetCourse = ({ courseUid, workspaceRoot }: LearnDraftDestination) => {
    const key = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
    return registry.modify((entries) => {
      const next = entries.filter(
        (entry) =>
          entry.courseUid !== courseUid ||
          LearnRegistryRepository.learnRegistryPathKey(entry.workspaceRoot) !== key,
      );
      return Effect.succeed({
        next: next.length === entries.length ? entries : next,
        result: undefined,
      });
    });
  };

  // A retry reuses its folder, recreating a project that went missing. Otherwise it starts over.
  const claimDestination = Effect.fnUntraced(function* (
    draft: LearnDraft,
    title: string,
    attempt: LearnGenerationAttempt,
  ) {
    const previous = draft.destination;
    if (previous !== undefined && (yield* ownsFolder(previous))) {
      const project = yield* projects.getById(previous.projectId);
      if (Option.isSome(project)) return previous;
      const owner = yield* projects.getByWorkspaceRoot(previous.workspaceRoot);
      if (Option.isSome(owner)) return { ...previous, projectId: owner.value.id };
      const projectId = ProjectId.make(yield* uuid);
      yield* projects.create({
        commandId: CommandId.make(`learn-course-project:${attempt.attemptId}`),
        projectId,
        title,
        workspaceRoot: previous.workspaceRoot,
      });
      return { ...previous, projectId };
    }
    if (previous !== undefined) yield* forgetCourse(previous);
    const created = yield* folders.createLearnCourse({ title });
    const taken = new Set((yield* registry.list).map((entry) => entry.courseId));
    return yield* pinIdentity(
      {
        courseUid: yield* uuid,
        courseId: uniqueCourseId(
          deriveLearnCourseId({ workspaceRoot: created.workspaceRoot }),
          taken,
        ),
        projectId: created.projectId,
        workspaceRoot: created.workspaceRoot,
      },
      attempt.startedAt,
    );
  });

  const launchFailureReason = (cause: unknown): LearnGenerationFailureReason =>
    typeof cause === "object" &&
    cause !== null &&
    "_tag" in cause &&
    cause._tag === "ThreadManagementProviderInstanceDisabledError"
      ? "provider_unavailable"
      : "failed";

  /** Why a run in an authoring chat failed, from the error it reported. */
  const runFailure = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunId: run.id,
      turnItemTypes: ["error"],
    });
    const failure = latestRootProviderFailure(run, turnItems);
    if (failure === null) return { outcome: "failed", failureReason: "failed" } as const;
    const { message } = failure;
    if (failure.class === "usage_limit") {
      return {
        outcome: "interrupted",
        failureReason: "provider_unavailable",
        message,
        isPaused: true,
      } as const;
    }
    const failureReason: LearnGenerationFailureReason =
      failure.class === "permission_error"
        ? "auth_required"
        : /time(?:d)?[ -]?out/i.test(message)
          ? "timeout"
          : failure.class === "transport_error"
            ? "provider_unavailable"
            : "failed";
    return { outcome: "failed", failureReason, message } as const;
  });

  interface AttemptEnd {
    readonly outcome: NonNullable<LearnGenerationAttempt["outcome"]>;
    readonly failureReason?: LearnGenerationFailureReason | undefined;
    readonly message?: string;
    readonly isPaused?: boolean;
  }

  /** The attempt as it was when it began, without what a former end left. */
  const runningAttempt = ({
    endedAt: _endedAt,
    outcome: _outcome,
    failureReason: _failureReason,
    message: _message,
    pausedAt: _pausedAt,
    ...attempt
  }: LearnGenerationAttempt): LearnGenerationAttempt => attempt;

  const endAttempt = Effect.fnUntraced(function* (draft: LearnDraft, end: AttemptEnd) {
    const phase = end.outcome === "succeeded" ? "ready" : "drafting";
    if (draft.lastAttempt === undefined) return yield* save(draft, { phase: "drafting" });
    const at = yield* nowIso;
    return yield* save(draft, {
      phase,
      lastAttempt: {
        ...runningAttempt(draft.lastAttempt),
        endedAt: at,
        outcome: end.outcome,
        ...(end.failureReason === undefined ? {} : { failureReason: end.failureReason }),
        ...(end.message === undefined
          ? {}
          : { message: clip(end.message, ATTEMPT_MESSAGE_MAX_CHARS) }),
        ...(end.isPaused === true ? { pausedAt: at } : {}),
      },
    });
  });

  /** What the draft says already is not written again: that would make the learner's edits stale. */
  const saysSameEnd = ({ lastAttempt, phase }: LearnDraft, end: AttemptEnd) =>
    phase === "drafting" &&
    lastAttempt?.outcome === end.outcome &&
    lastAttempt.failureReason === end.failureReason &&
    lastAttempt.message ===
      (end.message === undefined ? undefined : clip(end.message, ATTEMPT_MESSAGE_MAX_CHARS)) &&
    (lastAttempt.pausedAt !== undefined) === (end.isPaused === true);

  /** What a start needs, or the answer when the draft cannot start now. Changes nothing. */
  const checkGeneration = Effect.fnUntraced(function* (
    draft: LearnDraft,
    expectedRevision: number,
  ) {
    // A second click, tab or device gets the attempt that is already running.
    if (draft.phase !== "drafting") return { answer: written(draft) } as const;
    if (draft.archivedAt !== undefined) {
      return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "not-editable" });
    }
    if (draft.revision !== expectedRevision) return { answer: stale(draft) } as const;
    // Only a draft planned before the interview brief writes its proposal, so only it waits.
    const writesProposal = isLearnProposalDraft(draft);
    if (writesProposal && draft.pendingAssistantProposal !== undefined) {
      return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "pending-proposal" });
    }
    const spec = buildCourseSpecFromBrief({
      draft,
      recentLearnerMessages: yield* recentLearnerMessages(draft.planningThreadId),
    });
    if (spec === null || draft.unsentTopic !== undefined) {
      return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "no-proposal" });
    }
    return { spec, writesProposal } as const;
  });

  /** Snapshot under the draft lock so a concurrent replacement cannot be mistaken for an old chat. */
  const authoringChats = Effect.fnUntraced(function* (draft: LearnDraft) {
    const ids = new Set<ThreadId>();
    if (draft.lastAttempt) ids.add(draft.lastAttempt.threadId);
    if (draft.destination) {
      const course = (yield* registry.list).find(
        (entry) => entry.courseUid === draft.destination?.courseUid,
      );
      for (const id of course?.authoringThreadIds ?? []) ids.add(id);
    }
    return ids;
  });

  const requireClosed = Effect.fnUntraced(function* (draftId: string, ids: ReadonlySet<ThreadId>) {
    for (const threadId of ids) {
      if (!(yield* chats.close(threadId))) {
        return yield* new LearnDraftConflictError({ draftId, reason: "tutor-stopping" });
      }
    }
  });

  const generateDraft: LearnDraftService["Service"]["generateDraft"] = Effect.fn(
    "LearnDraftService.generateDraft",
  )(function* (input) {
    // A click that is refused must not close a paused chat, so everything is checked first.
    const checked = yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId);
        const check = yield* checkGeneration(draft, input.expectedRevision);
        if (check.answer !== undefined) return { answer: check.answer };
        const old = draft.lastAttempt;
        const ids = yield* authoringChats(draft);
        if (old === undefined || old.closedAt !== undefined) return { draft, ids };
        const { modelSelection } = yield* authoringRuntime(draft, input.modelSelection);
        if (modelSelection === undefined) {
          return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "no-tutor" });
        }
        return { draft: yield* saveAndGiveUp(draft), ids };
      }),
    );
    if (checked.answer !== undefined) return checked.answer;
    // Without the lock, because an old tutor can take a while to stop.
    yield* requireClosed(input.draftId, checked.ids);
    // Once `generating` is saved, its outcome is recorded even if the request is interrupted.
    return yield* drafts.withLock(input.draftId)(
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const draft = yield* requireDraft(input.draftId);
          const check = yield* checkGeneration(draft, checked.draft.revision);
          if (check.answer !== undefined) return check.answer;
          const { spec, writesProposal } = check;
          const courseTitle = clip(
            (writesProposal ? draft.proposal?.title : undefined) ??
              draft.brief?.title ??
              draft.title ??
              spec.topic,
            120,
          );
          const startedAt = yield* nowIso;
          const attemptId = yield* uuid;
          const attempt: LearnGenerationAttempt = {
            attemptId,
            attemptNumber: (draft.lastAttempt?.attemptNumber ?? 0) + 1,
            revision: draft.revision + 1,
            threadId: ThreadId.make(yield* uuid),
            commandId: CommandId.make(`learn-generate:${attemptId}`),
            startedAt,
          };
          // Persisted before any side effect, so a restart or a second call finds this attempt.
          const generating = yield* save(draft, {
            phase: "generating",
            lastAttempt: attempt,
            frozenPlanningSummary: clip(spec.diagnosticSummary ?? "", PLANNING_SUMMARY_MAX_CHARS),
          });

          const launched = yield* Effect.exit(
            restore(
              Effect.gen(function* () {
                const runtime = yield* authoringRuntime(draft, input.modelSelection);
                const modelSelection = runtime.modelSelection;
                if (modelSelection === undefined) {
                  return { failureReason: "provider_unavailable" as const };
                }
                const destination = yield* claimDestination(generating, courseTitle, attempt);
                const withDestination = yield* save(generating, { destination, modelSelection });
                yield* materials.claimForCourse(withDestination, destination.courseUid);
                yield* registerDestination({
                  destination,
                  draft: withDestination,
                  title: courseTitle,
                  authoringThreadId: attempt.threadId,
                  at: startedAt,
                });
                const turn = buildGenerateCourseTurn({
                  ...spec,
                  workspaceRoot: destination.workspaceRoot,
                  briefId: attemptId,
                  isRetry: draft.destination !== undefined,
                  hasMaterial: learnMaterialKey(draft) !== undefined,
                });
                yield* threadLaunch.launch({
                  commandId: attempt.commandId,
                  threadId: attempt.threadId,
                  projectId: destination.projectId,
                  title: clip(`Create course: ${courseTitle}`, 200),
                  titleRenamed: true,
                  courseCreation: true,
                  modelSelection,
                  runtimeMode: runtime.runtimeMode ?? DEFAULT_RUNTIME_MODE,
                  interactionMode: "default",
                  workspaceStrategy: { type: "root" },
                  initialMessage: {
                    text: `${turn.prompt}\n\n${formatComposerContextReference(turn.brief)}`,
                    attachments: [],
                    context: { version: 1, records: [turn.brief] },
                  },
                  createdBy: "user",
                  creationSource: "server",
                });
                yield* chats.setInUse(attempt.threadId, true);
                return { draft: withDestination };
              }),
            ),
          );
          if (Exit.isSuccess(launched) && "draft" in launched.value) {
            return written(launched.value.draft);
          }
          const current = (yield* drafts.get(draft.id)) ?? generating;
          if (Exit.isSuccess(launched)) {
            return written(
              yield* endAttempt(current, {
                outcome: "launch-failed",
                failureReason: launched.value.failureReason,
                message: "No tutor is connected to write this course.",
              }),
            );
          }
          // The course records only authoring threads that exist.
          const claimed = current.destination;
          if (claimed !== undefined) {
            const thread = yield* projections
              .findThread(attempt.threadId)
              .pipe(Effect.orElseSucceed(() => null));
            if (thread === null) {
              yield* forgetAuthoringThread(claimed.courseUid, attempt.threadId).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("learn draft could not forget an unlaunched thread", {
                    draftId: draft.id,
                    cause,
                  }),
                ),
              );
            }
          }
          if (Cause.hasInterruptsOnly(launched.cause)) {
            return written(yield* endAttempt(current, { outcome: "interrupted" }));
          }
          yield* Effect.logWarning("learn course generation could not start", {
            draftId: draft.id,
            cause: launched.cause,
          });
          const error = Cause.findErrorOption(launched.cause);
          return written(
            yield* endAttempt(current, {
              outcome: "launch-failed",
              failureReason: launchFailureReason(Option.getOrUndefined(error)),
              ...(Option.isSome(error) && isMaterialError(error.value)
                ? { message: error.value.message }
                : {}),
            }),
          );
        }),
      ),
    );
  });

  /** Files that stay behind here are deleted at the next start. */
  const removeDraftFiles = (draftId: string) =>
    materials
      .removeOwner({ _tag: "Draft", draftId })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn draft could not remove its files", { draftId, cause }),
        ),
      );

  /** How an attempt whose latest run is over ended. A course counts only when it loads. */
  const attemptEnd = Effect.fnUntraced(function* (
    draft: LearnDraft,
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) {
    if (run.status === "interrupted" || run.status === "cancelled") {
      return { outcome: "interrupted" } as const;
    }
    if (run.status !== "completed" || draft.destination === undefined) {
      return yield* runFailure(threadId, run).pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
        ),
      );
    }
    const { courseUid, workspaceRoot } = draft.destination;
    const tree = yield* learn
      .getTree({ workspaceRoot, showsResultsIssue: true })
      .pipe(Effect.option);
    if (Option.isNone(tree) || tree.value.courseUid !== courseUid) {
      return {
        outcome: "failed",
        failureReason: "invalid_course",
        message: Option.isNone(tree)
          ? "The tutor finished, but the course it wrote does not load."
          : "The tutor finished, but its folder holds another course now.",
      } as const;
    }
    return { outcome: "succeeded", course: { courseUid, title: tree.value.title } } as const;
  });

  /** The draft becomes a course of its own, with the draft's place on the shelf. */
  const finishCourse = Effect.fnUntraced(function* (
    draft: LearnDraft,
    threadId: ThreadId,
    { courseUid, title }: { readonly courseUid: string; readonly title: string },
  ) {
    const at = yield* nowIso;
    yield* registry.modify((entries) =>
      Effect.succeed({
        next: entries.map((entry) =>
          entry.courseUid === courseUid ? { ...entry, title, updatedAt: at } : entry,
        ),
        result: undefined,
      }),
    );
    yield* chats.setInUse(threadId, false);
    yield* endAttempt(draft, { outcome: "succeeded" });
    // The course has its own copy since the attempt began.
    yield* removeDraftFiles(draft.id);
    // The ready course inherits its draft's pin and shelf order, never failing the settle.
    yield* shelf.replaceKey(draft.id, courseUid).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("learn draft could not hand off its shelf slot to its course", {
              draftId: draft.id,
              courseUid,
              cause,
            }),
      ),
    );
  });

  /** Decides from what the chat says now, never from an event. The caller holds the lock. */
  const followChat = Effect.fnUntraced(function* (draft: LearnDraft, threadId: ThreadId) {
    const chat = yield* chats
      .read(threadId)
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "read", path: threadId, cause }),
        ),
      );
    switch (chat._tag) {
      case "Waiting": {
        // A provider limit blocks the queue until Resume, even without queueHeld.
        if (chat.run?.status !== "failed") return;
        const end = yield* attemptEnd(draft, threadId, chat.run);
        if ("isPaused" in end && end.isPaused && !saysSameEnd(draft, end))
          yield* endAttempt(draft, end);
        return;
      }
      case "Working":
        if (draft.phase === "generating" || draft.lastAttempt === undefined) return;
        yield* save(draft, {
          phase: "generating",
          lastAttempt: runningAttempt(draft.lastAttempt),
        });
        return;
      case "Gone":
        if (isLearnDraftPaused(draft)) yield* saveAndGiveUp(draft, {}, { stopped: true });
        else if (draft.phase === "generating") yield* endAttempt(draft, { outcome: "interrupted" });
        return;
      case "Ended": {
        if (chat.run === null) {
          if (draft.phase === "generating") yield* endAttempt(draft, { outcome: "interrupted" });
          return;
        }
        const end = yield* attemptEnd(draft, threadId, chat.run);
        if (end.outcome === "succeeded") return yield* finishCourse(draft, threadId, end.course);
        if (!saysSameEnd(draft, end)) yield* endAttempt(draft, end);
      }
    }
  });

  const follow: LearnDraftService["Service"]["follow"] = Effect.fn("LearnDraftService.follow")(
    function* (threadId) {
      const all = yield* drafts.list;
      const found = all.find((draft) => draft.lastAttempt?.threadId === threadId);
      if (found === undefined) {
        // The chat of an earlier attempt, which was closed before the next one began.
        const unfinishedUids = new Set(
          all.flatMap((draft) =>
            draft.phase === "ready" || draft.destination === undefined
              ? []
              : [draft.destination.courseUid],
          ),
        );
        if (unfinishedUids.size === 0) return;
        const wasClosed = (yield* registry.list).some(
          (entry) =>
            unfinishedUids.has(entry.courseUid) && entry.authoringThreadIds.includes(threadId),
        );
        if (wasClosed) yield* chats.finishClosing(threadId);
        return;
      }
      yield* drafts.withLock(found.id)(
        Effect.gen(function* () {
          const draft = yield* drafts.get(found.id);
          if (draft?.lastAttempt?.threadId !== threadId)
            return yield* chats.finishClosing(threadId);
          if (draft.phase === "ready") return;
          if (draft.lastAttempt.closedAt !== undefined) return yield* chats.finishClosing(threadId);
          if (draft.archivedAt === undefined) yield* followChat(draft, threadId);
        }),
      );
    },
  );

  const setDraftArchived: LearnDraftService["Service"]["setDraftArchived"] = Effect.fn(
    "LearnDraftService.setDraftArchived",
  )(function* (input) {
    const saved = yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId);
        if ((draft.archivedAt !== undefined) === input.archived) return draft;
        if (input.archived) {
          const next = { archivedAt: yield* nowIso };
          return yield* LearnChats.isAttemptOpen(draft)
            ? saveAndGiveUp(draft, next, { stopped: true })
            : save(draft, next);
        }
        const { archivedAt: _restored, ...kept } = draft;
        return yield* save(kept, {});
      }),
    );
    if (input.archived || saved.lastAttempt === undefined) return saved;
    // An archived draft is not followed, and its chat may have gone on meanwhile.
    yield* follow(saved.lastAttempt.threadId);
    return (yield* drafts.get(saved.id)) ?? saved;
  });

  const stopGeneration: LearnDraftService["Service"]["stopGeneration"] = Effect.fn(
    "LearnDraftService.stopGeneration",
  )(function* (input) {
    // The tutor may have finished just now, and then there is a course and nothing to stop.
    const { lastAttempt } = yield* requireDraft(input.draftId);
    if (lastAttempt?.attemptId === input.attemptId) yield* follow(lastAttempt.threadId);
    return yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* requireDraft(input.draftId);
        if (draft.lastAttempt?.attemptId !== input.attemptId || !LearnChats.isAttemptOpen(draft))
          return draft;
        return yield* saveAndGiveUp(draft, {}, { stopped: true });
      }),
    );
  });

  /**
   * Each step runs on its own, so a project already gone still frees the folder and the registry.
   * A folder is removed only inside Learn's courses folder, and only while it holds what this draft
   * began and no course loads there. What nobody can read counts as a course.
   */
  const removePartialCourse = Effect.fnUntraced(function* (
    draftId: string,
    destination: LearnDraftDestination,
  ) {
    const { workspaceRoot } = destination;
    const folder = yield* Effect.gen(function* () {
      if (!(yield* fileSystem.exists(workspaceRoot))) return "gone";
      if (!(yield* ownsFolder(destination))) return "other-course";
      return yield* learn.getTree({ workspaceRoot, showsResultsIssue: true }).pipe(
        Effect.as("in-use" as const),
        Effect.catchTags({
          LearnCourseNotFoundError: () => Effect.succeed("unfinished" as const),
          LearnCourseMapError: () => Effect.succeed("unfinished" as const),
        }),
      );
    }).pipe(
      Effect.catch((cause) =>
        Effect.as(
          Effect.logWarning("learn draft cleanup could not read a folder", { draftId, cause }),
          "in-use" as const,
        ),
      ),
    );
    if (folder === "other-course") {
      yield* forgetCourse(destination).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn draft cleanup could not forget its course", { draftId, cause }),
        ),
      );
    }
    if (folder !== "gone" && folder !== "unfinished") {
      yield* Effect.logWarning("learn draft cleanup kept a folder with a course", {
        draftId,
        workspaceRoot,
        folder,
      });
      return;
    }
    yield* removeLearnCourseStorage({
      courseUid: destination.courseUid,
      workspaceRoot: destination.workspaceRoot,
      projectId: destination.projectId,
      commandId: CommandId.make(`learn-draft-delete:${draftId}`),
      prepareFolder: Effect.as(learn.keepResults({ workspaceRoot }), "remove" as const),
      afterFolderRemoved: materials.removeOwner({
        _tag: "Course",
        courseUid: destination.courseUid,
      }),
      mode: "best-effort",
      logLabel: "learn draft cleanup",
      logContext: { draftId },
    }).pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ProjectService.ProjectService, projects),
      Effect.provideService(LearnRegistryRepository.LearnRegistryRepository, registry),
      // best-effort mode logs warnings instead of failing, so no error escapes here.
      Effect.catch((cause) =>
        Effect.logWarning("learn draft cleanup failed unexpectedly", { draftId, cause }),
      ),
    );
  });

  const removeDraft = Effect.fnUntraced(function* (
    draft: LearnDraft,
    input: LearnDeleteDraftInput,
  ) {
    const destination = draft.destination;
    // A ready course is the learner's course now; deleting its draft never touches it.
    if (
      input.removePartialFolder === true &&
      destination !== undefined &&
      draft.phase !== "ready"
    ) {
      yield* removePartialCourse(draft.id, destination);
    }
    yield* drafts.remove(draft.id);
    yield* removeDraftFiles(draft.id);
    latestWizardPlan.delete(draft.id);
    yield* shelf.removeKey(draft.id).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("learn draft delete could not remove shelf key", {
          draftId: draft.id,
          cause,
        }),
      ),
    );
  });

  const deleteDraft: LearnDraftService["Service"]["deleteDraft"] = Effect.fn(
    "LearnDraftService.deleteDraft",
  )(function* (input) {
    // Its authoring run is still writing into the folder.
    const refuseWhileWriting = (draft: LearnDraft) =>
      draft.phase === "generating"
        ? Effect.fail(new LearnDraftConflictError({ draftId: draft.id, reason: "not-editable" }))
        : Effect.void;
    const closing = yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* drafts.get(input.draftId);
        if (draft === undefined) return;
        yield* refuseWhileWriting(draft);
        if (input.onlyIfEmpty === true) {
          if (draft.topic !== undefined || draft.brief?.goal !== undefined || draft.proposal)
            return;
          if (learnDraftMaterials(draft).length > 0) {
            const { topicText, unsentTopic, ...kept } = draft;
            if (unsentTopic !== undefined || topicText !== undefined) yield* save(kept, {});
            return;
          }
        }
        const attempt = draft.phase === "ready" ? undefined : draft.lastAttempt;
        if (attempt === undefined) return yield* removeDraft(draft, input);
        if (attempt.closedAt === undefined) yield* saveAndGiveUp(draft);
        return { threadId: attempt.threadId, ids: yield* authoringChats(draft) };
      }),
    );
    if (closing === undefined) return;
    yield* requireClosed(input.draftId, closing.ids);
    yield* drafts.withLock(input.draftId)(
      Effect.gen(function* () {
        const draft = yield* drafts.get(input.draftId);
        if (draft === undefined) return;
        yield* refuseWhileWriting(draft);
        // Another window may have started the next attempt while the old chat was closed.
        if (draft.lastAttempt?.threadId !== closing.threadId) {
          return yield* new LearnDraftConflictError({
            draftId: draft.id,
            reason: "tutor-stopping",
          });
        }
        yield* removeDraft(draft, input);
      }),
    );
  });

  /** One draft that cannot be followed must not hold up the others. */
  const reconcileDraft = Effect.fnUntraced(
    function* ({ id, lastAttempt }: LearnDraft) {
      if (lastAttempt !== undefined) yield* follow(lastAttempt.threadId);
      const saved = yield* drafts.withLock(id)(
        Effect.gen(function* () {
          const draft = yield* drafts.get(id);
          if (draft?.phase !== "generating") return draft;
          if (draft.lastAttempt === undefined) {
            return yield* endAttempt(draft, { outcome: "interrupted" });
          }
          // An older Heurel archived a course that was being made and left it so.
          if (draft.lastAttempt.closedAt !== undefined) {
            return yield* save(draft, {
              phase: "drafting",
              lastAttempt: {
                ...draft.lastAttempt,
                endedAt: draft.lastAttempt.closedAt,
                outcome: "interrupted",
                stopped: true,
              },
            });
          }
          return draft.archivedAt === undefined
            ? draft
            : yield* saveAndGiveUp(draft, {}, { stopped: true });
        }),
      );
      const attempt = saved?.phase === "ready" ? undefined : saved?.lastAttempt;
      if (attempt !== undefined && attempt.closedAt === undefined) {
        yield* chats.setInUse(attempt.threadId, true);
      }
    },
    (effect, draft) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn could not follow a course draft's chat", {
            draftId: draft.id,
            cause,
          }),
        ),
      ),
  );

  const reconcileOnStart: LearnDraftService["Service"]["reconcileOnStart"] = Effect.gen(
    function* () {
      yield* materials.sweepDrafts;
      const unfinished = (yield* drafts.list).filter((draft) => draft.phase !== "ready");
      const current = new Map(
        unfinished.flatMap((draft) =>
          draft.destination
            ? [[draft.destination.courseUid, draft.lastAttempt?.threadId] as const]
            : [],
        ),
      );
      if (current.size > 0) {
        for (const course of yield* registry.list) {
          if (!current.has(course.courseUid)) continue;
          for (const threadId of course.authoringThreadIds) {
            if (threadId !== current.get(course.courseUid)) yield* follow(threadId);
          }
        }
      }
      yield* Effect.forEach(unfinished, reconcileDraft, { discard: true });
    },
  ).pipe(Effect.withSpan("LearnDraftService.reconcileOnStart"));

  return LearnDraftService.of({
    list: drafts.list,
    get,
    stream: drafts.stream,
    ensureDraft,
    updateDraft,
    planDraftWizard,
    generateDraft,
    setDraftArchived,
    stopGeneration,
    deleteDraft,
    follow,
    reconcileOnStart,
  });
});

export const layer = Layer.effect(LearnDraftService, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnChats.layer,
      LearnDraftRepository.layer,
      LearnRegistryRepository.layer,
      LearnShelfRepository.layer,
      LearnOverlayService.layer,
      LearnMaterialService.layer,
    ),
  ),
);
