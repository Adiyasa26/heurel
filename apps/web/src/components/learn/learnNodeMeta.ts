import type {
  LearnCluster,
  LearnClusterColor,
  LearnNodeIcon,
  LearnNodeKind,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";
import { msg, type Msg } from "gt-react";
import {
  BookOpenIcon,
  BoxIcon,
  BugIcon,
  ChartColumnIcon,
  CircleHelpIcon,
  CodeIcon,
  CompassIcon,
  FlameIcon,
  GitBranchIcon,
  LayersIcon,
  type LucideIcon,
  PenLineIcon,
  SigmaIcon,
  // oxlint-disable-next-line t3code/no-sparkles-icon -- renders the course contract's `sparkles` node icon, which authors pick; it labels no control
  SparklesIcon,
  TableIcon,
  TerminalIcon,
  TrophyIcon,
  WrenchIcon,
} from "lucide-react";

export interface LearnNodeKindMeta {
  readonly icon: LearnNodeIcon;
  readonly label: string | Msg;
  readonly color: LearnClusterColor;
}

const LEARN_NODE_KIND_META = {
  article: { icon: "book", label: msg({ context: "learn node kind" })`Article`, color: "blue" },
  quiz: { icon: "help", label: msg({ context: "learn node kind" })`Quiz`, color: "violet" },
  "hands-on": {
    icon: "flame",
    label: msg({ context: "learn node kind" })`Practice`,
    color: "amber",
  },
} satisfies Record<LearnNodeKind, LearnNodeKindMeta>;

const LEARN_CAPSTONE_META: LearnNodeKindMeta = {
  icon: "trophy",
  label: msg({ context: "learn node kind" })`Capstone`,
  color: "emerald",
};

/** How a node reads on the map and in its details: its kind, or Capstone for the finale. */
export function learnNodeKindMeta(
  node: Pick<LearnTreeNodeSummary, "kind" | "role" | "handsOn" | "hasQuiz">,
): LearnNodeKindMeta {
  return node.role === "capstone"
    ? LEARN_CAPSTONE_META
    : LEARN_NODE_KIND_META[resolveLearnNodeKind(node)];
}

/** Minutes to read `markdown` at about 220 words a minute, never under one. */
export function learnReadingMinutes(markdown: string): number {
  const words = markdown.match(/\S+/g)?.length ?? 0;
  return Math.max(1, Math.round(words / 220));
}

/** The hands-on node that practices article `slug`: its declared companion, else one building on it. */
export function findLearnPracticeNode<
  Node extends Pick<
    LearnTreeNodeSummary,
    "slug" | "kind" | "role" | "handsOn" | "hasQuiz" | "companionOf" | "prerequisites"
  >,
>(nodes: ReadonlyArray<Node>, slug: string): Node | undefined {
  const practice = nodes.filter(
    (node) => node.slug !== slug && resolveLearnNodeKind(node) === "hands-on",
  );
  return (
    practice.find((node) => node.companionOf === slug) ??
    practice.find((node) => node.prerequisites?.includes(slug) === true)
  );
}

export const LEARN_NODE_ICONS = {
  book: BookOpenIcon,
  compass: CompassIcon,
  help: CircleHelpIcon,
  flame: FlameIcon,
  trophy: TrophyIcon,
  wrench: WrenchIcon,
  code: CodeIcon,
  layers: LayersIcon,
  terminal: TerminalIcon,
  table: TableIcon,
  chart: ChartColumnIcon,
  pen: PenLineIcon,
  box: BoxIcon,
  sigma: SigmaIcon,
  git: GitBranchIcon,
  bug: BugIcon,
  sparkles: SparklesIcon,
} satisfies Record<LearnNodeIcon, LucideIcon>;

export interface LearnClusterTone {
  /** A to-do token's rim and glyph, over the page background. */
  readonly rim: string;
  /** An assisted token: 50% bottom cluster fill over a neutral top background. */
  readonly half: string;
  /** A done token: the same rim over a soft fill. */
  readonly strong: string;
  /** Solid fill for a filter chip's dot and the reader's cluster mark. */
  readonly accent: string;
}

// Spelled out per color so Tailwind's scanner sees every class.
export const LEARN_CLUSTER_TONES = {
  blue: {
    rim: "border-blue-500/70 text-blue-600 dark:text-blue-400",
    half: "border-blue-500/70 bg-linear-to-t from-blue-500/22 from-50% to-background to-50% text-blue-600 dark:text-blue-300",
    strong: "border-blue-500/70 bg-blue-500/15 text-blue-600 dark:text-blue-300",
    accent: "bg-blue-500",
  },
  amber: {
    rim: "border-amber-500/70 text-amber-600 dark:text-amber-400",
    half: "border-amber-500/70 bg-linear-to-t from-amber-500/22 from-50% to-background to-50% text-amber-600 dark:text-amber-300",
    strong: "border-amber-500/70 bg-amber-500/15 text-amber-600 dark:text-amber-300",
    accent: "bg-amber-500",
  },
  emerald: {
    rim: "border-emerald-500/70 text-emerald-600 dark:text-emerald-400",
    half: "border-emerald-500/70 bg-linear-to-t from-emerald-500/22 from-50% to-background to-50% text-emerald-600 dark:text-emerald-300",
    strong: "border-emerald-500/70 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    accent: "bg-emerald-500",
  },
  violet: {
    rim: "border-violet-500/70 text-violet-600 dark:text-violet-400",
    half: "border-violet-500/70 bg-linear-to-t from-violet-500/22 from-50% to-background to-50% text-violet-600 dark:text-violet-300",
    strong: "border-violet-500/70 bg-violet-500/15 text-violet-600 dark:text-violet-300",
    accent: "bg-violet-500",
  },
  rose: {
    rim: "border-rose-500/70 text-rose-600 dark:text-rose-400",
    half: "border-rose-500/70 bg-linear-to-t from-rose-500/22 from-50% to-background to-50% text-rose-600 dark:text-rose-300",
    strong: "border-rose-500/70 bg-rose-500/15 text-rose-600 dark:text-rose-300",
    accent: "bg-rose-500",
  },
  cyan: {
    rim: "border-cyan-500/70 text-cyan-600 dark:text-cyan-400",
    half: "border-cyan-500/70 bg-linear-to-t from-cyan-500/22 from-50% to-background to-50% text-cyan-600 dark:text-cyan-300",
    strong: "border-cyan-500/70 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300",
    accent: "bg-cyan-500",
  },
  orange: {
    rim: "border-orange-500/70 text-orange-600 dark:text-orange-400",
    half: "border-orange-500/70 bg-linear-to-t from-orange-500/22 from-50% to-background to-50% text-orange-600 dark:text-orange-300",
    strong: "border-orange-500/70 bg-orange-500/15 text-orange-600 dark:text-orange-300",
    accent: "bg-orange-500",
  },
  teal: {
    rim: "border-teal-500/70 text-teal-600 dark:text-teal-400",
    half: "border-teal-500/70 bg-linear-to-t from-teal-500/22 from-50% to-background to-50% text-teal-600 dark:text-teal-300",
    strong: "border-teal-500/70 bg-teal-500/15 text-teal-600 dark:text-teal-300",
    accent: "bg-teal-500",
  },
} satisfies Record<LearnClusterColor, LearnClusterTone>;

/** A node's cluster, only when the tree actually declares it. */
export function findLearnCluster(
  tree: Pick<LearnTreeSnapshot, "clusters">,
  clusterId: string | undefined,
): LearnCluster | undefined {
  if (clusterId === undefined) return undefined;
  return tree.clusters?.find((cluster) => cluster.id === clusterId);
}
