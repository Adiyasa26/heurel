import {
  learnDraftTopicForDisplay,
  learnPlanMatches,
  learnTopicStarter,
} from "@heurel/client-runtime/learn-topic-text";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import { useLearnTopic, type TopicMaterialClient } from "./useLearnTopic";
import type {
  LearnCourseSize,
  LearnDraft,
  LearnDraftWizardStep,
  LearnDraftWizardTool,
  LearnDraftToolFamiliarity,
  LearnMaterial,
} from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BookOpenIcon,
  MousePointerClickIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { LearnBindingScene } from "./LearnBindingScene";
import { LearnCoursePreview, courseEstimates } from "./LearnCoursePreview";
import type { WizardPatch, WizardStep } from "./LearnCourseWizard";
import type { LearnPaperStackProps } from "./LearnPaperStack";
import { LearnFileDialog } from "./LearnFileView";
import { learnMaterialFile, type LearnOpenFile } from "./learnPane.logic";
import { LearnTopicComposer } from "./LearnTopicComposer";
import { type BriefRow, LearnBriefSheet, LearnShelfCloseUp } from "./LearnWizardStage";
import { learnDraftName } from "./learnLibrary.logic";

type DeskProps = {
  seed: string;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  material: TopicMaterialClient | null;
  draft: LearnDraft | null;
  topic: string;
  /** The tutor has the topic. Until then the box holds unsent text. */
  sent: boolean;
  step: WizardStep;
  steps: readonly WizardStep[];
  index: number;
  visited: number;
  busy: boolean;
  readOnly: boolean;
  planning: boolean;
  picker: ReactNode;
  agent: LearnPaperStackProps["agent"];
  error: string | null;
  planFailed: boolean;
  onRetry: () => void;
  onType: (text: string, topicText?: string) => void;
  onSave: (patch: WizardPatch) => Promise<boolean>;
  onMove: (index: number) => void;
  onGenerate: (() => void) | null;
  onStatus: (() => void) | null;
  onEditAboutYou?: (() => void) | undefined;
};

function restoreChoice(question: LearnDraftWizardTool | undefined, answer: string) {
  const selected: string[] = [];
  let rest = answer;
  while (rest && question) {
    const option = question.options.find(
      (item) => rest === item.label || rest.startsWith(item.label + "\n"),
    );
    if (!option) break;
    selected.push(option.label);
    rest = rest.slice(option.label.length).trimStart();
  }
  return { selected, custom: !!rest, text: rest };
}

function answerFor(draft: LearnDraft | null, question: LearnDraftWizardStep) {
  return draft?.brief?.answers?.find(
    (item) => item.questionId === question.stepId && item.question === question.question,
  );
}

function PickNote({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="learn-note learn-handwriting learn-pick-note">
      {children}
    </span>
  );
}

function PaperCard({
  label,
  description,
  note,
  selected,
  onClick,
  icon,
}: {
  label: string;
  description?: string | undefined;
  note: string;
  selected: boolean;
  onClick: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="learn-wizard-card"
      aria-pressed={selected}
      aria-label={label}
      aria-description={description}
      onClick={onClick}
    >
      <span className="flex w-full items-center justify-between gap-2">
        {icon}
        <span className="min-w-0 flex-1 font-medium">{label}</span>
      </span>
      {description && (
        <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
      )}
      <PickNote>{note}</PickNote>
    </button>
  );
}

