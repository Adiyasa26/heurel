import type { LearnPathPlace } from "@heurel/client-runtime/state/learn-path";
import type { LearnTreeNodeSummary } from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { EllipsisIcon, Link2Icon, LockIcon, PlayIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import type { LearnConnectedBuildsOnLink } from "./learnConnectedCourses.logic";
import { learnLessonState } from "./learnMapLessonPaint";
import { LEARN_PATH_TEXT } from "./learnPathMeasure";
import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import type { LearnCourseWriting } from "./LearnStagedBuildBar";

export function LearnPathLesson({
  step,
  selected,
  next,
  fresh,
  passedEarly,
  goal,
  inRoute,
  muted,
  writing,
  link,
  onShared,
  needs,
  jump,
}: {
  step: LearnPathPlace & { data: SkillTokenNodeData; radius: number };
  selected: boolean;
  next: boolean;
  fresh: boolean;
  passedEarly: boolean;
  goal: boolean;
  inRoute: boolean;
  muted: boolean;
  writing: LearnCourseWriting | null | undefined;
  link: LearnConnectedBuildsOnLink | undefined;
  onShared: (link: LearnConnectedBuildsOnLink) => void;
  needs: readonly LearnTreeNodeSummary[];
  jump: (slug: string) => void;
}) {
  const gt = useGT();
  const { slug, caption, side, x, y, data, radius } = step;
  const { entry, upNext: now, onExtras, onOpen } = data;
  const { node, role, done } = entry;
  const state = learnLessonState(data);
  const planned = state === "planned";
  const locked = state === "locked";
  const kind = resolveLearnNodeKind(node);
  const type =
    role === "capstone"
      ? gt`Final project`
      : kind === "quiz"
        ? gt`Quiz`
        : kind === "hands-on"
          ? gt`Hands-on`
          : gt`Lesson`;
  const chapter = writing?.progress?.next.slugs.includes(slug) ? writing : null;
  const status =
    node.readiness === "needs-repair"
      ? gt`Needs repair`
      : planned
        ? chapter?.working
          ? gt`Being written`
          : gt`Planned`
        : node.mistakeCount
          ? gt`Mistakes: ${{ count: node.mistakeCount }}`
          : data.due
            ? gt`Review due`
            : node.checkChangedSincePass
              ? gt`Changed`
              : data.skipped
                ? gt`Skipped`
                : passedEarly
                  ? gt`Passed alone`
                  : goal
                    ? done
                      ? gt`Goal reached`
                      : gt`Your goal`
                    : state === "helped"
                      ? gt`Assisted`
                      : done
                        ? gt`Understood`
                        : locked
                          ? gt`Locked`
                          : gt`Ready`;
  const kicker = now
    ? gt`${{ start: fresh ? gt`Start here` : gt`Now` }} · ${{ type }}`
    : next
      ? gt`Next · ${{ type }}`
      : locked || status === gt`Understood`
        ? type
        : gt`${{ type }} · ${{ status }}`;
  const reason =
    locked && data.unmetTitles.length
      ? gt`Needs ${{ lesson: data.unmetTitles.join(", ") }}`
      : status;
  const label = gt`${{ title: node.title }}, ${{ type }}, ${{ reason }}`;
  const size = radius * 2 + 32;
  const top =
    y -
    ((now ? LEARN_PATH_TEXT.now.lift : LEARN_PATH_TEXT.lesson.lift) * (y - caption.top)) /
      LEARN_PATH_TEXT.now.lift;
  return (
    <div
      data-testid="learn-skill-node"
      data-in-route={inRoute}
      data-role={role}
      data-kind={kind}
      data-cluster={node.cluster}
      className={cn("group/step", muted && "opacity-55 hover:opacity-100 focus-within:opacity-100")}
      onContextMenu={(e) => {
        if (onExtras) {
          e.preventDefault();
          onExtras();
        }
      }}
    >
      <button
        type="button"
        data-node-key={slug}
        data-slug={slug}
        data-status={node.status}
        data-readiness={node.readiness}
        data-done={done || undefined}
        data-state={state}
        aria-label={label}
        aria-current={now ? "step" : undefined}
        aria-pressed={selected}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (
            onExtras &&
            (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
          ) {
            event.preventDefault();
            onExtras();
          }
        }}
        className="absolute grid -translate-1/2 place-items-center rounded-full group-hover/step:outline group-hover/step:-outline-offset-1 group-hover/step:outline-(--path-muted)"
        style={{
          left: x,
          top: y,
          width: Math.max(40, 2 * radius),
          height: Math.max(40, 2 * radius),
        }}
      >
        <canvas
          width={0}
          height={0}
          data-picture={slug}
          aria-hidden="true"
          className="pointer-events-none absolute max-w-none"
          style={{ width: size, height: size }}
        />
      </button>
      <div
        className={cn(
          "absolute flex flex-col gap-0.75 overflow-hidden [content-visibility:auto]",
          side === "left" ? "items-end text-right" : "items-start text-left",
        )}
        style={{
          left: caption.left,
          top,
          width: caption.right - caption.left,
          maxHeight: caption.bottom - top,
          containIntrinsicHeight: `auto ${caption.bottom - top}px`,
        }}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className={cn(
            "learn-path-cut flex max-w-full flex-col gap-0.75 text-inherit",
            side === "left" ? "items-end text-right" : "items-start text-left",
          )}
          onClick={onOpen}
        >
          <span
            className={cn(
              "flex max-w-full items-center gap-1 text-xs/4.5 font-medium text-(--path-muted)",
              now && "learn-path-emphasis font-semibold text-(--path-strong)",
            )}
          >
            {locked && <LockIcon className="size-3 shrink-0" />}
            <span data-testid={now ? "learn-up-next" : undefined} className="truncate">
              {kicker}
            </span>
          </span>
          <span
            dir="auto"
            className={cn(
              "line-clamp-3 max-w-full text-balance wrap-anywhere group-hover/step:underline group-hover/step:decoration-1 group-hover/step:underline-offset-4",
              now
                ? cn(
                    "font-serif font-normal tracking-tight",
                    node.title.length > LEARN_PATH_TEXT.longTitle
                      ? "learn-path-long"
                      : "learn-path-now",
                  )
                : "learn-path-name font-semibold tracking-tight",
              locked && "font-medium text-(--path-muted)",
              next && "text-(--path-strong)",
            )}
          >
            {node.title}
          </span>
        </button>
        <div
          className={cn(
            "flex max-w-full items-center gap-1 text-xs/6 text-(--path-muted)",
            now && "pt-2.5",
          )}
        >
          {now && (
            <button
              type="button"
              onClick={onOpen}
              tabIndex={-1}
              className="flex h-9 min-w-0 items-center gap-2 rounded-lg bg-(--home-flag) px-4 learn-path-emphasis font-bold text-(--home-ink) shadow-sm"
            >
              <PlayIcon className="size-3.5 shrink-0 fill-current" />
              <span className="truncate">{fresh ? <T>Start</T> : <T>Resume</T>}</span>
            </button>
          )}
          {planned && chapter?.primaryAction && (
            <button
              type="button"
              className="truncate hover:underline"
              disabled={chapter.primaryAction.disabled}
              onClick={chapter.primaryAction.onClick}
            >
              {chapter.primaryAction.label}
            </button>
          )}
          {needs.map((need) => (
            <button
              type="button"
              key={need.slug}
              className="truncate hover:underline"
              onClick={() => jump(need.slug)}
            >{gt`Needs ${{ lesson: need.title }}`}</button>
          ))}
          {locked && !needs.length && data.unmetTitles.length > 0 && (
            <button
              type="button"
              className="invisible truncate group-hover/step:visible group-focus-within/step:visible"
              onClick={onExtras}
            >
              {reason}
            </button>
          )}
          {link && (
            <button
              type="button"
              className="flex min-w-0 items-center gap-1 hover:underline"
              onClick={() => onShared(link)}
            >
              <Link2Icon className="size-3.5 shrink-0" />
              <span dir="auto" className="truncate">
                {link.courseTitle}
              </span>
            </button>
          )}
          {role === "side" && !link && !needs.length && (
            <span className="truncate">
              <T>Side path</T>
            </span>
          )}
          {onExtras && (
            <button
              type="button"
              className="invisible grid size-6 shrink-0 place-items-center rounded-full group-hover/step:visible group-focus-within/step:visible hover:bg-foreground/10 pointer-coarse:visible"
              aria-label={gt`Lesson actions for ${{ title: node.title }}`}
              onClick={onExtras}
            >
              <EllipsisIcon className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
