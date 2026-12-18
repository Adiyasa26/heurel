import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { linkVertical } from "d3-shape";

export const TOKEN_SIZE = 44;
export const RANK_GAP = 120;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 1.6;

export type BenchStatus = "owned" | "active" | "reading" | "locked";

export interface BenchNode {
  readonly id: string;
  readonly label: string;
  readonly rank: number;
  readonly status: BenchStatus;
  /** Token center. */
  readonly x: number;
  readonly y: number;
}

export interface BenchEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  /** SVG path data, shared by both renderers so they draw the same curves. */
  readonly path: string;
  readonly sx: number;
  readonly sy: number;
  readonly tx: number;
  readonly ty: number;
}

export interface BenchGraph {
  readonly nodes: ReadonlyArray<BenchNode>;
  readonly edges: ReadonlyArray<BenchEdge>;
  readonly byId: ReadonlyMap<string, BenchNode>;
  readonly bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "Closures",
  "Generics",
  "Streams",
  "Recursion",
  "Hooks",
  "Effects",
  "Schemas",
  "Layers",
  "Queues",
  "Graphs",
  "Parsers",
  "Caching",
];
const STATUSES: ReadonlyArray<BenchStatus> = ["owned", "active", "reading", "locked"];

interface SimNode extends SimulationNodeDatum {
  id: string;
  rank: number;
}

/**
 * A layered prerequisite DAG of `count` steps, placed by a seeded d3-force run so every renderer
 * and every round sees identical coordinates.
 */
export function buildBenchGraph(count: number, seed = 1): BenchGraph {
  const random = mulberry32(seed);
  const perRank = Math.max(3, Math.round(Math.sqrt(count) * 1.4));
  const simNodes: SimNode[] = [];
  const links: Array<{ source: string; target: string }> = [];
  for (let i = 0; i < count; i++) {
    const rank = Math.floor(i / perRank);
    const column = i % perRank;
    simNodes.push({
      id: `n${i}`,
      rank,
      x: (column - perRank / 2) * 70 + random() * 10,
      y: rank * RANK_GAP,
    });
    if (rank === 0) continue;
    const prereqs = 1 + (random() < 0.45 ? 1 : 0);
    const used = new Set<number>();
    for (let p = 0; p < prereqs; p++) {
      const fromRank = random() < 0.8 ? rank - 1 : Math.floor(random() * rank);
      const start = fromRank * perRank;
      const end = Math.min(count, start + perRank) - 1;
      const source = start + Math.floor(random() * (end - start + 1));
      if (used.has(source)) continue;
      used.add(source);
      links.push({ source: `n${source}`, target: `n${i}` });
    }
  }

  const simulation = forceSimulation(simNodes)
    .randomSource(mulberry32(seed + 1))
    .force(
      "link",
      forceLink<SimNode, SimulationLinkDatum<SimNode>>(links.map((entry) => ({ ...entry })))
        .id((node) => node.id)
        .distance(RANK_GAP)
        .strength(0.15),
    )
    .force("charge", forceManyBody<SimNode>().strength(-160).distanceMax(400))
    .force("collide", forceCollide<SimNode>(TOKEN_SIZE * 0.9))
    .force("x", forceX<SimNode>(0).strength(0.04))
    .force("y", forceY<SimNode>((node) => node.rank * RANK_GAP).strength(1))
    .stop();
  for (let i = 0; i < 300; i++) simulation.tick();

  const nodes: BenchNode[] = simNodes.map((node, index) => ({
    id: node.id,
    label: `${index + 1}. ${WORDS[index % WORDS.length]} ${Math.floor(index / WORDS.length) + 1}`,
    rank: node.rank,
    status: STATUSES[Math.floor(random() * STATUSES.length)] ?? "locked",
    x: Math.round(node.x ?? 0),
    y: Math.round(node.y ?? 0),
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const link = linkVertical();
  const half = TOKEN_SIZE / 2;
  const edges: BenchEdge[] = links.map(({ source, target }) => {
    const s = byId.get(source)!;
    const t = byId.get(target)!;
    const sx = s.x;
    const sy = s.y + half;
    const tx = t.x;
    const ty = t.y - half;
    return {
      id: `${source}-${target}`,
      source,
      target,
      path: link({ source: [sx, sy], target: [tx, ty] }) ?? "",
      sx,
      sy,
      tx,
      ty,
    };
  });
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - 70);
    maxX = Math.max(maxX, node.x + 70);
    minY = Math.min(minY, node.y - half);
    maxY = Math.max(maxY, node.y + half + 24);
  }
  return { nodes, edges, byId, bounds: { minX, minY, maxX, maxY } };
}

/** Fit the whole map, clamped to the map's zoom range, like the production Fit. */
export function fitView(graph: BenchGraph, width: number, height: number, pad = 40): View {
  const { minX, minY, maxX, maxY } = graph.bounds;
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(
      MIN_ZOOM,
      Math.min((width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY)),
    ),
  );
  return {
    zoom,
    x: width / 2 - ((minX + maxX) / 2) * zoom,
    y: height / 2 - ((minY + maxY) / 2) * zoom,
  };
}

/** Slugs whose incident edges light up when `selected` is chosen: its prerequisites and unlocks. */
export function incidentEdgeIds(graph: BenchGraph, selected: string | null): ReadonlySet<string> {
  if (selected === null) return new Set();
  return new Set(
    graph.edges
      .filter((edge) => edge.source === selected || edge.target === selected)
      .map((e) => e.id),
  );
}

export const STATUS_STYLE: Readonly<
  Record<BenchStatus, { fill: string; stroke: string; text: string }>
> = {
  owned: { fill: "#16a34a", stroke: "#15803d", text: "#0f172a" },
  active: { fill: "#2563eb", stroke: "#1d4ed8", text: "#0f172a" },
  reading: { fill: "#f8fafc", stroke: "#2563eb", text: "#0f172a" },
  locked: { fill: "#e2e8f0", stroke: "#94a3b8", text: "#64748b" },
};
export const EDGE_COLOR = "rgba(15, 23, 42, 0.3)";
export const EDGE_HIGHLIGHT = "#2563eb";
export const SELECT_RING = "#f59e0b";
export const LABEL_FONT = "500 11px system-ui, sans-serif";
