import { type DesktopLearnTargetWindow, learnTargetAppNamesMatch } from "@t3tools/contracts";
import { T } from "gt-react";
import { AppWindowIcon, CheckIcon, RefreshCwIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useRef, useState } from "react";

import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { desktopLearnOverlay } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

export interface LearnTargetSelection {
  readonly appName: string;
  readonly windowId?: string | undefined;
}

/** The app's own icon from the desktop host, or a generic window glyph when it has none. */
export function TargetAppIcon({
  iconDataUrl,
  className,
}: {
  readonly iconDataUrl: string | null | undefined;
  readonly className?: string;
}) {
  if (iconDataUrl) {
    return (
      <img
        src={iconDataUrl}
        alt=""
        aria-hidden="true"
        className={cn("size-4 shrink-0 rounded-sm object-contain", className)}
      />
    );
  }
  return (
    <AppWindowIcon
      aria-hidden="true"
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    />
  );
}

/** The open windows a session can lock to, scanned each time the menu opens. */
function useLearnTargetWindows() {
  const [windows, setWindows] = useState<readonly DesktopLearnTargetWindow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(0);
  const refresh = async () => {
    const request = ++requestRef.current;
    setLoading(true);
    const next = await desktopLearnOverlay.listTargetWindows().catch(() => []);
    if (request !== requestRef.current) return;
    setWindows(next);
    setLoading(false);
  };
  return { windows, loading, refresh };
}

function isSelectedWindow(
  window: DesktopLearnTargetWindow,
  selected: LearnTargetSelection | null,
  windows: readonly DesktopLearnTargetWindow[],
): boolean {
  if (selected === null) return false;
  if (
    selected.windowId !== undefined &&
    windows.some((candidate) => candidate.id === selected.windowId)
  ) {
    return window.id === selected.windowId;
  }
  return (
    windows.find((candidate) => learnTargetAppNamesMatch(selected.appName, candidate.appName)) ===
    window
  );
}

export interface LearnTargetWindowMenuProps {
  /** The trigger element, such as a `Button`, that `MenuTrigger` renders. */
  readonly trigger: ReactElement;
  readonly children: ReactNode;
  readonly selected: LearnTargetSelection | null;
  readonly onPick: (window: DesktopLearnTargetWindow) => void;
  /** The row under the separator that drops the pick, such as "Unlock". */
  readonly reset: { readonly label: ReactNode; readonly onSelect: () => void } | null;
  readonly align?: "start" | "center" | "end";
  /** Matches the popup to a full-width trigger, like the details panel rows. */
  readonly fitTrigger?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

/** Picks the app window a Hands-On session follows; shared by the workspace header and overlays. */
export function LearnTargetWindowMenu({
  trigger,
  children,
  selected,
  onPick,
  reset,
  align = "start",
  fitTrigger = false,
  onOpenChange,
}: LearnTargetWindowMenuProps) {
  const { windows, loading, refresh } = useLearnTargetWindows();
  const list = windows ?? [];

  return (
    <Menu
      onOpenChange={(open) => {
        onOpenChange?.(open);
        if (open) void refresh();
      }}
    >
      <MenuTrigger render={trigger}>{children}</MenuTrigger>
      <MenuPopup
        align={align}
        className={fitTrigger ? "w-(--anchor-width)" : "w-72 max-w-[calc(100vw-2rem)]"}
      >
        {loading && list.length === 0 ? (
          <div
            role="status"
            className="flex min-h-7 items-center gap-2 px-2 text-sm text-muted-foreground"
          >
            <Spinner size="xs" />
            <T>Scanning open windows…</T>
          </div>
        ) : list.length === 0 ? (
          <div className="flex min-h-7 items-center px-2 text-sm text-muted-foreground">
            <T>No other app windows found</T>
          </div>
        ) : (
          list.map((window) => (
            <MenuItem key={window.id} onClick={() => onPick(window)}>
              <TargetAppIcon iconDataUrl={window.iconDataUrl} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{window.appName}</span>
                <span className="truncate text-xs text-muted-foreground">{window.title}</span>
              </span>
              {isSelectedWindow(window, selected, list) ? (
                <CheckIcon aria-hidden="true" className="size-3.5 text-foreground" />
              ) : null}
            </MenuItem>
          ))
        )}
        <MenuItem closeOnClick={false} disabled={loading} onClick={() => void refresh()}>
          <RefreshCwIcon />
          <T>Refresh</T>
        </MenuItem>
        {reset ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={reset.onSelect}>{reset.label}</MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
