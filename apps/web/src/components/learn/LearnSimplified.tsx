import {
  LEARN_HARD_TERM_KIND,
  LEARN_SIMPLIFIED_CONTROL_KIND,
  LEARN_SIMPLIFIED_PARAGRAPH_KIND,
} from "@heurel/client-runtime/learn-simplified";
import type { LearnSelectionAnchor, LearnSimplifyScope } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { FeatherIcon, RefreshCwIcon, Trash2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import type { ChatMarkdownContextReference } from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import { LearnTerm } from "./LearnMarkdown";
import { LearnSelectionAction } from "./LearnSelectionToolbar";
import type { LearnSimplifier } from "./useLearnSimplifications";

/** Draws the links that the text of a lesson with simpler parts holds. */
export const renderLearnSimplifiedReference =
  (simplifier: LearnSimplifier) =>
  ({ contextId, kind, label }: ChatMarkdownContextReference): ReactNode | undefined => {
    switch (kind) {
      case LEARN_SIMPLIFIED_CONTROL_KIND:
        return <LearnSimplifiedControl key={contextId} id={contextId} simplifier={simplifier} />;
      case LEARN_SIMPLIFIED_PARAGRAPH_KIND: {
        const record = simplifier.records.get(contextId);
        // Around one sentence the line would also mark the sentences that are as they were.
        return record === undefined || record.scope === "sentence" ? null : (
          <span hidden data-learn-simplified-paragraph="" />
        );
      }
      case LEARN_HARD_TERM_KIND: {
        const at = contextId.lastIndexOf("_");
        const entry = simplifier.records.get(contextId.slice(0, at))?.hardTerms[
          Number(contextId.slice(at + 1))
        ];
        return entry === undefined ? label : <LearnTerm label={label} entry={entry} />;
      }
      default:
        return undefined;
    }
  };

/** Stands behind a part of the lesson that has a simpler text, or is getting one. */
function LearnSimplifiedControl({
  id,
  simplifier,
}: {
  readonly id: string;
  readonly simplifier: LearnSimplifier;
}) {
  const gt = useGT();
  const record = simplifier.records.get(id);
  const job = simplifier.jobs.get(id);
  // The new text would undo a switch or a removal made while it is written.
  const isRunning = job !== undefined && job.problem === undefined;
  const { canSimplify, canSwitch } = simplifier;
  return (
    <span
      data-learn-simplified-control=""
      className="inline-flex max-w-full flex-wrap items-center gap-1 align-middle font-sans text-xs font-normal text-muted-foreground not-italic select-none"
    >
      {job?.problem !== undefined ? (
        <>
          <span role="alert" className="text-destructive-foreground">
            {job.problem}
          </span>
          {record === undefined && canSimplify ? (
            <Button
              type="button"
              size="micro"
              variant="outline"
              onClick={() => simplifier.retry(id)}
            >
              <T>Try again</T>
            </Button>
          ) : null}
          <Button
            type="button"
            size="icon-micro"
            variant="ghost"
            aria-label={gt`Dismiss`}
            onClick={() => simplifier.dismiss(id)}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </>
      ) : job !== undefined ? (
        <span role="status" className="inline-flex items-center gap-1">
          <Spinner size="xs" />
          <T>Making this simpler…</T>
        </span>
      ) : null}
      {record?.active ? (
        <>
          <FeatherIcon aria-hidden="true" className="size-3" />
          <T>Simplified</T>
        </>
      ) : null}
      {record === undefined ? null : (
        <Button
          type="button"
          size="micro"
          variant="ghost"
          data-learn-simplified-switch={id}
          disabled={!canSwitch || isRunning}
          onClick={(event) => {
            const { ownerDocument } = event.currentTarget;
            flushSync(() => simplifier.setActive(id, !record.active));
            // The two texts can have a different number of blocks, and then this is a new button.
            if (ownerDocument.activeElement !== ownerDocument.body) return;
            ownerDocument
              .querySelector<HTMLElement>(`[data-learn-simplified-switch="${CSS.escape(id)}"]`)
              ?.focus();
          }}
        >
          {record.active ? (
            <T>Show original</T>
          ) : (
            <>
              <FeatherIcon aria-hidden="true" />
              <T>Show simpler</T>
            </>
          )}
        </Button>
      )}
      {record?.active && canSimplify && job === undefined ? (
        <Button
          type="button"
          size="icon-micro"
          variant="ghost"
          aria-label={gt`Simplify again`}
          title={gt`Simplify again`}
          onClick={() => simplifier.retry(id)}
        >
          <RefreshCwIcon aria-hidden="true" />
        </Button>
      ) : null}
      {record?.active === false ? (
        <Button
          type="button"
          size="icon-micro"
          variant="ghost"
          disabled={!canSwitch || isRunning}
          aria-label={gt`Remove the simpler text`}
          title={gt`Remove the simpler text`}
          onClick={() => simplifier.remove(id)}
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      ) : null}
    </span>
  );
}

/** The action for a selected passage. */
export function LearnSimplerButton({
  onDone,
  simplifier,
  target,
}: {
  readonly simplifier: LearnSimplifier;
  readonly target: {
    readonly anchor: LearnSelectionAnchor;
    readonly scope: LearnSimplifyScope;
  } | null;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  return (
    <LearnSelectionAction
      // Not `disabled`, which would hide the reason.
      aria-disabled={target === null}
      title={
        target === null
          ? gt`Select a sentence, a paragraph, or a section without a simpler version. The whole lesson is too much`
          : undefined
      }
      onClick={() => {
        if (target === null) return;
        simplifier.simplify(target);
        onDone();
      }}
    >
      <FeatherIcon aria-hidden="true" />
      <T>Simpler</T>
    </LearnSelectionAction>
  );
}
