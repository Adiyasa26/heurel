import { T, useGT } from "gt-react";
import { CheckIcon, PencilIcon, PaperclipIcon, BookOpenIcon, FileIcon } from "lucide-react";
import { LEARN_MATERIAL_REFERENCE_KIND } from "@heurel/client-runtime/learn-topic-text";
import {
  ComposerPromptEditorTiptap,
  InlineReferenceView,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { LearnTopicReference, TopicReferences } from "./LearnTopicReferences";
import { useLearnTopicMenu } from "./useLearnTopicMenu";
import type { LearnTopicState, TopicMaterialClient } from "./useLearnTopic";
import { type ReactNode, useRef, useState } from "react";
import { composerMainSurfaceClassName, ComposerSurface } from "../chat/ComposerSurface";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export type TopicComposerMode = "editing" | "loading" | "locked";
const renderTopicReference = (props: Parameters<typeof LearnTopicReference>[0]) => (
  <LearnTopicReference {...props} />
);

export function LearnTopicComposer({
  label,
  state,
  material,
  tutor,
  unchanged,
  sent,
  mode,
  resend,
  readOnly,
  picker,
  onSend,
  onEdit,
  onKeep,
}: {
  label: string;
  state: LearnTopicState;
  material: TopicMaterialClient | null;
  tutor: string;
  unchanged: boolean;
  sent: boolean;
  mode: TopicComposerMode;
  /** The tutor never answered, so sending the same words again is useful. */
  resend: boolean;
  readOnly: boolean;
  picker: ReactNode;
  onSend: () => void;
  onEdit: () => void;
  onKeep: () => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const editor = useRef<ComposerPromptEditorHandle>(null);
  const [cursor, setCursor] = useState(state.value.length);
  const { value, edit } = state;
  const editing = mode === "editing" && !readOnly;
  const keeps = editing && unchanged && !resend;
  const menu = useLearnTopicMenu(editor, state, !!material && editing);
  const intake = (incoming: File[]) => {
    if (!material || !editing || !incoming.length) return;
    const ids = state.addItems(incoming);
    editor.current?.captureAttachmentInsertion()?.insert(
      ids.map((contextId, index) => ({
        kind: LEARN_MATERIAL_REFERENCE_KIND,
        contextId,
        label: incoming[index]!.name,
      })),
    );
    editor.current?.focus();
  };
  const transfer = (data: DataTransfer) => {
    if (!editing || !material || !data.types.includes("Files")) return false;
    if (Array.from(data.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
      state.setError(gt`Add single files, not a folder.`);
    } else intake(Array.from(data.files));
    return true;
  };
  const action = editing
    ? keeps
      ? gt`Keep this topic`
      : gt`Send to your tutor`
    : mode === "loading"
      ? gt`Your tutor is reading this`
      : gt`Edit your topic`;
  const act = () => {
    if (keeps) onKeep();
    else if (editing) {
      if (state.ready) onSend();
    } else if (mode === "locked") {
      onEdit();
      if (material) queueMicrotask(() => editor.current?.focusAtEnd());
      const end = value.length;
      input.current?.focus();
      input.current?.setSelectionRange(end, end);
    }
  };
  return (
    <>
      <ComposerSurface.Shell
        data-chat-composer-form="true"
        onPasteCapture={(event) => {
          if (transfer(event.clipboardData)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onDragOver={(event) => {
          if (material && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDropCapture={(event) => {
          if (transfer(event.dataTransfer)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <ComposerSurface.Host>
          <form ref={menu.form} onSubmit={(event) => event.preventDefault()}>
            <div
              className={composerMainSurfaceClassName()}
              ref={menu.setAnchor}
              data-chat-composer-main-surface="true"
            >
              {material ? (
                <TopicReferences value={state}>
                  <InlineReferenceView value={renderTopicReference}>
                    <ComposerPromptEditorTiptap
                      editorRef={editor}
                      value={value}
                      cursor={cursor}
                      contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                      skills={[]}
                      disabled={!editing}
                      placeholder={gt`I want to learn…`}
                      ariaLabel={label}
                      containerClassName="min-h-[6.25rem] px-4 pt-3.5 pb-2 text-base"
                      className="max-h-64 min-h-[5.375rem] text-base leading-6"
                      placeholderClassName="text-base leading-6"
                      onChange={(next, position, expanded, _adjacent, _ids, changed) => {
                        setCursor(position);
                        menu.move(expanded, changed);
                        if (changed && editing) state.change(next);
                      }}
                      onCommandKeyDown={(key, event) => {
                        if (!editing || event.isComposing || event.shiftKey) return false;
                        if (menu.key(key)) return true;
                        if (key === "Enter") {
                          act();
                          return true;
                        }
                        if (key === "Escape" && sent) {
                          onKeep();
                          return true;
                        }
                        return false;
                      }}
                      suggestionListId={menu.listId}
                      activeSuggestionId={menu.activeId}
                      onPaste={() => {}}
                    />
                  </InlineReferenceView>
                  {menu.content}
                </TopicReferences>
              ) : (
                <textarea
                  ref={input}
                  className="learn-topic-input"
                  aria-label={label}
                  aria-busy={mode === "loading"}
                  placeholder={gt`I want to learn…`}
                  rows={3}
                  maxLength={300}
                  value={value}
                  dir="auto"
                  readOnly={!editing}
                  onChange={(event) => state.change(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (!editing || event.nativeEvent.isComposing) return;
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      act();
                    } else if (event.key === "Escape" && sent) {
                      event.preventDefault();
                      onKeep();
                    }
                  }}
                />
              )}
              <div className="flex items-center gap-2 p-2 pt-1">
                {material && editing && (
                  <>
                    <input
                      type="file"
                      multiple
                      hidden
                      ref={files}
                      onChange={(event) => {
                        intake(Array.from(event.target.files ?? []));
                        event.target.value = "";
                      }}
                    />
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button variant="ghost" size="icon-sm" aria-label={gt`Add material`} />
                        }
                      >
                        <PaperclipIcon />
                      </MenuTrigger>
                      <MenuPopup align="start" finalFocus={false}>
                        <MenuItem onClick={() => files.current?.click()}>
                          <FileIcon />
                          <T>Files...</T>
                        </MenuItem>
                        <MenuItem onClick={menu.openCourses}>
                          <BookOpenIcon />
                          <T>Past courses...</T>
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  </>
                )}
                <div className="ms-auto min-w-0">{picker ?? <T>Default tutor</T>}</div>
                {!readOnly && (
                  <Tooltip>
                    <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
                      <button
                        type="button"
                        data-action={editing ? (keeps ? "keep" : "send") : mode}
                        className="learn-topic-action"
                        aria-label={action}
                        aria-busy={mode === "loading" || undefined}
                        disabled={mode === "loading" || (editing && !state.ready)}
                        onClick={act}
                      >
                        {mode === "loading" ? (
                          <Spinner size="sm" aria-hidden="true" />
                        ) : keeps ? (
                          <CheckIcon aria-hidden="true" className="size-4" />
                        ) : editing ? (
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 14 14"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : (
                          <PencilIcon aria-hidden="true" className="size-3.5" />
                        )}
                      </button>
                    </TooltipTrigger>
                    <TooltipPopup>{editing && state.problem ? state.problem : action}</TooltipPopup>
                  </Tooltip>
                )}
              </div>
            </div>
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {material && editing && (
        <>
          {state.error && (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          )}
          {state.consent.map((item) => (
            <div
              key={item.sourceId}
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <p className="w-full wrap-anywhere">
                <bdi className="font-medium">{item.name}</bdi>{" "}
                <T>This file may contain a password or key. Your tutor does not get it.</T>
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={state.changing}
                onClick={() => state.omit(item.sourceId)}
              >
                <T>Remove</T>
              </Button>
              <Button size="sm" disabled={state.changing} onClick={() => void state.allow(item)}>
                <T>Use it anyway</T>
              </Button>
            </div>
          ))}
          {!state.consent.length && state.problem && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              {state.problem}
              {state.failed && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (state.failed) state.omit(state.failed.id);
                  }}
                >
                  <T>Remove</T>
                </Button>
              )}
            </div>
          )}
          {edit.attached.length > 0 && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {edit.attached.some((item) => item.kind === "course")
                ? gt`Stored on the computer that runs Heurel. Its text and your course results are sent to ${{ tutor }}.`
                : gt`Stored on the computer that runs Heurel. Its text is sent to ${{ tutor }}.`}
            </p>
          )}
        </>
      )}
    </>
  );
}
