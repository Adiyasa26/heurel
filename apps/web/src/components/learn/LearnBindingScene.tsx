import { T, useGT } from "gt-react";
import { LearnBookStanding, LearnShelfPlank } from "./LearnBookSpine";
import { LearnPaperStack, type LearnPaperStackProps } from "./LearnPaperStack";

/** A stack of course papers beside the book it turns into. */
export function LearnBindingScene({
  seed,
  bookSeed,
  title,
  total,
  agent,
  status,
}: {
  seed: string;
  bookSeed: string;
  title: string | null;
  total: number;
  agent: LearnPaperStackProps["agent"];
  status: "working" | "approval" | "question" | "failed" | "ready" | "paused" | "stopped";
}) {
  const gt = useGT();
  const name = title ?? gt`Your course`;
  return (
    <div aria-hidden="true" className="learn-binding" data-status={status}>
      <div className="learn-binding-row">
        <div className="learn-binding-papers">
          <LearnPaperStack
            seed={seed}
            title={title}
            status={status === "ready" ? null : status === "stopped" ? "draft" : status}
            agent={agent}
            size="desk"
          />
        </div>
        <div className="learn-binding-sign">
          <span>
            {status === "ready" ? (
              <T>all bound!</T>
            ) : status === "failed" ? (
              <T>still loose pages</T>
            ) : (
              <T>these pages become this book</T>
            )}
          </span>
          <svg viewBox="0 0 80 34" fill="none">
            <path d="M3 9c17 17 42 21 68 10" />
            <path d="M59 14l13 4.500-7 12" />
          </svg>
        </div>
        <div className="learn-binding-book">
          <LearnBookStanding seed={bookSeed} title={name} total={total} />
        </div>
      </div>
      <LearnShelfPlank />
    </div>
  );
}
