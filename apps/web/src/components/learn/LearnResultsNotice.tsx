import { Button } from "../ui/button";

export interface LearnResultsNoticeProps {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly action: string;
  /** The action runs now. */
  readonly pending?: boolean | undefined;
  readonly onAction: () => void;
}

/** One line above the course that says why nothing is saved, and what the learner can do. */
export function LearnResultsNotice(props: LearnResultsNoticeProps) {
  const { action, detail, onAction, pending = false, title } = props;
  return (
    <div role="status">
      {title} {detail}
      <Button disabled={pending} onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
