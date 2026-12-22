import { T, useGT } from "gt-react";
import { CheckIcon, PencilIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { composerMainSurfaceClassName, ComposerSurface } from "../chat/ComposerSurface";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export type TopicComposerMode = "editing" | "loading" | "locked";

export function LearnTopicComposer({
  label,
  value,
  sent,
  mode,
  resend,
  readOnly,
  picker,
  onChange,
  onSend,
  onEdit,
  onKeep,
}: {
  label: string;
  value: string;
  /** The topic the tutor already has. Empty before the first send. */
  sent: string;
  mode: TopicComposerMode;
  /** The tutor never answered, so sending the same words again is useful. */
  resend: boolean;
  readOnly: boolean;
  picker: ReactNode;
  onChange: (value: string) => void;
  onSend: (topic: string) => void;
  onEdit: () => void;
  onKeep: () => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLTextAreaElement>(null);
  const topic = value.trim().replace(/\s+/g, " ");
  const editing = mode === "editing" && !readOnly;
  const keeps = editing && !!sent && topic === sent && !resend;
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
      if (topic) onSend(topic);
    } else if (mode === "locked") {
      onEdit();
      const end = value.length;
      input.current?.focus();
      input.current?.setSelectionRange(end, end);
    }
  };
  return (
    <ComposerSurface.Shell>
      <ComposerSurface.Host>
        <div className={composerMainSurfaceClassName()}>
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
            onChange={(event) => onChange(event.currentTarget.value)}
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
          <div className="flex items-center justify-between gap-2 p-2 pt-1">
            <div className="min-w-0">{picker ?? <T>Default tutor</T>}</div>
            {!readOnly && (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
                  <button
                    type="button"
                    data-action={editing ? (keeps ? "keep" : "send") : mode}
                    className="learn-topic-action"
                    aria-label={action}
                    aria-busy={mode === "loading" || undefined}
                    disabled={mode === "loading" || (editing && !topic)}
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
                <TooltipPopup>{action}</TooltipPopup>
              </Tooltip>
            )}
          </div>
        </div>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
