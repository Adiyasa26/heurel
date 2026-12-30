import type { LearnCitation } from "@heurel/shared/learnCitations";
import { T } from "gt-react";
import { createContext, use, useState } from "react";

import { LEARN_LINK_CLASS } from "./LearnSourceLink";

/** Opens a place in the course on screen. False when the course does not have it. */
export type OpenLearnCitation = (citation: LearnCitation) => Promise<boolean>;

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
  const [isMissing, setIsMissing] = useState(false);
  if (open === null) return <span>{label}</span>;
  return (
    <>
      <button
        type="button"
        className={LEARN_LINK_CLASS}
        data-markdown-copy={label}
        onClick={() => void open(citation).then((opened) => setIsMissing(!opened))}
      >
        <bdi>{label}</bdi>
      </button>
      {isMissing ? (
        <span role="status" className="text-xs text-muted-foreground">
          {" "}
          <T>That place isn't in this course anymore.</T>
        </span>
      ) : null}
    </>
  );
}
