import { msg, part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  Clock3Icon,
  CompassIcon,
  FlameIcon,
  FolderIcon,
  LayersIcon,
  ListFilterIcon,
  LocateFixedIcon,
  type LucideIcon,
  MinusIcon,
  PlusIcon,
  RouteIcon,
  ScanIcon,
  SlidersHorizontalIcon,
  TrophyIcon,
  WaypointsIcon,
  WrenchIcon,
} from "lucide-react";
import { useState } from "react";
import { HeurelLogo } from "../HeurelLogo";
import { cn } from "~/lib/utils";

export interface LearnCoursePreviewState {
  readonly title?: string | null;
  readonly goal?: string | null;
  readonly outcome?: string | null;
  readonly background?: string | null;
  readonly depth?: "quick" | "standard" | "deep" | null;
  readonly weeklyHours?: number | null;
  readonly includeExercises?: boolean | null;
  readonly tool?: string | null;
  readonly toolFamiliarity?: "never" | "some" | "regular" | null;
  readonly toolInstalled?: boolean | null;
  readonly include?: ReadonlyArray<string>;
  readonly exclude?: ReadonlyArray<string>;
  readonly activeField?:
    | "goal"
    | "outcome"
    | "background"
    | "depth"
    | "pace"
    | "constraints"
    | "tool"
    | "toolFamiliarity"
    | "toolInstalled"
    | null;
}

type Depth = NonNullable<LearnCoursePreviewState["depth"]>;
type View = "path" | "graph";

// Coordinates are percentages of the graph. Each route visits indices in the same node list.
type Point = readonly [
  x: number,
  y: number,
  cluster: "gold" | "blue" | "teal",
  exercise?: LucideIcon,
];
const positions: Record<Depth, readonly Point[]> = {
  quick: [
    [40, 3, "gold"],
    [68, 25, "gold", WrenchIcon],
    [49, 50, "gold"],
    [28, 73, "gold", FlameIcon],
    [55, 97, "gold"],
  ],
  standard: [
    [42, 0, "gold"],
    [22, 18, "gold", FlameIcon],
    [69, 12, "gold", WrenchIcon],
    [43, 33, "gold"],
    [84, 35, "gold"],
    [58, 51, "blue", WrenchIcon],
    [27, 62, "blue"],
    [78, 72, "blue"],
    [43, 82, "blue", CircleHelpIcon],
    [57, 100, "blue"],
  ],
  deep: [
    [42, 0, "gold"],
    [16, 12, "gold", WrenchIcon],
    [51, 15, "gold", CircleHelpIcon],
    [80, 7, "gold", FlameIcon],
    [31, 28, "gold"],
    [69, 29, "gold"],
    [12, 44, "blue", FlameIcon],
    [49, 42, "blue", WrenchIcon],
    [87, 43, "blue", CircleHelpIcon],
    [29, 56, "blue"],
    [66, 56, "blue"],
    [12, 73, "teal", FlameIcon],
    [48, 70, "teal", FlameIcon],
    [85, 71, "teal", WrenchIcon],
    [32, 87, "teal"],
    [68, 86, "teal"],
    [51, 100, "teal"],
  ],
};

const routes = {
  quick: [{ label: msg("Direct path · ~5 steps"), steps: [0, 1, 2, 3, 4] }],
  standard: [
    { label: msg("Recommended path"), steps: [0, 1, 3, 5, 6, 8, 9] },
    { label: msg("Core focus"), steps: [0, 2, 4, 5, 7, 9] },
  ],
  deep: [
    { label: msg("Recommended path"), steps: [0, 2, 4, 7, 10, 12, 14, 16] },
    { label: msg("Foundations"), steps: [0, 1, 4, 6, 11, 14, 16] },
    { label: msg("Practice focus"), steps: [0, 3, 5, 8, 10, 13, 15, 16] },
    { label: msg("Deep mastery"), steps: [0, 2, 5, 7, 9, 10, 12, 15, 16] },
  ],
};

export const courseEstimates = {
  quick: { steps: positions.quick.length, hours: 8 },
  standard: { steps: positions.standard.length, hours: 20 },
  deep: { steps: positions.deep.length, hours: 40 },
};

