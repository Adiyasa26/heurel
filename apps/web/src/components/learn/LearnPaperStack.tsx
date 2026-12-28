import { useGT } from "gt-react";
import {
  CircleAlertIcon,
  FeatherIcon,
  MessageCircleIcon,
  PauseIcon,
  ShieldQuestionIcon,
  SquarePenIcon,
} from "lucide-react";
import { type LearnPaperStatus, seedHash } from "./learnLibrary.logic";
import type { CSSProperties, ReactNode } from "react";

export interface LearnPaperStackProps {
  readonly seed: string;
  readonly materialCount?: number;
  /** Null until the course has a name: the label stays blank paper. */
  readonly title: string | null;
  /** Null while nothing is saved yet: the folder makes no claim. */
  readonly status: LearnPaperStatus | null;
  /** Who is planning or writing the course. */
  readonly agent?: { readonly icon: ReactNode; readonly label: string } | undefined;
  readonly size: "desk" | "shelf" | "compact";
}

export function paperStatusLabel(status: LearnPaperStatus, gt: ReturnType<typeof useGT>) {
  switch (status) {
    case "unsent":
      return gt({ context: "course draft whose topic was not sent to the tutor" })`Unsent`;
    case "working":
      return gt`Working`;
    case "approval":
      return gt`Needs your OK`;
    case "question":
      return gt`Your tutor has a question`;
    case "paused":
      return gt`Paused`;
    case "failed":
      return gt`Needs attention`;
    default:
      return gt`Draft`;
  }
}

const marks = {
  unsent: SquarePenIcon,
  draft: SquarePenIcon,
  working: FeatherIcon,
  approval: ShieldQuestionIcon,
  question: MessageCircleIcon,
  paused: PauseIcon,
  failed: CircleAlertIcon,
};
const boards = ["#334f73", "#496253", "#825a32", "#934d38", "#395761", "#664361"];
const notes = ["#ffeb9a", "#f9edcc", "#cee6d7", "#f6d7ca", "#cce1f1"];

export function LearnPaperStack({
  seed,
  title,
  status,
  agent,
  size,
  materialCount = 0,
}: LearnPaperStackProps) {
  const gt = useGT();
  const hash = seedHash(seed);
  const thick =
    status === "working" ||
    status === "approval" ||
    status === "question" ||
    status === "paused" ||
    status === "failed";
  const Mark = status ? marks[status] : null;
  const board = boards[hash % boards.length];
  const note = {
    backgroundColor: notes[(hash >>> 8) % notes.length],
    rotate: `${(hash & 128 ? 1 : -1) * (size === "compact" ? 0.8 : 2 + ((hash >>> 24) % 3))}deg`,
  };
  const mark = status && Mark && (
    <>
      <Mark aria-hidden="true" />
      <span className="min-w-0 truncate">{paperStatusLabel(status, gt)}</span>
    </>
  );
  // No agent has the draft until its topic is sent.
  const maker = agent && status && status !== "unsent" && (
    <span className="learn-paper-agent">
      {agent.icon}
      <span className="truncate">{agent.label}</span>
    </span>
  );
  if (size === "compact") {
    return (
      <span className="learn-paper-stack" data-status={status ?? "unsaved"} data-size={size}>
        <span className="learn-paper-pile" style={{ "--board": board } as CSSProperties}>
          <span className="learn-pile-sheets" aria-hidden="true">
            {Array.from({ length: thick ? 6 : 5 }, (_, index) => (
              <span key={index} />
            ))}
          </span>
          <span className="learn-pile-note surface-grain" style={note}>
            <span dir="auto" className="learn-pile-title">
              {title}
            </span>
            <span className="learn-pile-status">
              {mark}
              {maker}
            </span>
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className="learn-paper-stack" data-status={status ?? "unsaved"} data-size={size}>
      <span className="learn-paper-block" style={{ backgroundColor: board }}>
        <span className="learn-paper-edges" aria-hidden="true">
          {Array.from({ length: thick ? 14 : 4 + materialCount }, (_, index) => (
            <span key={index} />
          ))}
        </span>
        <span className="learn-paper-face">
          <span className="learn-folder-note surface-grain" style={note}>
            <span dir="auto">{title}</span>
          </span>
          <span className="learn-folder-meta">
            <span className="learn-folder-chip">{mark || "\u00a0"}</span>
            {maker}
          </span>
        </span>
      </span>
    </span>
  );
}
