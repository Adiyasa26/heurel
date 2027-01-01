import {
  learnDraftTopicForDisplay,
  learnPlanMatches,
  learnTopicStarter,
} from "@heurel/client-runtime/learn-topic-text";
import type { LearnMaterial } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, EllipsisIcon } from "lucide-react";
import { use, useState } from "react";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { LearnFileDialog } from "./LearnFileView";
import { learnMaterialFile, type LearnOpenFile } from "./learnPane.logic";
import { LearnMakingScene, LearnSourcesButton } from "./LearnMakingScene";
import { LearnTopicComposer } from "./LearnTopicComposer";
import type { DeskProps } from "./LearnWizardDesk";
import { learnDraftName } from "./learnLibrary.logic";
import { LearnLibraryContext } from "./useLearnLibrary";
import { useLearnTopic } from "./useLearnTopic";

export function LearnTopicStep({
  progress,
  material,
  draft,
  topic,
  sent,
  onType,
  planning,
  editing,
  setEditing,
  busy,
  readOnly,
  agent,
  picker,
  planFailed,
  error,
  onRetry,
  onSave,
  onMove,
  steps,
  onEditAboutYou,
}: DeskProps & { progress: React.ReactNode }) {
  const gt = useGT();
  const studio = use(LearnLibraryContext);
  const displayTopic = (draft && learnDraftTopicForDisplay(draft)) ?? topic;
  const initial = material ? (draft?.topicText ?? topic) : readOnly ? displayTopic : topic;
  const state = useLearnTopic(material, draft, initial, sent, onType);
  const { value: goal, edit } = state;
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

  const naming = planning || sending;
  const currentPlan = !!draft && learnPlanMatches(draft, topic);
  const named = currentPlan ? learnDraftName(draft) : null;
  const composing = !sent || editing || planFailed;
  const heading = gt`What would you like to learn?`;
  const courses = (draft?.linkedCourses ?? []).filter(
    (c) => !material || !c.sourceId || edit.attached.some((item) => item.sourceId === c.sourceId),
  );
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
  const starters = [
    gt`Rust backend APIs`,
    gt`Figma for UI design`,
    gt`Financial modeling in Excel`,
    gt`Conversational Spanish`,
  ];

  return (
    <section className="learn-workshop">
      <div className="learn-making" data-topic="">
        <aside aria-label={gt`Course preview`} className="w-full">
          <LearnMakingScene draft={draft} courses={courses} />
          {!naming && named && (
            <p dir="auto" className="learn-handwriting mb-3 text-lg">
              {named}
            </p>
          )}
        </aside>
        <h1 className="learn-making-title">{heading}</h1>
        <div className="grid w-full max-w-[650px] gap-2 text-start">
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

          {planFailed && !naming && (
            <p role="alert" className="text-sm text-destructive">
              <T>Your tutor didn’t answer. Send your topic again.</T>
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {readOnly && (
            <p className="text-sm text-muted-foreground">
              <T>This connection can’t edit course drafts.</T>
            </p>
          )}
          {naming && (
            <p role="status" className="text-sm text-muted-foreground">
              <T>Your tutor is naming your course and preparing a few questions.</T>
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Button size="sm" variant="ghost-muted" onClick={studio?.home}>
              <ArrowLeftIcon />
              <T>Back to all courses</T>
            </Button>
            {sent && steps.length > 1 && progress}
            <div className="flex flex-wrap items-center gap-1">
              {courses.length > 0 && <LearnSourcesButton courses={courses} />}
              {((composing && !readOnly) || onEditAboutYou) && (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Topic options`} />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {composing &&
                      !readOnly &&
                      starters.map((label) => (
                        <MenuItem
                          key={label}
                          onClick={() => state.change(learnTopicStarter(label, goal))}
                        >
                          {label}
                        </MenuItem>
                      ))}
                    {onEditAboutYou && (
                      <MenuItem onClick={onEditAboutYou}>
                        <T>Edit About you</T>
                      </MenuItem>
                    )}
                  </MenuPopup>
                </Menu>
              )}
              {(sent || naming) && (
                <Button
                  disabled={composing || naming || steps.length === 1}
                  onClick={() => onMove(1)}
                >
                  <T>Continue</T>
                  <ArrowRightIcon />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
      {file && <LearnFileDialog file={file} onClose={() => setFile(null)} />}
    </section>
  );
}
