import { T } from "gt-react";
import {
  CheckIcon,
  ChevronsRightIcon,
  CircleDotIcon,
  ClockIcon,
  ContrastIcon,
  LockIcon,
} from "lucide-react";
import { Badge } from "~/components/ui/badge";

const statuses = {
  owned: {
    Icon: CheckIcon,
    label: <T context="status of a module passed solo">Mastered</T>,
    variant: "success",
  },
  assisted: {
    Icon: ContrastIcon,
    label: <T context="status of a module passed with help">Assisted</T>,
    variant: "outline",
  },
  active: {
    Icon: CircleDotIcon,
    label: <T context="status of an unlocked module not yet passed">Active</T>,
    variant: "info",
  },
  locked: {
    Icon: LockIcon,
    label: <T>Locked</T>,
    variant: "outline",
  },
  skipped: {
    Icon: ChevronsRightIcon,
    label: <T context="status of a module the learner went past">Skipped</T>,
    variant: "outline",
  },
  due: {
    Icon: ClockIcon,
    label: <T>Review due</T>,
    variant: "warning",
  },
} as const;

type Status = keyof typeof statuses;

export function LearnNodeStatusIcon({
  status,
  className,
  strokeWidth,
}: {
  readonly status: Status;
  readonly className?: string;
  readonly strokeWidth?: number;
}) {
  const { Icon } = statuses[status];
  return <Icon aria-hidden="true" className={className} strokeWidth={strokeWidth} />;
}

export function LearnNodeStatus({ status }: { readonly status: Status }) {
  const { label, variant } = statuses[status];
  return (
    <Badge size="control" variant={variant}>
      <LearnNodeStatusIcon status={status} />
      {label}
    </Badge>
  );
}
