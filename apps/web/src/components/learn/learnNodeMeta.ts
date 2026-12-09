import type {
  LearnCluster,
  LearnClusterColor,
  LearnNodeIcon,
  LearnNodeKind,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { resolveLearnNodeKind } from "@t3tools/shared/learnTree";
import { msg } from "gt-react";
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
  readonly label: string;
  readonly color: LearnClusterColor;
}

const LEARN_NODE_KIND_META = {
  article: { icon: "book", label: msg("Article", { $context: "learn node kind" }), color: "blue" },
  quiz: { icon: "help", label: msg("Quiz", { $context: "learn node kind" }), color: "violet" },
  "hands-on": {
    icon: "flame",
    label: msg("Hands-on", { $context: "learn node kind" }),
    color: "amber",
  },
} satisfies Record<LearnNodeKind, LearnNodeKindMeta>;

const LEARN_CAPSTONE_META: LearnNodeKindMeta = {
  icon: "trophy",
  label: msg("Capstone", { $context: "learn node kind" }),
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
  /** Soft icon surface: fill, border, and glyph color. */
  readonly surface: string;
  /** Full-strength surface for the node the learner is working on. */
  readonly strong: string;
  readonly badge: string;
  /** Solid fill for a hub's top stripe and a filter chip's dot. */
  readonly accent: string;
}

// Spelled out per color so Tailwind's scanner sees every class.
export const LEARN_CLUSTER_TONES = {
  blue: {
    surface: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
    strong: "border-blue-500/70 bg-blue-500/15 text-blue-600 dark:text-blue-300",
    badge: "border-blue-500/25 bg-blue-500/8 text-blue-700 dark:text-blue-300",
    accent: "bg-blue-500",
  },
  amber: {
    surface: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    strong: "border-amber-500/70 bg-amber-500/15 text-amber-600 dark:text-amber-300",
    badge: "border-amber-500/25 bg-amber-500/8 text-amber-700 dark:text-amber-300",
    accent: "bg-amber-500",
  },
  emerald: {
    surface: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    strong: "border-emerald-500/70 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
    badge: "border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300",
    accent: "bg-emerald-500",
  },
  violet: {
    surface: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
    strong: "border-violet-500/70 bg-violet-500/15 text-violet-600 dark:text-violet-300",
    badge: "border-violet-500/25 bg-violet-500/8 text-violet-700 dark:text-violet-300",
    accent: "bg-violet-500",
  },
  rose: {
    surface: "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
    strong: "border-rose-500/70 bg-rose-500/15 text-rose-600 dark:text-rose-300",
    badge: "border-rose-500/25 bg-rose-500/8 text-rose-700 dark:text-rose-300",
    accent: "bg-rose-500",
  },
  cyan: {
    surface: "border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400",
    strong: "border-cyan-500/70 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300",
    badge: "border-cyan-500/25 bg-cyan-500/8 text-cyan-700 dark:text-cyan-300",
    accent: "bg-cyan-500",
  },
  orange: {
    surface: "border-orange-500/30 bg-orange-500/10 text-orange-600 dark:text-orange-400",
    strong: "border-orange-500/70 bg-orange-500/15 text-orange-600 dark:text-orange-300",
    badge: "border-orange-500/25 bg-orange-500/8 text-orange-700 dark:text-orange-300",
    accent: "bg-orange-500",
  },
  teal: {
    surface: "border-teal-500/30 bg-teal-500/10 text-teal-600 dark:text-teal-400",
    strong: "border-teal-500/70 bg-teal-500/15 text-teal-600 dark:text-teal-300",
    badge: "border-teal-500/25 bg-teal-500/8 text-teal-700 dark:text-teal-300",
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
