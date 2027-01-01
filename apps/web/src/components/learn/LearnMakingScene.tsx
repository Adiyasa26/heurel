import type { LearnDraft, LearnLand } from "@heurel/contracts/learn";
import { part, plural, T, useGT } from "gt-react";
import {
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  FeatherIcon,
  LayersIcon,
  MessageCircleIcon,
  PauseIcon,
  ShieldQuestionMarkIcon,
} from "lucide-react";
import { createContext, use, useId, type ReactNode } from "react";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useLearnIslandInks } from "./learnIslandInks";
import {
  learnCourseSketch,
  learnDraftSketch,
  plainLearnSketch,
  type LearnIslandSketch,
} from "./learnIslandPaint";
import { paintLearnIslandOnce } from "./learnIslandPictures";
import { seedHash } from "./learnLibrary.logic";
import type { useLearnMaking } from "./useLearnMaking";

export const LearnMakingContext = createContext<{
  land: LearnLand | null;
  progress: ReturnType<typeof useLearnMaking>;
} | null>(null);

const routes = [
  [],
  ["M263 186 C352 244 376 206 458 190"],
  ["M238 81 C351 60 411 72 470 121", "M188 258 C302 309 373 276 449 229"],
  [
    "M267 60 C352 32 422 62 471 105",
    "M160 188 C286 227 358 220 466 190",
    "M270 300 C340 321 412 303 465 268",
  ],
];
const icons = {
  draft: FeatherIcon,
  working: FeatherIcon,
  ready: CheckIcon,
  question: MessageCircleIcon,
  approval: ShieldQuestionMarkIcon,
  limit: ClockIcon,
  failed: CircleAlertIcon,
  paused: PauseIcon,
  stopped: PauseIcon,
};

function Picture({ sketch, size }: { sketch: LearnIslandSketch; size: number }) {
  const inks = useLearnIslandInks();
  const draw = (image: HTMLImageElement) => {
    let current = true;
    void paintLearnIslandOnce({ sketch, inks, size, density: 2 }).then((url) => {
      if (current && url && image.src !== url) image.src = url;
    });
    return () => {
      current = false;
    };
  };
  return (
    <img
      ref={draw}
      alt=""
      decoding="async"
      draggable={false}
      width={size}
      height={size}
      className="shrink-0 object-contain"
    />
  );
}

function Flag() {
  return (
    <svg
      className="absolute w-36 -rotate-6 text-muted-foreground"
      viewBox="0 0 150 115"
      fill="none"
      strokeWidth="2"
      stroke="currentColor"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M13 86c15-31 45 19 62-7" strokeDasharray="2 6" opacity=".65" />
      <path d="M52 78c9-6 33-7 42 0s-29 12-39 3m9-3q12 4 24 0" opacity=".5" strokeWidth="1.5" />
      <path d="M74 79 72 18m4 57-1-54" strokeWidth="2.3" />
      <path
        d="M74 21c17-9 27 11 48 1l-11 15 11 10c-21 8-31-10-47-2Z"
        fill="var(--primary)"
        fillOpacity=".75"
        stroke="var(--primary)"
      />
      <path
        d="M81 23q13 1 25 6m-25-1 12 4m-12 1 18 5"
        stroke="var(--background)"
        opacity=".42"
        strokeWidth="1.4"
      />
      <path d="M38 51h12m-6-6v13m74 15h10m-5-5v10" strokeWidth="1.4" opacity=".62" />
    </svg>
  );
}