function graphEdges(depth: Depth) {
  const edges = new Map<string, { from: number; to: number }>();
  for (const { steps } of routes[depth]) {
    steps.slice(1).forEach((to, index) => {
      const from = steps[index]!;
      edges.set(`${from}-${to}`, { from, to });
    });
  }
  return [...edges.values()];
}

const edges = {
  quick: graphEdges("quick"),
  standard: graphEdges("standard"),
  deep: graphEdges("deep"),
};

function CourseMap({
  state,
  depth,
  graph,
  steps,
  selected,
  onSelect,
}: {
  state: LearnCoursePreviewState;
  depth: Depth;
  graph: boolean;
  steps: readonly number[];
  selected: number;
  onSelect: (id: number) => void;
}) {
  const gt = useGT();
  const nodes = positions[depth];
  const background = state.background?.trim();
  const bridge = background ? gt`From: ${{ background }}` : null;
  const outcome = state.outcome?.trim();
  return (
    <div
      className="learn-course-preview-map"
      data-view={graph ? "graph" : "path"}
      data-depth={depth}
    >
      <div className="learn-course-preview-plot">
        {graph ? (
          <svg
            aria-hidden="true"
            className="absolute size-full overflow-visible"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {edges[depth].map(({ from, to }) => {
              const [x1, y1] = nodes[from]!;
              const [x2, y2] = nodes[to]!;
              const active = steps[steps.indexOf(to) - 1] === from;
              return (
                <line
                  key={`${from}-${to}`}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  data-active={active}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
        ) : (
          <span aria-hidden="true" className="learn-course-preview-stem" />
        )}
        {nodes.map(([x, y, cluster, exercise], id) => {
          const index = steps.indexOf(id);
          if (!graph && index < 0) return null;
          const start = id === 0;
          const end = id === nodes.length - 1;
          const practice = state.includeExercises !== false ? exercise : undefined;
          const Icon = start
            ? CompassIcon
            : end
              ? TrophyIcon
              : (practice ?? (id % 2 ? BookOpenIcon : LayersIcon));
          const planned = graph ? y >= 60 && !end : index >= steps.length - 3;
          const label = start
            ? gt`Start here`
            : end
              ? gt`Capstone`
              : practice
                ? gt({ context: "learn node kind" })`Practice`
                : gt({ context: "learn node kind" })`Article`;
          const detail = start ? bridge : end ? outcome : null;
          const token = (
            <>
              <svg
                aria-hidden="true"
                className="absolute inset-0 size-full overflow-visible"
                viewBox="0 0 48 48"
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray={planned && !graph ? "4 3" : undefined}
              >
                {practice ? (
                  <polygon points="24,1 44,12.5 44,35.5 24,47 4,35.5 4,12.5" />
                ) : (
                  <rect x="1" y="1" width="46" height="46" rx="7.5" />
                )}
              </svg>
              <Icon aria-hidden="true" className="relative size-1/2" />
            </>
          );
          return (
            <div
              key={`${x},${y}`}
              className="learn-course-preview-node"
              style={{
                left: graph ? `${x}%` : "50%",
                top: graph ? `${y}%` : `${(100 * index) / (steps.length - 1)}%`,
              }}
              data-cluster={cluster}
              data-node={id}
              data-kind={start ? "start" : end ? "end" : practice ? "practice" : "concept"}
              data-active={index >= 0}
              data-planned={planned}
            >
              {graph ? (
                <span className="learn-course-preview-token">{token}</span>
              ) : (
                <button
                  type="button"
                  className="learn-course-preview-token"
                  aria-pressed={selected === id}
                  aria-label={`${index + 1}. ${label}`}
                  onClick={() => onSelect(id)}
                >
                  {token}
                  <span className="learn-course-preview-number">{index + 1}</span>
                </button>
              )}
              {start && <span className="learn-course-preview-start">{label}</span>}
              {planned && !end && (
                <span className="learn-course-preview-planned">{gt`Planned`}</span>
              )}
              {start && !graph && (
                <span className="learn-course-preview-open">
                  {gt`Open`}
                  <ArrowUpRightIcon className="size-3" aria-hidden="true" />
                </span>
              )}
              {(end || detail) && (
                <span
                  className="learn-course-preview-caption"
                  data-highlight={
                    start ? state.activeField === "background" : state.activeField === "outcome"
                  }
                >
                  {end && (
                    <span className="block truncate font-medium text-foreground">{label}</span>
                  )}
                  {detail && <span className="block truncate">{detail}</span>}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GraphDetails({ count }: { count: number }) {
  const gt = useGT();
  return (
    <div className="divide-y divide-border/70 font-medium text-foreground">
      <div className="flex items-center gap-2 p-3">
        <ListFilterIcon className="size-4" />
        {gt`Filters`}
        <ChevronDownIcon className="ml-auto size-3" />
      </div>
      <div className="flex items-center gap-2 p-3">
        <FolderIcon className="size-4" />
        {gt`Project`}
        <span className="ml-auto rounded-full bg-muted px-2 text-muted-foreground">0/{count}</span>
      </div>
      <div className="flex items-center gap-2 p-3">
        <SlidersHorizontalIcon className="size-4" />
        {gt`Graph settings`}
        <ChevronDownIcon className="ml-auto size-3" />
      </div>
      <div
        className="flex items-center justify-between p-3 text-muted-foreground"
        aria-hidden="true"
      >
        <MinusIcon className="size-3.5" />
        69%
        <PlusIcon className="size-3.5" />
        <ScanIcon className="size-3.5" />
        <LocateFixedIcon className="size-3.5" />
      </div>
    </div>
  );
}

function BriefChips({ label, values }: { label: string; values: readonly string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 font-medium">{label}</span>
      {[...new Set(values)].map((value) => (
        <span key={value} className="max-w-full truncate rounded-md bg-muted px-1.5 py-0.5">
          {value}
        </span>
      ))}
    </div>
  );
}

export function LearnCoursePreview({
  state,
  className,
}: {
  state: LearnCoursePreviewState;
  className?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const [view, setView] = useState<View>("path");
  const [choice, setChoice] = useState<{ depth: Depth; index: number; node: number } | null>(null);
  const { activeField, weeklyHours: hours, include = [], exclude = [] } = state;
  const depth = state.depth ?? "standard";
  const paths = routes[depth];
  const index = choice?.depth === depth ? choice.index : 0;
  const selected = paths[index]!;
  const node = choice?.depth === depth ? choice.node : 0;
  const graph = view === "graph";
  const tool = state.tool?.trim();
  const [, , cluster, exercise] = positions[depth][node]!;
  const practice = state.includeExercises !== false && exercise;
  const ToolIcon = state.toolFamiliarity === "never" ? CompassIcon : WrenchIcon;
  const title = state.title?.trim() || state.goal?.trim() || gt`Your course`;
  const weeks =
    hours && hours > 0 && Number.isFinite(hours)
      ? Math.ceil(courseEstimates[depth].hours / hours)
      : null;
  return (
    <div
      className={cn(
        "learn-course-preview flex h-full min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-border bg-card text-2xs leading-snug text-muted-foreground",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <HeurelLogo
          className="size-5 text-foreground"
          markColor="currentColor"
          backgroundColor="transparent"
        />
        <div
          className="learn-course-preview-title min-w-0 flex-1 truncate text-base text-foreground"
          data-highlight={activeField === "goal"}
        >
          {title}
        </div>
        <div className="flex max-w-full rounded-full border border-border/70 bg-muted/60 p-0.5">
          {(["path", "graph"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className="flex min-w-0 items-center gap-1 rounded-full px-2 py-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              {value === "path" ? (
                <RouteIcon aria-hidden="true" className="size-3" />
              ) : (
                <WaypointsIcon aria-hidden="true" className="size-3" />
              )}
              <span className="truncate">{value === "path" ? gt`Path` : gt`Graph`}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="learn-course-preview-meta flex flex-wrap gap-1.5 px-4 pt-2 pb-3">
        <span data-highlight={activeField === "depth"}>
          {depth === "quick" ? gt`Quick` : depth === "deep" ? gt`Deep` : gt`Standard`}
        </span>
        {weeks && hours && (
          <span data-highlight={activeField === "pace"}>
            <Clock3Icon aria-hidden="true" className="size-3" />
            {gt`${{ hours }}h/wk · ~${plural({ weeks }, { one: part`${{ weeks }} week`, other: part`${{ weeks }} weeks` })}`}
          </span>
        )}
        {tool && (
          <span
            className="max-w-full"
            data-highlight={
              activeField === "tool" ||
              activeField === "toolInstalled" ||
              activeField === "toolFamiliarity"
            }
          >
            <ToolIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{tool}</span>
            {state.toolInstalled === false && (
              <span className="shrink-0 text-primary before:mr-1 before:content-['·']">{gt`Includes setup`}</span>
            )}
          </span>
        )}
      </div>
      <div className="learn-course-preview-canvas grid gap-3 border-t border-border/70 p-4">
        <CourseMap
          state={state}
          depth={depth}
          graph={graph}
          steps={selected.steps}
          selected={node}
          onSelect={(node) => setChoice({ depth, index, node })}
        />
        <div className="min-w-0 self-center overflow-hidden rounded-xl border border-border bg-card shadow-md">
          {graph && <GraphDetails count={positions[depth].length} />}
          <div
            className={cn("p-2", graph && "border-t border-border/70")}
            data-highlight={activeField === "depth" || activeField === "pace"}
          >
            {!graph && (
              <div className="flex items-center gap-2 px-2 py-1.5 font-medium text-foreground">
                <RouteIcon aria-hidden="true" className="size-4" />
                {gt({ context: "a learning path through the course map" })`Path`}
              </div>
            )}
            <div className="learn-course-preview-paths grid gap-1">
              {paths.map((path, index) => (
                <button
                  key={path.label}
                  type="button"
                  aria-label={m(path.label)}
                  aria-pressed={selected === path}
                  onClick={() => setChoice({ depth, index, node: 0 })}
                  className="flex min-w-0 items-start gap-1.5 rounded-lg px-2 py-1.5 text-left wrap-anywhere hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-primary/8 aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-primary/30 aria-pressed:ring-inset"
                >
                  <RouteIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className={cn(selected === path && "font-semibold text-foreground")}>
                      {m(path.label)}
                    </span>
                    {selected === path && !graph && (
                      <>
                        <span className="mt-1 block tabular-nums">{gt`${{ done: 0 }} of ${{ total: path.steps.length }} done`}</span>
                        <span
                          className="learn-course-preview-ticks mt-1.5 block h-1 rounded-full"
                          style={{ backgroundSize: `${100 / path.steps.length}% 100%` }}
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
          {!graph && (
            <div className="space-y-2 border-t border-border/70 p-3">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <LayersIcon aria-hidden="true" className="size-4" />
                {gt`Node`}
                <span className="ml-auto text-muted-foreground">
                  {selected.steps.indexOf(node) + 1}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5">
                  {practice ? (
                    <FlameIcon className="size-3" />
                  ) : (
                    <BookOpenIcon className="size-3" />
                  )}
                  {practice
                    ? gt({ context: "learn node kind" })`Practice`
                    : gt({ context: "learn node kind" })`Article`}
                </span>
                <span
                  className="size-2 shrink-0 rounded-full bg-(--cluster)"
                  data-cluster={cluster}
                />
                <span className="truncate">
                  {node === 0
                    ? tool || gt`Start here`
                    : node === positions[depth].length - 1
                      ? gt`Capstone`
                      : m(selected.label)}
                </span>
              </div>
            </div>
          )}
          {(include.length > 0 || exclude.length > 0) && (
            <div
              className="space-y-2 border-t border-border/70 p-3"
              data-highlight={activeField === "constraints"}
            >
              {include.length > 0 && <BriefChips label={gt`Focus`} values={include} />}
              {exclude.length > 0 && <BriefChips label={gt`Skip`} values={exclude} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