export function LearnWizardDesk({
  seed,
  editing,
  setEditing,
  material,
  draft,
  topic,
  sent,
  step,
  steps,
  index,
  visited,
  busy,
  readOnly,
  planning,
  picker,
  agent,
  error,
  planFailed,
  onRetry,
  onType,
  onMove,
  onSave,
  onGenerate,
  onStatus,
  onEditAboutYou,
}: DeskProps) {
  const gt = useGT();
  const brief = draft?.brief;
  const displayTopic = (draft && learnDraftTopicForDisplay(draft)) ?? topic;
  const initial = material ? (draft?.topicText ?? topic) : readOnly ? displayTopic : topic;
  const state = useLearnTopic(material, draft, initial, sent, onType);
  const { value: goal, edit } = state;
  const items = draft ? learnDraftMaterials(draft) : [];
  const [file, setFile] = useState<LearnOpenFile | null>(null);
  const openFile = async (item: LearnMaterial) => {
    if (!material) return;
    const owner = { _tag: "Draft", draftId: material.draftId } as const;
    const opened = learnMaterialFile(material.environmentId, owner, item);
    setFile(opened);
    if (!item.page) return;
    // A draft names only a page's site; its address comes with the list.
    const list = await material.actions.listMaterials({ owner });
    const page = list.ok
      ? list.data.materials.find(({ sourceId }) => sourceId === item.sourceId)?.page
      : undefined;
    if (page) setFile((current) => (current === opened ? { ...opened, page } : current));
  };
  const [sending, setSending] = useState(false);
  const [draftDepth, setDraftDepth] = useState<LearnCourseSize | null>(null);
  const [draftHours, setDraftHours] = useState<number | null>(null);
  const depth = draftDepth ?? brief?.depth ?? "standard";
  const hours = draftHours ?? brief?.weeklyHours ?? 4;
  const [activeField, setActiveField] = useState<"depth" | "pace">("depth");
  const [familiarity, setFamiliarity] = useState(brief?.toolFamiliarity);
  const [installed, setInstalled] = useState(brief?.toolInstalled);
  const [preview, setPreview] = useState(false);
  const pick = step.kind === "tool-pick";
  const question = "question" in step ? step.question : undefined;
  const multi = step.kind === "choice-cards" && step.question.multi;
  const [choice, setChoice] = useState(() =>
    restoreChoice(
      question,
      pick
        ? (brief?.tool ?? "")
        : step.kind === "choice-cards"
          ? (answerFor(draft, step.question)?.answer ?? "")
          : "",
    ),
  );
  const answer = [
    ...choice.selected,
    ...(choice.custom && choice.text.trim() ? [choice.text.trim()] : []),
  ].join("\n");
  const tool = pick ? answer : (brief?.tool ?? "");
  const changingTool = pick && tool !== brief?.tool;
  const levels: Record<LearnDraftToolFamiliarity, string> = {
    never: gt`Never`,
    some: gt`A little`,
    regular: gt`Regularly`,
  };
  const depths: Record<LearnCourseSize, string> = {
    quick: gt`Quick`,
    standard: gt`Standard`,
    deep: gt`Deep`,
  };
  const installYes = gt`Yes, ready to go`;
  const installNo = gt`Not yet, include setup`;
  const readiness =
    changingTool || installed === undefined
      ? gt`To decide`
      : installed
        ? gt`Ready to go`
        : gt`Includes setup`;
  const pickNotes = [
    gt`I want this, ok!`,
    gt`Yes, this one!`,
    gt`Count me in!`,
    gt`Ooh, this too!`,
    gt`That’s me!`,
  ];
  const noteAt = (i: number) => pickNotes[i % pickNotes.length]!;
  const estimate = courseEstimates[depth];
  const weeks = Math.ceil(estimate.hours / hours);
  const duration = gt`${plural({ weeks }, { one: part`${{ weeks }} week`, other: part`${{ weeks }} weeks` })}`;
  const pace = gt`${{ hours }} hrs/week`;
  const ready = step.kind === "ready";
  const disabled = busy || readOnly;
  const skippable = pick || (step.kind === "choice-cards" && step.question.skippable);
  const isTool = pick || step.kind === "tool-familiarity" || step.kind === "tool-installed";
  const currentPlan = !!draft && learnPlanMatches(draft, topic);
  const named = currentPlan ? learnDraftName(draft) : null;
  const composing = step.kind === "topic" && (!sent || editing || planFailed);
  const naming = step.kind === "topic" && (planning || sending);
  const stepNames: Record<WizardStep["kind"], string> = {
    topic: gt`Topic`,
    "depth-pace": gt`Depth & pace`,
    "choice-cards": gt`About you`,
    "tool-pick": gt`Practice tool`,
    "tool-familiarity": gt`Experience`,
    "tool-installed": gt`Installation`,
    ready: gt`Final review`,
  };
  const rows: BriefRow[] = steps.flatMap((item, i) => {
    const row = (label: string, value: string) => [
      { key: `${item.kind}:${label}`, label, value, index: i },
    ];
    switch (item.kind) {
      case "topic":
        return [
          ...row(stepNames.topic, displayTopic),
          ...(items.length
            ? [
                {
                  key: "material",
                  label: gt`Material`,
                  value: items.map((item) => item.name).join(", "),
                  index: 0,
                },
              ]
            : []),
        ];
      case "depth-pace":
        return row(stepNames["depth-pace"], [depths[depth], pace].join(" · "));
      case "choice-cards": {
        const existing = answerFor(draft, item.question);
        const value = i === index ? answer : existing?.skipped ? gt`Skipped` : existing?.answer;
        return value || i === index
          ? row(item.question.question, value || gt`Choose an answer`)
          : [];
      }
      case "tool-pick":
        return row(stepNames["tool-pick"], tool || gt`No preference`);
      case "tool-familiarity": {
        const experience = familiarity ? levels[familiarity] : gt`To decide`;
        return row(
          stepNames["tool-familiarity"],
          draft?.wizard?.tool ? experience : `${tool} · ${experience}`,
        );
      }
      case "tool-installed":
        return installed !== undefined
          ? row(stepNames["tool-installed"], installed ? installYes : installNo)
          : [];
      default:
        return [];
    }
  });

  let heading: string;
  let helper: string;
  let fields: ReactNode;
  let patch: WizardPatch | null = null;
  const unchanged =
    sent &&
    edit.topic === topic &&
    edit.topicText === (material ? draft?.topicText : undefined) &&
    currentPlan &&
    state.items.length === edit.attached.length;
  const send = async () => {
    if (!state.ready || sending || busy) return;
    setSending(true);
    const saved =
      (await state.removeBeforeSend()) &&
      (await onSave({
        topic: edit.topic,
        ...(edit.topicText ? { topicText: edit.topicText } : {}),
        brief: { goal: edit.topic, ...(sent ? { ready: false } : {}) },
      }));
    setSending(false);
    if (saved) {
      onRetry();
      setEditing(false);
    }
  };
  const submitOnEnter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (patch && !disabled) void onSave(patch);
    }
  };
  switch (step.kind) {
    case "topic": {
      heading = gt`What would you like to learn?`;
      helper = gt`Name a subject, a skill or something you want to make.`;
      const starters = [
        gt`Rust backend APIs`,
        gt`Figma for UI design`,
        gt`Financial modeling in Excel`,
        gt`Conversational Spanish`,
      ];
      fields = (
        <>
          <LearnTopicComposer
            label={heading}
            state={state}
            material={material}
            // A server that cannot read pages cannot show a draft's files either.
            openFile={material?.pageReader ? (item) => void openFile(item) : undefined}
            tutor={agent?.label ?? gt`your tutor`}
            sent={sent}
            unchanged={unchanged}
            mode={naming ? "loading" : composing ? "editing" : "locked"}
            resend={planFailed}
            readOnly={readOnly}
            picker={picker}
            onSend={() => void send()}
            onEdit={() => setEditing(true)}
            onKeep={() => {
              void state.keep().then((kept) => {
                if (kept) setEditing(false);
              });
            }}
          />
          {composing && !naming && !readOnly ? (
            planFailed ? (
              <p role="alert" className="text-sm text-destructive">
                <T>Your tutor didn’t answer. Send your topic again.</T>
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {starters.map((label) => (
                  <button
                    type="button"
                    className="learn-wizard-chip"
                    key={label}
                    aria-pressed={goal === label}
                    onClick={() => state.change(learnTopicStarter(label, goal))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {naming ? (
                <T>Your tutor is naming your course and preparing a few questions.</T>
              ) : named ? (
                gt`Your tutor named it “${{ title: named }}”.`
              ) : null}
            </p>
          )}
        </>
      );
      break;
    }
    case "depth-pace": {
      heading = gt`How deep should we go?`;
      helper = gt`Choose a pace and see how your course takes shape.`;
      patch = { brief: { depth, weeklyHours: hours } };
      const depthNotes = {
        quick: gt`Short and sweet!`,
        standard: gt`Just right!`,
        deep: gt`Teach me it all!`,
      };
      fields = (
        <>
          <div className="learn-wizard-demo">
            <MousePointerClickIcon aria-hidden="true" className="size-4 shrink-0" />
            <p>
              <T>
                <strong>The preview is a live demo.</strong> Press its steps, pick another path or
                switch to the graph.
              </T>
            </p>
          </div>
          <div className="learn-wizard-depth">
            {(["quick", "standard", "deep"] as const).map((value, i) => {
              const { steps: count, hours: total } = courseEstimates[value];
              return (
                <button
                  type="button"
                  key={value}
                  aria-label={depths[value]}
                  aria-pressed={depth === value}
                  className="learn-wizard-card"
                  onClick={() => {
                    setDraftDepth(value);
                    setActiveField("depth");
                  }}
                >
                  <span className="learn-wizard-depth-mark" aria-hidden="true">
                    {[1, 2, 3].map((n) => (
                      <span key={n} data-filled={n <= i + 1} />
                    ))}
                  </span>
                  <span className="font-learn-display text-xl">{depths[value]}</span>
                  <span className="text-xs text-muted-foreground">{gt`~${{ count }} steps · ~${{ total }} hrs`}</span>
                  <PickNote>{depthNotes[value]}</PickNote>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-medium">
              <T>Weekly pace</T>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(new Set([2, 4, 6, 10, brief?.weeklyHours ?? 4, hours]))
                .toSorted((a, b) => a - b)
                .map((value) => (
                  <button
                    type="button"
                    className="learn-wizard-chip"
                    key={value}
                    aria-pressed={value === hours}
                    onClick={() => {
                      setDraftHours(value);
                      setActiveField("pace");
                    }}
                  >{gt`${{ value }} hrs`}</button>
                ))}
            </div>
          </div>
        </>
      );
      break;
    }
    case "choice-cards":
    case "tool-pick": {
      const q = step.question;
      heading = q.question;
      helper =
        q.description ??
        (multi ? gt`Choose all that apply.` : gt`Choose one or write your own answer.`);
      const remaining = 2000 - choice.selected.join("\n").length - (choice.selected.length ? 1 : 0);
      if (answer && (!choice.custom || choice.text.trim()) && answer.length <= 2000)
        patch = pick
          ? {
              brief: {
                tool: answer,
                ready: false,
                ...(changingTool ? { toolFamiliarity: null, toolInstalled: null } : {}),
              },
            }
          : { wizardAnswers: [{ stepId: step.question.stepId, answer, skipped: false }] };
      fields = (
        <>
          <div className="learn-wizard-choices">
            {q.options.map((option, i) => {
              const selected = choice.selected.includes(option.label);
              return (
                <PaperCard
                  key={option.value}
                  label={option.label}
                  description={option.description}
                  note={noteAt(i)}
                  selected={selected}
                  onClick={() => {
                    setChoice(
                      multi
                        ? {
                            ...choice,
                            selected: selected
                              ? choice.selected.filter((label) => label !== option.label)
                              : [...choice.selected, option.label],
                          }
                        : { ...choice, selected: [option.label], custom: false },
                    );
                  }}
                />
              );
            })}
            <PaperCard
              label={gt`Something else`}
              note={gt`My own idea!`}
              selected={choice.custom}
              icon={<PlusIcon aria-hidden="true" className="size-4" />}
              onClick={() =>
                setChoice({
                  ...choice,
                  selected: multi ? choice.selected : [],
                  custom: !choice.custom,
                })
              }
            />
          </div>
          {choice.custom && (
            <Input
              autoFocus
              aria-label={pick ? gt`Custom tool` : gt`Custom answer`}
              placeholder={q.customPlaceholder ?? gt`Write your own`}
              maxLength={pick ? 160 : remaining}
              value={choice.text}
              onChange={(event) => setChoice({ ...choice, text: event.currentTarget.value })}
              onKeyDown={submitOnEnter}
            />
          )}
        </>
      );
      break;
    }
    case "tool-familiarity":
      heading = gt`Have you ever used ${{ tool }} before?`;
      helper = gt`We’ll start with what you already know.`;
      if (familiarity) patch = { brief: { toolFamiliarity: familiarity } };
      fields = (["never", "some", "regular"] as const).map((value, i) => (
        <PaperCard
          key={value}
          label={levels[value]}
          note={[gt`Brand new to me!`, gt`We’ve met!`, gt`Old friends!`][i]!}
          selected={familiarity === value}
          onClick={() => setFamiliarity(value)}
        />
      ));
      break;
    case "tool-installed":
      heading = gt`Is ${{ tool }} already installed?`;
      helper = gt`We can walk you through setup before your first exercise.`;
      if (installed !== undefined) patch = { brief: { toolInstalled: installed, ready: true } };
      fields = [true, false].map((value) => (
        <PaperCard
          key={String(value)}
          label={value ? installYes : installNo}
          note={value ? gt`All set!` : gt`Help me, please!`}
          selected={installed === value}
          onClick={() => setInstalled(value)}
        />
      ));
      break;
    case "ready":
      heading = gt`Ready to bind your course`;
      helper = readOnly ? gt`Your learning brief` : gt`Select any answer to make a change.`;
      fields = (
        <>
          <div className="divide-y rounded-xl border bg-card">
            {[
              ...rows,
              ...(agent
                ? [{ key: "tutor", label: gt`Course tutor`, value: agent.label, index: 0 }]
                : []),
            ].map((row) => (
              <button
                type="button"
                className="learn-wizard-row"
                key={row.key}
                onClick={() => onMove(row.index)}
              >
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">{row.label}</span>
                  <span className="whitespace-pre-line">{row.value}</span>
                </span>
                {!readOnly && (
                  <PencilIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
              </button>
            ))}
          </div>
        </>
      );
      break;
  }

  const course = (
    <LearnCoursePreview
      state={{
        background: brief?.background ?? null,
        outcome: brief?.outcome ?? null,
        tool: brief?.tool ?? null,
        toolInstalled: brief?.toolInstalled ?? null,
        toolFamiliarity: brief?.toolFamiliarity ?? null,
        include: brief?.include ?? [],
        exclude: brief?.exclude ?? [],
        title: named,
        activeField: step.kind === "depth-pace" ? activeField : null,
        depth,
        weeklyHours: hours,
        includeExercises: brief?.includeExercises ?? null,
      }}
    />
  );
  const count = steps.length;
  const current = index + 1;
  const skipPatch =
    step.kind === "choice-cards"
      ? { wizardAnswers: [{ stepId: step.question.stepId, skipped: true }] }
      : { brief: { tool: null, toolFamiliarity: null, toolInstalled: null, ready: true } };
  return (
    <div className="learn-wizard grid min-h-0 min-w-0 flex-1 lg:grid-cols-2">
      <section className="learn-wizard-form">
        <div className="learn-wizard-scroll">
          <div className="learn-wizard-page">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="learn-wizard-eyebrow">
                {step.kind === "topic"
                  ? gt`Your subject`
                  : step.kind === "depth-pace"
                    ? gt`Depth & pace`
                    : isTool
                      ? gt`Your workspace`
                      : ready
                        ? gt`Final review`
                        : gt`Your learning brief`}
              </div>
              {onEditAboutYou ? (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  onClick={onEditAboutYou}
                >
                  <T>Edit About you</T>
                </button>
              ) : null}
            </div>
            <h1>{heading}</h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{helper}</p>
            {draft?.wizard?.source === "fallback" &&
              currentPlan &&
              items.length > 0 &&
              (step.kind === "choice-cards" || pick) && (
                <p className="mt-3 text-sm text-muted-foreground">
                  <T>
                    Your tutor could not read your material for these questions. It will still use
                    it in the course.
                  </T>
                </p>
              )}
            {step.kind === "topic" ? (
              <div className="mt-6 grid min-w-0 gap-4">{fields}</div>
            ) : (
              <fieldset disabled={disabled} className="mt-6 grid min-w-0 gap-4">
                {fields}
              </fieldset>
            )}
            {readOnly && !onStatus && (
              <p className="mt-4 text-sm text-muted-foreground">
                <T>This connection can’t edit course drafts.</T>
              </p>
            )}
          </div>
        </div>
        <footer>
          {error && (
            <p role="alert" className="mb-3 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="learn-wizard-actions">
            <div>
              {index > 0 && !readOnly && (
                <Button variant="ghost" disabled={busy} onClick={() => onMove(index - 1)}>
                  <ArrowLeftIcon />
                  <T>Back</T>
                </Button>
              )}
            </div>
            <div className="learn-wizard-progress">
              <span>
                {count === 1 ? gt`Step ${{ current }}` : gt`Step ${{ current }} of ${{ count }}`}
              </span>
              <div className="flex">
                {steps.map((item, i) => (
                  <SharedTooltipTrigger
                    key={
                      item.kind === "choice-cards" ? "choice:" + item.question.stepId : item.kind
                    }
                    label={
                      item.kind === "choice-cards" ? item.question.question : stepNames[item.kind]
                    }
                    render={
                      <button
                        type="button"
                        aria-label={gt`Step ${{ number: i + 1 }}`}
                        disabled={busy || readOnly || planning || composing || i > visited}
                        data-visited={i <= visited}
                        aria-current={i === index ? "step" : undefined}
                        onClick={() => onMove(i)}
                      />
                    }
                  />
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1">
              {skippable && (
                <Button variant="ghost" disabled={disabled} onClick={() => void onSave(skipPatch)}>
                  <T>Skip</T>
                </Button>
              )}
              {ready ? (
                onStatus && readOnly ? (
                  <Button onClick={onStatus}>
                    <T>Course status</T>
                  </Button>
                ) : (
                  <Button disabled={!onGenerate} onClick={() => onGenerate?.()}>
                    <T>Create course</T>
                    <ArrowRightIcon />
                  </Button>
                )
              ) : (
                <Button
                  disabled={
                    step.kind === "topic" ? composing || naming || count === 1 : disabled || !patch
                  }
                  onClick={() => {
                    if (step.kind === "topic") onMove(index + 1);
                    else if (patch) void onSave(patch);
                  }}
                >
                  <T>Continue</T>
                  <ArrowRightIcon />
                </Button>
              )}
            </div>
          </div>
        </footer>
      </section>
      <aside aria-label={gt`Course preview`} className="learn-wizard-stage" data-step={step.kind}>
        {step.kind === "topic" ? (
          <LearnShelfCloseUp
            seed={seed}
            title={
              naming
                ? null
                : (named ??
                  (sent ? null : learnDraftName(draft)) ??
                  learnDraftTopicForDisplay({ topicText: goal }) ??
                  items[0]?.name ??
                  null)
            }
            materialCount={edit.attached.length}
            status={sent ? "draft" : draft ? "unsent" : null}
            naming={naming}
            agent={agent}
          />
        ) : step.kind === "depth-pace" ? (
          course
        ) : ready && preview ? (
          <>
            {course}
            <Button size="sm" variant="outline" onClick={() => setPreview(false)}>
              <ArrowLeftIcon />
              <T>Back to the desk</T>
            </Button>
          </>
        ) : ready ? (
          <div className="learn-wizard-finish">
            <LearnBindingScene
              seed={seed}
              bookSeed={draft?.destination?.courseUid ?? seed}
              title={named ?? learnDraftName(draft)}
              total={estimate.steps}
              agent={agent}
              status="working"
            />
            <p className="text-sm text-muted-foreground">
              {gt`~${{ count: estimate.steps }} steps`} · {duration} · {pace}
            </p>
            <Button variant="outline" onClick={() => setPreview(true)}>
              <BookOpenIcon />
              <T>Preview course</T>
            </Button>
          </div>
        ) : (
          <LearnBriefSheet
            title={named}
            rows={rows.filter(
              (row) => (row.index > 0 || row.key === "material") && row.index <= index,
            )}
            onMaterial={() => onMove(0)}
            current={index}
            notes={[
              gt`~${{ count: estimate.steps }} steps, about ${{ duration }}`,
              isTool && tool ? readiness : pace,
            ]}
          />
        )}
      </aside>
      {file && <LearnFileDialog file={file} onClose={() => setFile(null)} />}
    </div>
  );
}
