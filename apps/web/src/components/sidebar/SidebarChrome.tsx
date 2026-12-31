import { WRAPPED_ENABLED } from "@heurel/shared/wrappedEnabled";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChartNoAxesColumnIcon,
  SettingsIcon,
  GiftIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { hasMcpFailuresAtom } from "../../state/presentation";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useWrappedUnopened } from "../../state/wrappedNotice";
import { cn } from "../../lib/utils";
import { HeurelBrand } from "../HeurelBrand";
import {
  HeaderStageBackdrop,
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { readRouteLearnWorkspace } from "../learn/learnRouteWorkspace";
import {
  isSidebarUtilityPage,
  useNavigateToLibrary,
  useNavigateToMainApp,
} from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { observeResize } from "~/lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarLearnMark onBackdrop={backdropVariant !== null} />
          {isElectron ? (
            <div className="hidden items-center md:flex">
              <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
              <HistoryNavigationButton direction="forward" onBackdrop={backdropVariant !== null} />
            </div>
          ) : null}
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
    </div>
  );
});

/**
 * Heurel's brand for a page header that has no sidebar: the stage art, the mark, and history
 * navigation. `onActivate` replaces the mark's default trip back to Heurel.
 */
export function LearnHeaderBrand({
  showHistory,
  onActivate,
}: {
  showHistory: boolean;
  onActivate?: (() => void) | undefined;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const router = useRouter();
  const navigateToLearn = useNavigateToLibrary();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;
  const onBackdrop = backdropVariant !== null;

  return (
    <div
      data-learn-header-brand=""
      className={cn(
        "relative flex shrink-0 items-center gap-1 @max-[5rem]/learn-heading:hidden",
        onBackdrop && "pr-8 @max-[14rem]/learn-heading:pr-3",
      )}
    >
      {backdropVariant ? <HeaderStageBackdrop variant={backdropVariant} /> : null}
      <LearnMarkButton
        onBackdrop={onBackdrop}
        {...(onBackdrop ? {} : { className: "hover:bg-control-hover" })}
        onClick={onActivate ?? (() => void navigateToLearn(readRouteLearnWorkspace(router)?.env))}
      />
      {showHistory ? (
        <div className="relative z-10 flex items-center">
          <HistoryNavigationButton direction="back" onBackdrop={onBackdrop} />
          <HistoryNavigationButton direction="forward" onBackdrop={onBackdrop} />
        </div>
      ) : null}
      {pillLabel ? (
        <Badge
          data-environment-identification="pill"
          size="sm"
          variant="secondary"
          className="@max-[7rem]/learn-heading:hidden"
        >
          {pillLabel}
        </Badge>
      ) : null}
    </div>
  );
}

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <span className="flex px-1.5">
          <HeurelBrand />
        </span>
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className={cn(
            "[-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant={onBackdrop ? "media-navigation" : "ghost"}
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarLearnMark({ onBackdrop }: { onBackdrop: boolean }) {
  const router = useRouter();
  const navigateToLearn = useNavigateToLibrary();
  const { isMobile, setOpenMobile } = useSidebarMobile();

  return (
    <LearnMarkButton
      onBackdrop={onBackdrop}
      className="md:ml-[var(--workspace-titlebar-content-left)]"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigateToLearn(readRouteLearnWorkspace(router)?.env);
      }}
    />
  );
}

function LearnMarkButton({
  onBackdrop,
  onClick,
  className,
}: {
  onBackdrop: boolean;
  onClick: () => void;
  className?: string;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      aria-label={gt`Library`}
      onClick={onClick}
      className={cn(
        "relative z-10 flex h-7 w-fit min-w-0 shrink-0 cursor-pointer items-center overflow-hidden rounded-md px-1.5 outline-hidden ring-ring transition-colors [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-inset",
        onBackdrop ? "text-white hover:bg-white/10" : "text-foreground hover:bg-sidebar-row-hover",
        className,
      )}
    >
      <HeurelBrand />
    </button>
  );
}

interface UtilityEntry {
  readonly id: "settings" | "usage" | "wrapped";
  readonly icon: ReactNode;
  readonly label: string;
  readonly to: "/settings" | "/usage" | "/wrapped";
}

function UtilityDot({ className }: { readonly className: string }) {
  return (
    <span aria-hidden className={cn("absolute right-1 top-1 size-2 rounded-full", className)} />
  );
}

/** The app pages reached from the sidebar's footer, or from the header of a page without one. */
function useUtilityEntries(): readonly UtilityEntry[] {
  const gt = useGT();
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const [hiddenEntries] = useHiddenNavigationEntries();
  return [
    {
      id: "settings",
      icon: (
        <>
          <SettingsIcon />
          {hasMcpFailures ? <UtilityDot className="bg-warning ring-2 ring-sidebar" /> : null}
        </>
      ),
      label: gt`Settings`,
      to: "/settings",
    },
    ...(hiddenEntries.includes("usage")
      ? []
      : [
          {
            id: "usage",
            icon: <ChartNoAxesColumnIcon />,
            label: gt`Usage`,
            to: "/usage",
          } as const,
        ]),
    ...(WRAPPED_ENABLED
      ? [
          {
            id: "wrapped",
            icon: (
              <>
                <GiftIcon />
                {isWrappedUnopened ? (
                  <UtilityDot className="bg-primary ring-2 ring-sidebar" />
                ) : null}
              </>
            ),
            label: gt`Wrapped 2026`,
            to: "/wrapped",
          } as const,
        ]
      : []),
  ];
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu({ learn }: { learn: boolean }) {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const entries = useUtilityEntries();
  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    // Keep room for undo and updates at the minimum sidebar width.
    <SidebarMenu className="flex-row items-center @max-[14.5rem]:has-[[data-host-pressure]]:[&_[data-size=icon]]:max-w-6">
      {isOnUtilityPage && !learn ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton
            onClick={() => {
              closeMobileSidebar();
              void navigateToMainApp();
            }}
          >
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        entries.map(({ id, icon, label, to }) => (
          // Shrinks only when the footer row runs out of room.
          <SidebarMenuItem key={id} className="min-w-0 *:max-w-full">
            <SharedTooltipTrigger
              render={
                <SidebarMenuButton
                  aria-label={label}
                  onClick={() => {
                    closeMobileSidebar();
                    void navigate({ to });
                  }}
                  size="icon"
                >
                  {icon}
                </SidebarMenuButton>
              }
              label={label}
            />
          </SidebarMenuItem>
        ))
      )}
      <SidebarThreadUndoNotice />
      <SidebarHostPressureWarning />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

/** What the sidebar's footer offers, for the header of a page that has no sidebar. */
export function LearnHeaderUtilities() {
  const navigate = useNavigate();
  const entries = useUtilityEntries();
  return (
    <>
      <SidebarThreadUndoNotice placement="topbar" />
      <SidebarUpdateArchitectureWarning placement="topbar" />
      <SidebarHostPressureWarning placement="topbar" />
      <SidebarProviderUpdatePill placement="topbar" />
      <SidebarUpdatePill placement="topbar" />
      {entries.toReversed().map(({ id, icon, label, to }) => (
        <SharedTooltipTrigger
          key={id}
          side="bottom"
          label={label}
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={label}
              onClick={() => void navigate({ to })}
            />
          }
        >
          {icon}
        </SharedTooltipTrigger>
      ))}
    </>
  );
}

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
  learn = false,
}: {
  isElectron: boolean;
  /** Heurel keeps Settings, Usage, and updates here, without the thread and repository pages. */
  learn?: boolean;
}) {
  return (
    <SidebarFooter className="@container">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu learn={learn} />
      </div>
    </SidebarFooter>
  );
});
