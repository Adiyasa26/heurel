import type { LearnGlossaryEntry } from "@heurel/contracts/learn";
import {
  formatComposerContextHref,
  toComposerContextId,
} from "@heurel/shared/composerContextReferences";
import { resolveLearnGlossaryTerm } from "@heurel/shared/learnBeats";
import { mapLearnGlossaryRefs, stripLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import type { ComponentProps, ReactNode } from "react";

import ChatMarkdown, { type ChatMarkdownContextReference } from "~/components/ChatMarkdown";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import { renderLearnSourceLink } from "./LearnSourceLink";

const GLOSSARY_KIND = "learn-term";
const NO_GLOSSARY: ReadonlyArray<LearnGlossaryEntry> = [];

/**
 * Course Markdown. A `[[term]]` shows its definition on hover where `glossary` holds one, and is
 * plain text otherwise.
 */
export function LearnMarkdown({
  text,
  glossary = NO_GLOSSARY,
  renderReference,
  ...props
}: Omit<
  ComponentProps<typeof ChatMarkdown>,
  "renderContextReference" | "renderFragmentLink" | "tree"
> & {
  readonly glossary?: ReadonlyArray<LearnGlossaryEntry> | undefined;
  /** Draws the page's own links in the text. Undefined for a link that is not one of them. */
  readonly renderReference?:
    | ((reference: ChatMarkdownContextReference) => ReactNode | undefined)
    | undefined;
}) {
  const entries = new Map<string, LearnGlossaryEntry>();
  const markdown = mapLearnGlossaryRefs(text, (ref) => {
    const entry = resolveLearnGlossaryTerm(glossary, ref.term);
    if (entry === undefined || ref.inLink) return ref.label;
    const id = toComposerContextId(`t${glossary.indexOf(entry)}`);
    entries.set(id, entry);
    // A lone backslash at the end would escape the link's closing bracket.
    const label = ref.label.replace(/(?<!\\)(?:\\\\)*\\$/, "$&\\");
    return `[${label}](${formatComposerContextHref(GLOSSARY_KIND, id)})`;
  });
  const renderTerm = (reference: ChatMarkdownContextReference) => {
    const own = renderReference?.(reference);
    if (own !== undefined) return own;
    const entry = reference.kind === GLOSSARY_KIND ? entries.get(reference.contextId) : undefined;
    return entry === undefined ? (
      <span>{reference.label}</span>
    ) : (
      <LearnTerm label={reference.label} entry={entry} />
    );
  };
  return (
    <ChatMarkdown
      {...props}
      text={markdown}
      renderFragmentLink={renderLearnSourceLink}
      renderContextReference={renderTerm}
    />
  );
}

/** A word that shows what it means on hover and on focus. */
export function LearnTerm({
  label,
  entry,
}: {
  readonly label: string;
  readonly entry: LearnGlossaryEntry;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="term"
          tabIndex={0}
          data-learn-glossary-term=""
          className="cursor-help underline decoration-muted-foreground decoration-dotted underline-offset-4 outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
      label={
        <>
          <span className="font-semibold">{entry.term}</span>
          <span className="text-muted-foreground">
            {" "}
            · {stripLearnGlossaryRefs(entry.definition)}
          </span>
        </>
      }
    >
      {label}
    </SharedTooltipTrigger>
  );
}