type Sources = LearnDraft["linkedCourses"];
function SourcesButton({
  courses,
  children,
  className,
}: {
  courses: Sources;
  children?: ReactNode;
  className?: string;
}) {
  const gt = useGT();
  const count = courses.length;
  return (
    <Popover>
      {children ? (
        <PopoverTrigger
          render={<button type="button" className={className} />}
          aria-label={gt`Show all source courses (${{ count }})`}
        >
          {children}
        </PopoverTrigger>
      ) : (
        <PopoverTrigger render={<Button size="sm" variant="ghost-muted" />}>
          <LayersIcon />
          {gt`${plural({ count }, { one: part`Uses ${{ count }} course`, other: part`Uses ${{ count }} courses` })}`}
        </PopoverTrigger>
      )}
      <PopoverPopup
        aria-label={gt`Source courses`}
        side={children ? "right" : "top"}
        width="sm"
        padding="compact"
      >
        <ul className="grid max-h-72 gap-2 overflow-auto text-sm">
          {courses.map(({ course, title }) => (
            <li key={course.courseUid ?? course.courseId} dir="auto" className="wrap-anywhere">
              {title ?? course.courseId}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
export { SourcesButton as LearnSourcesButton };

function Arrow() {
  return (
    <svg
      viewBox="0 0 88 37"
      aria-hidden="true"
      fill="none"
      stroke="var(--primary)"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6Q33 35 80 16M65 11l16 5-8 15" />
    </svg>
  );
}

function Sources({ courses, land }: { courses: Sources; land: LearnLand | null }) {
  const gt = useGT();
  const tip = useId();
  const count = courses.length;
  const size = count === 1 ? 195 : count === 2 ? 147 : 130;
  return (
    <>
      <svg
        className="absolute inset-0 text-primary opacity-90"
        aria-hidden="true"
        viewBox="0 0 1060 362"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
      >
        <defs>
          <marker
            id={tip}
            viewBox="0 0 15 15"
            refX="13"
            refY="7.5"
            markerUnits="userSpaceOnUse"
            markerWidth="17"
            markerHeight="17"
            orient="auto"
          >
            <path d="M1 1Q8 6 14 7.5Q7 9 1 14" strokeWidth="1.9" strokeLinejoin="round" />
          </marker>
        </defs>
        {routes[Math.min(count, 3)]?.map((path) => (
          <path
            key={path}
            markerEnd={`url(#${tip})`}
            strokeWidth="2.3"
            strokeDasharray="1.1 7"
            d={path}
          />
        ))}
      </svg>
      {courses.slice(0, 3).map(({ course, title }, index) => {
        const key = course.courseUid ?? course.courseId;
        const source = land?.courses.find((c) => c.courseUid === key);
        const more = count > 3 && index === 2;
        return (
          <SourcesButton
            key={key}
            courses={courses}
            className={`learn-origin learn-origin-${index}`}
          >
            {more ? (
              <span className="learn-extra">+{count - 2}</span>
            ) : (
              <Picture
                size={size}
                sketch={source ? learnCourseSketch(source) : plainLearnSketch(seedHash(key) % 7)}
              />
            )}
            <small
              dir="auto"
              className="line-clamp-2 text-sm leading-tight font-semibold wrap-anywhere text-balance"
            >
              {more ? gt`More sources` : (title ?? course.courseId)}
            </small>
          </SourcesButton>
        );
      })}
      <SourcesButton courses={courses} className="learn-origin learn-origin-count">
        <span className="learn-extra">+{count}</span>
      </SourcesButton>
      <div className="learn-handwriting learn-annotation learn-west">
        {gt`${plural({ count }, { one: part`drawing from ${{ count }} course`, other: part`drawing from ${{ count }} courses` })}`}
        <Arrow />
      </div>
    </>
  );
}

export function LearnMakingScene({
  draft,
  status = "draft",
  compact = false,
  courses: shownCourses,
  onPlan,
}: {
  draft: LearnDraft | null;
  status?: keyof typeof icons;
  compact?: boolean;
  courses?: Sources;
  onPlan?: () => void;
}) {
  const gt = useGT();
  const courses = shownCourses ?? draft?.linkedCourses ?? [];
  const context = use(LearnMakingContext);
  const land = context?.land;
  const saved = land?.drafts.find((d) => d.draftId === draft?.id);
  const finished =
    status === "ready"
      ? land?.courses.find((c) => c.courseUid === draft?.destination?.courseUid)
      : undefined;
  const sketch = learnDraftSketch({
    color: saved?.color ?? land?.next.color ?? 0,
    island: saved?.island,
  });
  const picture = finished
    ? learnCourseSketch(finished)
    : status === "ready"
      ? { ...sketch, kind: "course" as const }
      : sketch;
  const Icon = icons[status];
  const total =
    context?.progress.total ||
    saved?.island?.chapterOf.length ||
    finished?.island?.chapterOf.length ||
    0;
  const written = context?.progress.total
    ? context.progress.written
    : (saved?.island?.written ?? 0);
  const waiting = status === "approval" || status === "question";
  const label =
    status === "ready"
      ? gt`Ready to learn`
      : waiting
        ? gt`Waiting for you`
        : status === "limit"
          ? gt`Usage limit`
          : status === "failed"
            ? gt`Not finished`
            : status === "stopped"
              ? gt`Stopped`
              : status === "paused"
                ? gt`Paused`
                : status === "working"
                  ? total
                    ? gt`${{ written }} of ${{ total }} lessons written`
                    : gt`Writing`
                  : draft?.unsentTopic && !draft.topic
                    ? gt`Unsent`
                    : gt`Draft`;
  const island = (
    <>
      <Picture sketch={picture} size={compact ? 200 : 350} />
      {!saved?.island?.places.length && status !== "ready" && <Flag />}
      {!compact && (
        <span className="learn-making-chip">
          <Icon className="size-4 text-primary" />
          {label}
        </span>
      )}
    </>
  );
  if (compact) return <div className="relative grid shrink-0 place-items-center">{island}</div>;
  return (
    <div className="learn-panorama" data-sources={Math.min(courses.length, 3)} data-status={status}>
      {courses.length > 0 && <Sources courses={courses} land={land ?? null} />}
      {onPlan ? (
        <button
          type="button"
          className="learn-summit"
          onClick={onPlan}
          aria-label={gt`Course plan, ${{ label }}`}
        >
          {island}
        </button>
      ) : (
        <div className="learn-summit">{island}</div>
      )}
      <div className="learn-handwriting learn-annotation learn-east">
        {status === "ready" ? (
          <T>ready to explore</T>
        ) : waiting ? (
          <T>waiting for you</T>
        ) : status === "working" ? (
          <T>taking shape</T>
        ) : status === "draft" ? (
          land?.courses.length ? (
            <T>your next island</T>
          ) : (
            <T>your first island</T>
          )
        ) : (
          <T>your place is saved</T>
        )}
        <Arrow />
      </div>
    </div>
  );
}
