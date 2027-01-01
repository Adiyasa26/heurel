import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { useGT, T } from "gt-react";
import {
  GripIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  KeyboardIcon,
  CloudOffIcon,
  ArrowUpCircleIcon,
  BlocksIcon,
} from "lucide-react";
import { navigateHistory, useCanNavigateHistory } from "~/navigationHistory";
import { useDesktopUpdateState } from "~/state/desktopUpdate";
import { useEnvironmentConnected } from "~/state/environments";
import { hasMcpFailuresAtom } from "~/state/presentation";
import { useWrappedUnopened } from "~/state/wrappedNotice";
import { useUtilityEntries } from "../sidebar/SidebarChrome";
import { SidebarHostPressureWarning } from "../sidebar/SidebarHostPressureWarning";
import { SidebarUpdateArchitectureWarning } from "../sidebar/SidebarUpdatePill";
import { useUpdateEverything } from "../sidebar/useUpdateEverything";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function LearnCorner({
  environmentId,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly children?: React.ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const entries = useUtilityEntries();
  const back = useCanNavigateHistory("back");
  const forward = useCanNavigateHistory("forward");
  const connected = useEnvironmentConnected(environmentId);
  const failures = useAtomValue(hasMcpFailuresAtom);
  const unopened = useWrappedUnopened();
  const app = useDesktopUpdateState();
  const updates = useUpdateEverything(null);
  const waiting =
    updates.hasUpdates ||
    app?.status === "downloaded" ||
    app?.status === "available" ||
    app?.status === "manual" ||
    failures ||
    (unopened && entries.some((e) => e.id === "wrapped"));
  return (
    <>
      <SidebarUpdateArchitectureWarning placement="topbar" />
      <SidebarHostPressureWarning placement="topbar" />
      {!connected && (
        <SharedTooltipTrigger
          side="bottom"
          label={gt`Connection lost`}
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Connection lost`}
              onClick={() =>
                void navigate({ to: "/settings/access", search: { machine: environmentId } })
              }
            />
          }
        >
          <CloudOffIcon className="text-warning-foreground" />
        </SharedTooltipTrigger>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button size="icon-sm" variant="ghost-muted" aria-label={gt`More`} title={gt`More`} />
          }
        >
          <GripIcon />
          {waiting && (
            <span
              className="absolute top-0.5 right-0.5 size-1.75 rounded-full bg-warning"
              aria-label={gt`Needs attention`}
            />
          )}
        </MenuTrigger>
        <MenuPopup align="end">
          {children}
          {entries.map(({ id, icon, label, to }) => (
            <MenuItem key={id} onClick={() => void navigate({ to })}>
              <span className="relative">{icon}</span>
              {label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem onClick={() => void navigate({ to: "/settings/about" })}>
            <ArrowUpCircleIcon />
            <T>App updates</T>
          </MenuItem>
          <MenuItem onClick={() => void navigate({ to: "/settings/providers" })}>
            <BlocksIcon />
            <T>Provider updates</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={!back} onClick={() => navigateHistory("back")}>
            <ArrowLeftIcon />
            <T>Back</T>
          </MenuItem>
          <MenuItem disabled={!forward} onClick={() => navigateHistory("forward")}>
            <ArrowRightIcon />
            <T>Forward</T>
          </MenuItem>
          <MenuItem onClick={() => void navigate({ to: "/settings/keybindings" })}>
            <KeyboardIcon />
            <T>Keyboard shortcuts</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}
