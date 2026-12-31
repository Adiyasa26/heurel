import {
  canGenerateLearnDraft,
  generateLearnDraft,
  learnDraftStatus,
} from "@heurel/client-runtime/state/learn";
import { isLearnDraftEditable } from "@heurel/shared/learnPlanning";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { learnDraftMaterials, learnMaterialKey } from "@heurel/shared/learnMaterials";
import { learnPlanMatches, learnTopicSourceIds } from "@heurel/client-runtime/learn-topic-text";
import type { uploadLearnFile } from "~/lib/learnCheckUpload";
import { ComposerEffortColumn, describeComposerEffort } from "../chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "../chat/TraitsPicker";
import type {
  LearnDraft,
  LearnDraftWizardStep,
  LearnDraftWizardTool,
  LearnUpdateDraftInput,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import type { LearnLibraryPermissions, LearnLibraryRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { LearnPageReader } from "./useLearnLibrary";
import { LearnCourseGeneration } from "./LearnCourseGeneration";
import { LearnWizardDesk } from "./LearnWizardDesk";
import { createUnsentTopicSaver } from "./learnUnsentTopic";
import { useLearnAgent } from "./useLearnAgent";
import { learnRequestError } from "./useLearnLibrary";

export type WizardStep =
  | { kind: "topic" | "depth-pace" | "tool-familiarity" | "tool-installed" | "ready" }
  | { kind: "choice-cards"; question: LearnDraftWizardStep }
  | { kind: "tool-pick"; question: LearnDraftWizardTool };

export type WizardPatch = Pick<
  LearnUpdateDraftInput,
  "topic" | "topicText" | "brief" | "wizardAnswers" | "modelSelection"
>;

interface Props {
  environmentId: EnvironmentId;
  /** The id a draft made here gets. */
  draftId: string;
  draft: LearnDraft | null;
  starter?: string | undefined;
  materialUpload: typeof uploadLearnFile | null;
  pageReader: LearnPageReader | null;
  actions: Pick<
    LearnLibraryRpcClient,
    | "ensureDraft"
    | "updateDraft"
    | "deleteDraft"
    | "planDraftWizard"
    | "generateDraft"
    | "stopGeneration"
    | "addMaterial"
    | "removeMaterial"
    | "allowMaterial"
    | "listMaterials"
    | "getDraft"
  >;
  permissions: Pick<
    LearnLibraryPermissions,
    | "canEnsureDraft"
    | "canUpdateDraft"
    | "canPlanDraftWizard"
    | "canGenerateDraft"
    | "canStopGeneration"
    | "canChangeMaterial"
  >;
  background: boolean;
  onCreated: (draft: LearnDraft) => void;
}

function courseSteps(draft: LearnDraft | null, topic: string, planning: boolean) {
  const steps: WizardStep[] = [{ kind: "topic" }];
  const brief = draft?.brief;
  const wizard = draft && learnPlanMatches(draft, topic) ? draft.wizard : undefined;
  // Every later step comes from the plan, so the topic stands alone until the tutor has read it.
  if (!wizard && (planning || !draft)) return { steps, resume: 0 };
  steps.push({ kind: "depth-pace" });
  for (const question of wizard?.steps ?? []) steps.push({ kind: "choice-cards", question });
  if (wizard?.tool) steps.push({ kind: "tool-pick", question: wizard.tool });
  if (brief?.tool) steps.push({ kind: "tool-familiarity" }, { kind: "tool-installed" });
  steps.push({ kind: "ready" });
  if (!wizard) return { steps, resume: steps.length - 1 };
  const resume = steps.findIndex((step) => {
    switch (step.kind) {
      case "topic":
        return !topic;
      case "depth-pace":
        return !brief?.depth || !brief.weeklyHours;
      case "choice-cards":
        return !brief?.answers?.some(
          (item) =>
            item.questionId === step.question.stepId && item.question === step.question.question,
        );
      case "tool-pick":
        return !brief?.tool && !brief?.ready;
      case "tool-familiarity":
        return !brief?.toolFamiliarity;
      case "tool-installed":
        return brief?.toolInstalled === undefined;
      default:
        return true;
    }
  });
  return { steps, resume };
}

// A route remount can ask for the same plan while the server is still preparing it.
const plans = new Map<
  string,
  { topic: string; result: ReturnType<LearnLibraryRpcClient["planDraftWizard"]> }
>();
function planOnce(
  key: string,
  topic: string,
  request: () => ReturnType<LearnLibraryRpcClient["planDraftWizard"]>,
) {
  const pending = plans.get(key);
  if (pending?.topic === topic) return pending.result;
  const result = request();
  plans.set(key, { topic, result });
  void result.then(() => {
    if (plans.get(key)?.result === result) plans.delete(key);
  });
  return result;
}

export function LearnCourseWizard({
  environmentId,
  draftId,
  draft: remote,
  starter,
  materialUpload,
  pageReader,
  actions,
  permissions,
  background,
  onCreated,
}: Props) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const serverConfigs = useServerConfigs();
  const supportsProfile =
    serverConfigs.get(environmentId)?.environment.capabilities.learnProfile === true;
  const supportsMaterial = materialUpload && permissions.canChangeMaterial;
  const [editing, setEditing] = useState(false);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const [written, setWritten] = useState<LearnDraft | null>(null);
  const draft = written && (!remote || written.revision > remote.revision) ? written : remote;
  const [model, setModel] = useState<ModelSelection>();
  const unsavedModel = useRef<ModelSelection | null>(null);
  const agentFor = useLearnAgent(environmentId);
  const projectId = draft?.destination?.projectId ?? null;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, projectId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(settings, providers);
  const selectable = (selection: ModelSelection | null | undefined) =>
    selection &&
    instanceEntries.some(
      (entry) => entry.instanceId === selection.instanceId && entry.enabled && entry.isAvailable,
    ) &&
    modelOptionsByInstance
      .get(selection.instanceId)
      ?.some((option) => option.slug === selection.model && !option.isUnavailable)
      ? selection
      : null;
  const modelSelection =
    selectable(model) ??
    selectable(draft?.modelSelection) ??
    selectable(settings.defaultModelSelection) ??
    selectable(resolveProjectDefaultProviderModelSelection(providers, settings, projectId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planFailed, setPlanFailed] = useState<string | null>(null);
  const [returned, setReturned] = useState<string | null>(null);
  const status = draft && learnDraftStatus(draft);
  const recovery =
    status === "paused" ||
    status === "failed" ||
    status === "interrupted" ||
    status === "stopped" ||
    status === "ready" ||
    status === "generating";
  const attempt = [draft?.phase, status, draft?.lastAttempt?.attemptId].join(":");
  // Only the attempt that the learner left stays left, also when it later comes back to this state.
  if (returned !== null && returned !== attempt) setReturned(null);
  const showStatus = recovery && returned !== attempt;
  const editable = !draft?.archivedAt && (!draft || isLearnDraftEditable(draft));
  const topic = (draft?.topic ?? draft?.brief?.goal ?? draft?.wizard?.topic ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  const sent = !!draft && status !== "unsent" && status !== "needs-plan";
  const canPlan = permissions.canPlanDraftWizard && permissions.canUpdateDraft && editable;
  const materialKey = draft && learnMaterialKey(draft);
  const planKey = JSON.stringify([topic, materialKey]);
  const needsPlan = canPlan && sent && topic && draft && !learnPlanMatches(draft, topic);
  const planId =
    !background &&
    !editing &&
    !busy &&
    !showStatus &&
    needsPlan &&
    planFailed !== planKey &&
    !learnDraftMaterials(draft).some((item) => item.needsConsent)
      ? draft.id
      : undefined;
  const { steps, resume } = courseSteps(sent ? draft : null, topic, canPlan);
  const [position, setPosition] = useState(() => resume);
  const index = Math.min(position, steps.length - 1);
  const step = steps[index]!;
  const remember = (next: LearnDraft) =>
    setWritten((previous) => (previous && previous.revision > next.revision ? previous : next));
  const rememberPlan = useEffectEvent(remember);
  const [saver] = useState(() =>
    createUnsentTopicSaver({
      draftId,
      draft: remote,
      actions,
      onSaved: (next, created) => {
        setError(null);
        if (created) onCreated(next);
        else remember(next);
      },
      onError: (code) => setError(learnRequestError(gt, { code })),
    }),
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- text typed just before leaving still has to reach the server
  useEffect(() => {
    saver.enter();
    return saver.leave;
  }, [saver]);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the draft subscription also advances revisions when material changes in another window
  useEffect(() => {
    if (draft) saver.observe(draft);
  }, [draft, saver]);
  const plan = useEffectEvent((draftId: string, goal: string) =>
    planOnce(JSON.stringify([environmentId, draftId]), planKey, () =>
      actions.planDraftWizard({ draftId, topic: goal }),
    ),
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- resume server planning after reload and ignore completions for an older topic
  useEffect(() => {
    if (!planId) return;
    let current = true;
    void plan(planId, topic).then((result) => {
      if (!current) return;
      if (
        result.ok &&
        result.data.wizard?.topic === topic &&
        result.data.wizard.materialKey === materialKey
      )
        rememberPlan(result.data);
      else setPlanFailed(planKey);
    });
    return () => {
      current = false;
    };
  }, [planId, topic, planKey, materialKey]);

  const move = (next: number) => {
    setError(null);
    setPosition(next);
  };
  const generate = async (target: LearnDraft, tutor?: typeof modelSelection) => {
    setBusy(true);
    setError(null);
    const result = await generateLearnDraft(actions, target, tutor ?? undefined);
    setBusy(false);
    if (!result.ok) {
      setError(learnRequestError(gt, result));
    } else if (result.data._tag === "Stale") {
      remember(result.data.current);
      setError(gt`Your course changed. Check the details and try again.`);
    } else {
      remember(result.data.draft);
      setReturned(null);
      if (tutor) setModel(undefined);
    }
  };
  const stop = async (target: LearnDraft) => {
    if (!target.lastAttempt) return;
    setBusy(true);
    setError(null);
    const result = await actions.stopGeneration({
      draftId: target.id,
      attemptId: target.lastAttempt.attemptId,
    });
    setBusy(false);
    if (result.ok) remember(result.data);
    else setError(learnRequestError(gt, result));
  };
  const canGenerate =
    !!draft && permissions.canGenerateDraft && canGenerateLearnDraft(draft) && !busy;
  if (draft && showStatus)
    return (
      <LearnCourseGeneration
        environmentId={environmentId}
        draft={draft}
        busy={busy}
        onRetry={canGenerate ? () => void generate(draft) : null}
        onChooseTutor={permissions.canGenerateDraft ? (tutor) => void generate(draft, tutor) : null}
        onStop={permissions.canStopGeneration ? () => void stop(draft) : null}
        onReturn={() => {
          setReturned(attempt);
          move(editable ? resume : steps.length - 1);
        }}
        error={error}
      />
    );

  const write = async (patch: WizardPatch, saved: LearnDraft | null) => {
    let base = saved;
    if (!base) {
      if (!patch.topic || !permissions.canEnsureDraft) return null;
      const result = await actions.ensureDraft({
        draftId,
        topic: patch.topic,
        ...(patch.topicText ? { topicText: patch.topicText } : {}),
        brief: { goal: patch.topic },
        ...(modelSelection ? { modelSelection } : {}),
      });
      if (!result.ok) {
        setError(learnRequestError(gt, result));
        return null;
      }
      base = result.data;
      onCreated(base);
      if (base.topic === patch.topic && base.topicText === patch.topicText) return base;
    }
    if (!editable || !permissions.canUpdateDraft) return null;
    const edit = patch.topic && modelSelection ? { ...patch, modelSelection } : patch;
    const { id } = base;
    const update = (expectedRevision: number) =>
      actions.updateDraft({ draftId: id, expectedRevision, ...edit });
    let result = await update(base.revision);
    if (result.ok && result.data._tag === "Stale") {
      const latest = result.data.current;
      remember(latest);
      if (
        latest.phase === "drafting" &&
        !latest.archivedAt &&
        (!patch.wizardAnswers ||
          (latest.wizard?.topic === base.wizard?.topic &&
            learnMaterialKey(latest) === learnMaterialKey(base))) &&
        (!patch.topic ||
          !supportsMaterial ||
          learnDraftMaterials(latest).every((item) =>
            learnTopicSourceIds(patch.topicText ?? "").has(item.sourceId),
          ))
      )
        result = await update(latest.revision);
    }
    if (!result.ok) {
      setError(learnRequestError(gt, result));
      return null;
    }
    if (result.data._tag === "Stale") {
      remember(result.data.current);
      setError(gt`Your course changed. Check the details and try again.`);
      return null;
    }
    remember(result.data.draft);
    return result.data.draft;
  };
  const save = async (patch: WizardPatch) => {
    if (busy) return false;
    setError(null);
    setBusy(true);
    const autosaved = await saver.hold();
    const saved = await write(
      patch,
      draft && (!autosaved || draft.revision > autosaved.revision) ? draft : autosaved,
    );
    saver.release(saved);
    setBusy(false);
    if (!saved) return false;
    if (patch.topic) setPlanFailed(null);
    else if (!patch.modelSelection) move(index + 1);
    return true;
  };
  const readOnly = !editable || !(draft ? permissions.canUpdateDraft : permissions.canEnsureDraft);
  const choose = async (next: ModelSelection) => {
    setModel(next);
    unsavedModel.current = next;
    if (!draft || busy) return;
    // The picker stays open while the first choice is being saved, so another can follow it.
    while (unsavedModel.current) {
      const modelSelection: ModelSelection = unsavedModel.current;
      unsavedModel.current = null;
      if (await save({ modelSelection })) continue;
      unsavedModel.current = null;
      setModel(undefined);
    }
  };
  const selected = providers.find((provider) => provider.instanceId === modelSelection?.instanceId);
  const shownTraits: TraitsSelectionInput | null =
    selected && modelSelection
      ? {
          provider: selected.driver,
          instanceId: selected.instanceId,
          models: selected.models,
          model: modelSelection.model,
          modelOptions: modelSelection.options,
          allowPromptInjectedEffort: false,
          onModelOptionsChange: () => {},
        }
      : null;
  const traits: TraitsSelectionInput | null = shownTraits && {
    ...shownTraits,
    onModelOptionsChange: (options) =>
      void choose({
        instanceId: shownTraits.instanceId!,
        model: shownTraits.model!,
        ...(options ? { options } : {}),
      }),
  };
  // Drawing the label must not touch `choose`, which reads a ref.
  const effort = describeComposerEffort(shownTraits, "label", "sm", messages);
  const picker = modelSelection && (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={modelSelection.instanceId}
      model={modelSelection.model}
      lockedProvider={null}
      instanceEntries={instanceEntries}
      modelOptionsByInstance={modelOptionsByInstance}
      popupAlign="end"
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortColumn={<ComposerEffortColumn traits={traits} />}
      onInstanceModelChange={(instanceId, model) => {
        if (instanceId !== modelSelection.instanceId || model !== modelSelection.model)
          void choose({ instanceId, model });
      }}
      disabled={busy || readOnly || !!planId}
    />
  );
  return (
    <LearnWizardDesk
      // The box keeps its text as references or as plain words, so it starts over between the two.
      key={JSON.stringify([
        step.kind === "choice-cards" ? step.question.stepId : step.kind,
        !!supportsMaterial,
      ])}
      seed={draftId}
      editing={editing}
      setEditing={setEditing}
      material={
        supportsMaterial
          ? {
              environmentId,
              draftId,
              actions,
              upload: materialUpload,
              pageReader,
              ensure: () => saver.ensure(modelSelection),
              track: saver.track,
              remember: (next) => {
                saver.observe(next);
                remember(next);
              },
            }
          : null
      }
      draft={draft}
      topic={topic || draft?.unsentTopic || starter || ""}
      sent={sent}
      steps={steps}
      index={index}
      visited={Math.max(index, resume)}
      step={step}
      busy={busy}
      readOnly={readOnly}
      planning={!!planId}
      picker={picker}
      agent={agentFor(modelSelection)}
      error={error}
      planFailed={planFailed === planKey}
      onRetry={() => setPlanFailed(null)}
      onType={(text, topicText) => {
        if (permissions.canEnsureDraft && permissions.canUpdateDraft)
          saver.type(text, modelSelection, topicText);
      }}
      onMove={move}
      onSave={save}
      onGenerate={canGenerate ? () => void generate(draft, modelSelection) : null}
      onStatus={recovery ? () => setReturned(null) : null}
      onEditAboutYou={
        supportsProfile
          ? () =>
              void navigate({
                to: "/settings/learn",
                search: { machine: environmentId },
                hash: "learn-about-you",
              })
          : undefined
      }
    />
  );
}
