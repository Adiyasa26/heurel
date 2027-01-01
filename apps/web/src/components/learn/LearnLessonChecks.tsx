import type {
  LearnCheckVerifier,
  LearnNodeDocument,
  LearnTreeNodeSummary,
} from "@heurel/contracts/learn";

import { T, useGT, Var } from "gt-react";
import {
  BookOpenIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  ListChecksIcon,
  LockIcon,
  PlusIcon,
  XCircleIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";

import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";

import { Spinner } from "~/components/ui/spinner";

import { cn } from "~/lib/utils";

import {
  isLearnCheckPassing,
  latestMainCheck,
  ungradedCheck,
  learnCheckCriteria,
  learnTwinRepCheckCriteria,
} from "./learnHandsOn.logic";

import { LearnUngradedLabel } from "./LearnUngradedLabel";

import { learnNodeVisual } from "./learnSkillTree.logic";

const CHECK_LIST_INITIAL_COUNT = 6;
const CHECK_LIST_PAGE_COUNT = 12;
const NEEDS_FIRST_INITIAL_COUNT = 2;
const NEEDS_FIRST_PAGE_COUNT = 6;
function PrerequisiteStatusIcon({ status }: { readonly status: LearnTreeNodeSummary["status"] }) {
  switch (learnNodeVisual(status)) {
    case "active":
      return (
        <CircleDotIcon
          aria-hidden="true"
          className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-primary")}
        />
      );
    case "assisted":
      return (
        <CircleDotIcon
          aria-hidden="true"
          className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-muted-foreground")}
        />
      );
    case "reading":
      return <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />;
    default:
      return <LockIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />;
  }
}

export function NeedsFirstBlock({
  unmet,
  onSelectNode,
}: {
  readonly unmet: ReadonlyArray<LearnTreeNodeSummary>;
  readonly onSelectNode: (slug: string) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(NEEDS_FIRST_INITIAL_COUNT);
  const listRef = useRef<HTMLUListElement>(null);
  const visible = unmet.slice(0, visibleCount);
  const hiddenCount = unmet.length - visible.length;
  const showMore = () => {
    const exhausting = hiddenCount <= NEEDS_FIRST_PAGE_COUNT;
    setVisibleCount((count) => count + NEEDS_FIRST_PAGE_COUNT);
    // The button unmounts on the final page; focus the list so focus isn't dropped.
    if (exhausting) listRef.current?.focus({ preventScroll: true });
  };

  return (
    <div data-testid="learn-details-prerequisites" className="flex flex-col">
      <ThreadDetailsControl
        aria-expanded={expanded}
        data-testid="learn-details-blocked"
        onClick={() => setExpanded(!expanded)}
      >
        <LockIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn(THREAD_DETAILS_PANEL_LABEL_CLASS, "min-w-0 flex-1 truncate")}>
          <T>Needs first</T>
        </span>
        {expanded ? null : (
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {unmet.length}
          </span>
        )}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            THREAD_DETAILS_PANEL_CHEVRON_CLASS,
            "transition-transform",
            !expanded && "-rotate-90",
          )}
        />
      </ThreadDetailsControl>
      {expanded ? (
        <>
          {/* ScrollArea's max-height viewport measures badly inside this scrolling card. */}
          <ul
            ref={listRef}
            tabIndex={-1}
            aria-label={gt`Prerequisites`}
            className="m-0 max-h-[9rem] list-none overflow-y-auto p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
          >
            {visible.map((prereq) => {
              const row = (
                <ThreadDetailsControl onClick={() => onSelectNode(prereq.slug)}>
                  <PrerequisiteStatusIcon status={prereq.status} />
                  <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    {prereq.title}
                  </span>
                </ThreadDetailsControl>
              );
              return <li key={prereq.slug}>{row}</li>;
            })}
          </ul>
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={showMore}
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-control-hover hover:text-foreground/80`}
            >
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <T>
                Show <Var>{Math.min(hiddenCount, NEEDS_FIRST_PAGE_COUNT)}</Var> more
              </T>
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type CheckItemState = "passed" | "failed" | "todo";

interface CheckItem {
  readonly key: string;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly state: CheckItemState;
  readonly nested?: boolean;
  readonly twinRep?: boolean;
}

/**
 * The same criteria the hands-on overlay counts, so both agree on what the check looks for. Before
 * the first run, the lesson's steps stand in as the to-do list.
 */
function resolveCheckItems(
  node: LearnNodeDocument,
  twinRepLabel: string,
): { readonly items: ReadonlyArray<CheckItem>; readonly reported: boolean } {
  const criteria = learnCheckCriteria(node);
  const items: CheckItem[] =
    criteria.length > 0
      ? criteria.map((criterion, index) => ({
          key: `criterion:${index}:${criterion.label}`,
          label: criterion.label,
          detail: criterion.detail,
          state: criterion.passed ? "passed" : "failed",
        }))
      : (node.steps ?? []).map((step) => ({
          key: `step:${step.id}`,
          label: step.title,
          detail: step.detail,
          state: step.done ? "passed" : "todo",
        }));
  const twin = learnTwinRepCheckCriteria(node);
  if (twin) {
    items.push({
      key: "twin-rep",
      label: twinRepLabel,
      detail: twin.prompt,
      state: twin.state === "pending" ? "todo" : twin.state,
      twinRep: true,
    });
    twin.criteria.forEach((criterion, index) => {
      items.push({
        key: `twin-rep:${index}:${criterion.label}`,
        label: criterion.label,
        detail: criterion.detail,
        state: criterion.passed ? "passed" : "failed",
        nested: true,
      });
    });
  }
  return { items, reported: criteria.length > 0 };
}

export function CheckListBlock({
  selected,
  node,
  locked,
  unmetTitles,
}: {
  readonly selected: LearnTreeNodeSummary;
  readonly node: LearnNodeDocument | null;
  readonly locked: boolean;
  readonly unmetTitles: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(CHECK_LIST_INITIAL_COUNT);
  const listRef = useRef<HTMLUListElement>(null);
  const { items, reported } = node
    ? resolveCheckItems(node, gt`Solo lap to master`)
    : { items: [], reported: false };
  const visibleItems = items.slice(0, visibleCount);
  const hiddenCount = items.length - visibleItems.length;
  // Steps stand in until a run reports criteria, so only a run's own lines are counted.
  const counted = items.filter(
    (item) => !item.nested && (item.twinRep ? item.state !== "todo" : reported),
  );
  const passedCount = counted.filter((item) => item.state === "passed").length;
  const failedCount = counted.length - passedCount;
  const passing = node !== null && isLearnCheckPassing(node);
  const main = node && latestMainCheck(node);
  const twinPending = main?.passed === true && !passing && failedCount === 0;

  // Until the document arrives, the tree summary keeps the row steady without guessing a result.
  const pending = node && ungradedCheck(node);
  const summary = locked ? (
    gt`Locked`
  ) : !(node ?? selected).hasCheck ? (
    gt`No check`
  ) : node === null ? (
    selected.status === "owned" ? (
      gt`Passed`
    ) : selected.hasPendingTwinRep ? (
      gt`Solo lap to master`
    ) : (
      ""
    )
  ) : pending ? (
    <LearnUngradedLabel status={pending} />
  ) : node.lastCheck === undefined ? (
    gt`Not checked`
  ) : passing ? (
    counted.length > 0 ? (
      gt`${{ passed: passedCount }}/${{ total: counted.length }} passed`
    ) : (
      gt`Passed`
    )
  ) : twinPending ? (
    gt`Solo lap to master`
  ) : failedCount > 0 ? (
    gt`${{ failed: failedCount }}/${{ total: counted.length }} failed`
  ) : (
    gt`Failed`
  );
  const summaryTone = pending
    ? "text-warning"
    : locked || !(node ?? selected).hasCheck
      ? "text-muted-foreground"
      : node === null
        ? selected.status === "owned"
          ? "text-success"
          : "text-muted-foreground"
        : node.lastCheck === undefined
          ? "text-muted-foreground"
          : passing
            ? "text-success"
            : twinPending
              ? "text-muted-foreground"
              : "text-destructive";

  const showMore = () => {
    const exhausting = hiddenCount <= CHECK_LIST_PAGE_COUNT;
    setVisibleCount((count) => count + CHECK_LIST_PAGE_COUNT);
    // The button unmounts on the final page; focus the list so focus isn't dropped.
    if (exhausting) listRef.current?.focus({ preventScroll: true });
  };

  return (
    <div data-testid="learn-check-list-section">
      <ThreadDetailsControl
        aria-expanded={expanded}
        data-testid="learn-check-list-toggle"
        multiline={pending === "timeout"}
        onClick={() => setExpanded(!expanded)}
      >
        <ListChecksIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
          <T>Check list</T>
        </span>
        <span
          data-testid="learn-check-list-summary"
          className={cn(
            "text-xs font-normal tabular-nums",
            pending === "timeout" ? "min-w-0 text-right whitespace-normal" : "shrink-0",
            summaryTone,
          )}
        >
          {summary}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            THREAD_DETAILS_PANEL_CHEVRON_CLASS,
            "transition-transform",
            !expanded && "-rotate-90",
          )}
        />
      </ThreadDetailsControl>
      {expanded ? (
        <>
          {locked && unmetTitles.length > 0 ? (
            <p className="flex items-start gap-1.5 px-2.5 pt-1 pb-1.5 text-xs text-foreground/80">
              <LockIcon
                aria-hidden="true"
                className="mt-0.5 size-3 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">
                <T>Read freely. The check unlocks once you own what this step builds on:</T>{" "}
                {unmetTitles.join(", ")}
              </span>
            </p>
          ) : null}
          {node === null ? (
            <div className="flex justify-center py-2">
              <Spinner size="xs" />
            </div>
          ) : (
            /* ScrollArea's max-height viewport measures badly inside this scrolling card. */
            <ul
              ref={listRef}
              tabIndex={-1}
              aria-label={gt`Check list`}
              data-testid="learn-check-status"
              className="m-0 flex max-h-[13.5rem] list-none flex-col gap-1.5 overflow-y-auto px-0 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
            >
              {visibleItems.map((item) => (
                <CheckListItem key={item.key} item={item} dimmed={locked} />
              ))}
              {items.length === 0 ? (
                <li className="px-2.5 text-xs text-muted-foreground">
                  {node.hasCheck ? <T>Not checked yet</T> : <T>No check for this step</T>}
                </li>
              ) : null}
            </ul>
          )}
          {main?.verifier ? <CheckVerifierNote verifier={main.verifier} /> : null}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={showMore}
              className={`flex h-8 w-full cursor-pointer items-center rounded-lg ${THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS} text-sm font-medium text-muted-foreground/70 hover:bg-control-hover hover:text-foreground/80`}
            >
              <PlusIcon aria-hidden className="size-4 shrink-0" />
              <T>
                Show <Var>{Math.min(hiddenCount, NEEDS_FIRST_PAGE_COUNT)}</Var> more
              </T>
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function CheckVerifierNote({ verifier }: { readonly verifier: LearnCheckVerifier }) {
  const gt = useGT();
  const source = (() => {
    switch (verifier) {
      case "shell":
        return gt({ context: "who checked a Learn step: its check command" })`shell`;
      case "file":
        return gt({ context: "who checked a Learn step: a saved file" })`file`;
      case "uia":
        return gt({ context: "who checked a Learn step: the app's accessibility tree" })`UI`;
      case "agent":
        return gt({ context: "who checked a Learn step: the AI tutor" })`tutor`;
      case "widget":
        return gt({ context: "who checked a Learn step: an in-lesson widget" })`widget`;
      case "quiz":
        return gt({ context: "who checked a Learn step: a quiz" })`quiz`;
    }
  })();
  return (
    <p data-testid="learn-check-verifier" className="px-2.5 pt-1 text-xs text-muted-foreground">
      {gt`Checked by: ${{ source }}`}
    </p>
  );
}

function CheckListItem({ item, dimmed }: { readonly item: CheckItem; readonly dimmed: boolean }) {
  const gt = useGT();
  const icon =
    item.state === "passed" ? (
      <CircleCheckIcon aria-label={gt`Passed`} className="mt-0.5 size-3 shrink-0 text-success" />
    ) : item.state === "failed" ? (
      <XCircleIcon aria-label={gt`Failed`} className="mt-0.5 size-3 shrink-0 text-destructive" />
    ) : item.twinRep ? (
      <CircleDotIcon
        aria-label={gt`Not passed yet`}
        className="mt-0.5 size-3 shrink-0 text-muted-foreground"
      />
    ) : (
      <CircleIcon
        aria-label={gt`Not passed yet`}
        className="mt-0.5 size-3 shrink-0 text-muted-foreground"
      />
    );
  return (
    <li
      {...(item.twinRep
        ? {
            "data-testid": "learn-check-status-twin-rep",
            "data-state": item.state === "todo" ? "pending" : item.state,
          }
        : {})}
      className={cn(
        "flex items-start gap-1.5 px-2.5 text-xs",
        item.nested && "ps-7",
        dimmed && "opacity-55",
      )}
    >
      {icon}
      <span className="min-w-0">
        <span
          className={
            item.state === "failed" || item.twinRep ? "text-foreground" : "text-muted-foreground"
          }
        >
          {item.label}
        </span>
        {item.detail && (item.twinRep || item.state === "failed") ? (
          <span className="line-clamp-2 block text-muted-foreground">{item.detail}</span>
        ) : null}
      </span>
    </li>
  );
}
