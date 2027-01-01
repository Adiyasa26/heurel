import type {
  LearnCluster,
  LearnClusterColor,
  LearnNodeIcon,
  LearnNodeKind,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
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
  // oxlint-disable-next-line heurel/no-sparkles-icon -- renders the course contract's `sparkles` node icon, which authors pick; it labels no control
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

/** A node's cluster, only when the tree actually declares it. */
export function findLearnCluster(
  tree: Pick<LearnTreeSnapshot, "clusters">,
  clusterId: string | undefined,
): LearnCluster | undefined {
  if (clusterId === undefined) return undefined;
  return tree.clusters?.find((cluster) => cluster.id === clusterId);
}
