import type { LearnDraft } from "@heurel/contracts/learn";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { randomUUID } from "~/lib/utils";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import { LearnShelfPlank } from "./LearnBookSpine";
import { LEARN_LINE_CLASS } from "./LearnCreationLine";
import { LearnPaperStack } from "./LearnPaperStack";
import { learnRequestError, type useLearnLibrary } from "./useLearnLibrary";
import { useLearnTutorChoice } from "./useLearnTutorChoice";

function useLearnStarters() {
  const gt = useGT();
  return [
    {
      id: "language",
      label: gt`Speak Spanish on a trip`,
      prompt: gt`I want to order food and ask for directions in Spanish on my next trip.`,
    },
    {
      id: "data",
      label: gt`Understand my data`,
      prompt: gt`How can I use a spreadsheet to understand my monthly spending?`,
    },
    {
      id: "music",
      label: gt`Play a song by ear`,
      prompt: gt`I want to learn to play a favorite song by ear. Where should I start?`,
    },
  ] as const;
}

/** The library before its first course: ask for a topic, and the tutor plans the course with it. */
export function LearnFirstCourse({
  studio,
  text,
  onText,
}: {
  readonly studio: ReturnType<typeof useLearnLibrary>;
  /** Held by the page, which keeps showing this while the line says something. */
  readonly text: string;
  readonly onText: (text: string) => void;
}) {
  const gt = useGT();
  const router = useRouter();
  const starters = useLearnStarters();
  const { environmentId, actions, permissions } = studio;
  const { modelSelection, setModel, instanceEntries, modelOptionsByInstance } =
    useLearnTutorChoice(environmentId);
  const [draftId] = useState(() => randomUUID());
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const topic = text.replace(/\s+/g, " ").trim();
  const enabled = permissions.canEnsureDraft && !starting;

  const save = async (): Promise<LearnDraft | null> => {
    const wanted = {
      topic,
      brief: { goal: starters.find(({ label }) => label === topic)?.prompt ?? topic },
      ...(modelSelection ? { modelSelection } : {}),
    };
    const ensured = await actions.ensureDraft({ draftId, ...wanted });
    if (!ensured.ok) {
      setError(learnRequestError(gt, ensured));
      return null;
    }
    let draft = ensured.data;
    // A first press whose answer was lost left the draft with what the line said then.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const isWanted =
        draft.topic === topic &&
        (!modelSelection ||
          (draft.modelSelection?.instanceId === modelSelection.instanceId &&
            draft.modelSelection.model === modelSelection.model));
      if (isWanted) return draft;
      const updated = await actions.updateDraft({
        draftId,
        expectedRevision: draft.revision,
        ...wanted,
      });
      if (!updated.ok) {
        setError(learnRequestError(gt, updated));
        return null;
      }
      if (updated.data._tag !== "Stale") return updated.data.draft;
      draft = updated.data.current;
    }
    setError(gt`Your course changed. Check the details and try again.`);
    return null;
  };
  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (!enabled) return;
    if (!topic) {
      field.current?.focus();
      return;
    }
    setError(null);
    setStarting(true);
    const draft = await save().catch(() => {
      setError(learnRequestError(gt, { code: "unknown" }));
      return null;
    });
    // Someone who opened Settings meanwhile stays there; the course waits behind Start.
    if (draft && router.state.location.pathname === "/learn") await studio.plan(draft);
    setStarting(false);
  };

  return (
    <section className="@container/first m-auto flex w-full max-w-3xl flex-col items-center gap-5 px-6 pt-6 pb-14 text-center">
      <div aria-hidden="true" className="w-full">
        <div className="relative flex h-68 items-end justify-center">
          <div className="w-[14.7rem]">
            <LearnPaperStack
              seed="first-course"
              title={topic || gt`New course`}
              status={null}
              size="desk"
            />
          </div>
          <div className="absolute start-[calc(50%+8.2rem)] bottom-0 flex h-full items-end gap-3.5 @max-[42rem]/first:hidden">
            <div className="learn-binding-sign w-28">
              <span>
                <T>these pages become your first book</T>
              </span>
              <svg viewBox="0 0 80 34" fill="none" className="rtl:-scale-x-100">
                <path d="M3 9c17 17 42 21 68 10" />
                <path d="M59 14l13 4.500-7 12" />
              </svg>
            </div>
            <svg
              viewBox="0 0 64 268"
              width="64"
              height="268"
              fill="none"
              className="block overflow-visible text-foreground/78"
            >
              <path
                d="M2 266V8a6 6 0 0 1 6-6H56a6 6 0 0 1 6 6V266"
                stroke="currentColor"
                strokeWidth="2.7"
                strokeLinecap="round"
                strokeDasharray=".01 7.6"
              />
            </svg>
          </div>
        </div>
        <LearnShelfPlank />
      </div>
      <div className="mt-1 grid gap-2">
        <h1
          data-slot="learn-welcome-title"
          className="font-serif text-2xl tracking-tight text-balance"
        >
          <T>Your first course starts with a question.</T>
        </h1>
        <p className="text-sm text-muted-foreground">
          <T>Your tutor makes a plan with you first.</T>
        </p>
      </div>
      <form
        onSubmit={(event) => void start(event)}
        className="@container/creation w-full max-w-160"
      >
        {error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className={`${LEARN_LINE_CLASS} text-start focus-within:border-input`}>
          <input
            ref={field}
            type="text"
            dir="auto"
            value={text}
            maxLength={300}
            autoComplete="off"
            readOnly={starting}
            placeholder={gt`What do you want to learn?`}
            aria-label={gt`What do you want to learn?`}
            onChange={(event) => onText(event.currentTarget.value)}
            className="h-7 min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
          {modelSelection && (
            <div className="flex min-w-0 shrink-0 @max-[32rem]/creation:[&_[data-chat-provider-model-picker-label]]:hidden">
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={modelSelection.instanceId}
                model={modelSelection.model}
                lockedProvider={null}
                instanceEntries={instanceEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                popupAlign="end"
                triggerSuffix={<ChevronDownIcon aria-hidden="true" className="size-3 shrink-0" />}
                disabled={!enabled}
                onInstanceModelChange={(instanceId, model) => setModel({ instanceId, model })}
              />
            </div>
          )}
          <Button type="submit" size="sm" disabled={!enabled}>
            {starting ? <T>Starting…</T> : <T>Start</T>}
          </Button>
        </div>
        <div className="mt-1.5 flex flex-wrap justify-between gap-1 @max-[32rem]/creation:justify-center">
          {starters.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant="ghost-muted"
              disabled={!enabled}
              onClick={() => {
                onText(label);
                field.current?.focus();
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </form>
    </section>
  );
}
