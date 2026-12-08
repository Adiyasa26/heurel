import type {
  DesktopLearnObservationDecision,
  DesktopLearnObservationGrantSummary,
  DesktopLearnPendingObservationRequest,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { EyeIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { desktopLearnOverlay } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("textarea, input, select, [contenteditable]:not([contenteditable='false'])") !==
      null
  );
}

/**
 * Asks the learner before the tutor looks at the locked window. Enter allows once and Escape
 * denies, unless the key belongs to a focused control or a field the learner is typing in.
 */
export function LearnObservationConsentChip({
  request,
  className,
}: {
  readonly request: DesktopLearnPendingObservationRequest;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const title = request.liveTitle || request.appName;
  const resolve = (decision: DesktopLearnObservationDecision) =>
    void desktopLearnOverlay.resolveObservationRequest({
      requestId: request.requestId,
      decision,
    });

  let hint: string | null = null;
  switch (request.askReason) {
    case "document-changed":
      hint = gt("Window changed. Confirm before sharing");
      break;
    case "not-foreground":
      hint = gt("Target window was in the background");
      break;
    case "minimized":
      hint = gt("Target window was minimized");
      break;
    case "foreground-unknown":
      hint = gt("Foreground window unavailable");
      break;
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isTypingTarget(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      resolve("deny");
      return;
    }
    // A focused button handles Enter itself, so Enter on Deny still denies.
    if (event.key !== "Enter" || event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    resolve("allow-once");
  };

  const chipRef = useRef<HTMLDivElement | null>(null);
  const allowOnceRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRequestIdRef = useRef<string | null>(null);
  // Focuses Allow once once per prompt, so re-renders (the focus timer ticks every second) never
  // pull focus back from Deny or For this session, nor out of a field the learner is typing in.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus to a newly shown consent prompt
  useEffect(() => {
    if (request.requestId === lastFocusedRequestIdRef.current) return;
    lastFocusedRequestIdRef.current = request.requestId;
    const active = document.activeElement;
    if (isTypingTarget(active) || (chipRef.current?.contains(active) ?? false)) return;
    allowOnceRef.current?.focus({ preventScroll: true });
  }, [request.requestId]);

  return (
    <div
      role="group"
      aria-label={gt("Tutor wants to look at {title}", { title })}
      ref={chipRef}
      data-testid="learn-observation-consent"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg",
        className,
      )}
      onKeyDown={handleKeyDown}
    >
      <div className="flex min-w-0 items-start gap-2">
        <EyeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="truncate text-sm font-medium">
            {gt("Tutor wants to look at {title}", { title })}
          </p>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
          {request.reason ? (
            <p className="truncate text-xs text-muted-foreground">{request.reason}</p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          ref={allowOnceRef}
          size="xs"
          variant="default"
          onClick={() => resolve("allow-once")}
        >
          <T>Allow once</T>
        </Button>
        {request.canGrantSession ? (
          <Button size="xs" variant="outline" onClick={() => resolve("allow-session")}>
            <T>For this session</T>
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" onClick={() => resolve("deny")}>
          <T>Deny</T>
        </Button>
      </div>
    </div>
  );
}

/** A static green dot while the tutor may look at a window; clicking it stops sharing. */
export function LearnObservationShareDot({
  grant,
}: {
  readonly grant: DesktopLearnObservationGrantSummary;
}) {
  const gt = useGT();
  const label = gt("Stop sharing with tutor");
  return (
    <SharedTooltipTrigger
      label={gt("Sharing {title} with tutor · click to stop", { title: grant.title })}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          data-testid="learn-observation-share-dot"
          onClick={(event) => {
            event.stopPropagation();
            void desktopLearnOverlay.revokeObservationGrant();
          }}
        />
      }
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-success" />
    </SharedTooltipTrigger>
  );
}
