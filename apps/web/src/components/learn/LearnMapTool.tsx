import type { LucideIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function MapTool({
  label,
  icon: Icon,
  onClick,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      side="left"
      label={label}
      render={<Button size="icon-sm" variant="ghost-muted" aria-label={label} onClick={onClick} />}
    >
      <Icon />
    </SharedTooltipTrigger>
  );
}
