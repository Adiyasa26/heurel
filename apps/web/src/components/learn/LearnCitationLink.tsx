import type { LearnCitation } from "@heurel/shared/learnCitations";
import { T } from "gt-react";
import { createContext, use, useState } from "react";

import type { LearnCitationOutcome } from "./learnCitation.logic";
import { LEARN_LINK_CLASS } from "./LearnSourceLink";

/** Opens a place in the course on screen. */
export type OpenLearnCitation = (citation: LearnCitation) => Promise<LearnCitationOutcome>;

export const LearnCitationOpenContext = createContext<OpenLearnCitation | null>(null);

/** A tutor's link to a lesson, a note or a file. Outside its course it is only text. */
export function LearnCitationLink({
  citation,
  label,
}: {
  readonly citation: LearnCitation;
  readonly label: string;
}) {
  const open = use(LearnCitationOpenContext);
  const [outcome, setOutcome] = useState<LearnCitationOutcome>("opened");
  if (open === null) return <span>{label}</span>;
  return (
    <>
      <button
        type="button"
        className={LEARN_LINK_CLASS}
        data-markdown-copy={label}
        onClick={() => void open(citation).then(setOutcome)}
      >
        <bdi>{label}</bdi>
      </button>
      {outcome !== "opened" ? (
        <span role="status" className="text-xs text-muted-foreground">
          {" "}
          {outcome === "missing" ? (
            <T>That place isn't in this course anymore.</T>
          ) : (
            <T>That place could not be opened. Try again.</T>
          )}
        </span>
      ) : null}
    </>
  );
}
