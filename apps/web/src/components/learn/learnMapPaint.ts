import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import type { LearnConnectedMapFrame } from "./learnConnectedCourses.logic";
import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import { learnNodeKindMeta } from "./learnNodeMeta";
import type { Viewport, XYPosition } from "./LearnMapSurface";
import {
  learnMapResultMark,
  learnSkillTreeLod,
  type LearnMapResultMark,
  type LearnSkillTreeLayoutEdge,
} from "./learnSkillTree.logic";

export interface SkillEdgeData extends Record<string, unknown> {
  readonly edge: LearnSkillTreeLayoutEdge;
  /** Unique map keys of the endpoints (matching `SkillTokenNodeData.id`). */
  readonly fromKey: string;
  readonly toKey: string;
  readonly graph: boolean;
  readonly connected: boolean;
  readonly crossCourse?: boolean | undefined;
  /** Fixed world-space start point used for merged cross-course lines from a closed course card. */
  readonly fromPoint?: { readonly x: number; readonly y: number } | undefined;

  /** Outside the active route: hidden with the steps it joins. */
  readonly offRoute: boolean;
  readonly dimmed: boolean;
}

// Preserve parallel links' signed bend as their endpoints move or cross.
function graphPath(
  path: Path2D,
  edge: LearnSkillTreeLayoutEdge,
  x: number,
  y: number,
  tx: number,
  ty: number,
) {
  path.moveTo(x, y);
  const [a, control, b] = edge.points;
  if (!a || !control || !b) {
    path.lineTo(tx, ty);
    return;
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const bend = (dx * (control.y - a.y) - dy * (control.x - a.x)) / (Math.hypot(dx, dy) || 1);
  const scale = bend / (Math.hypot(tx - x, ty - y) || 1);
  const cx = (x + tx) / 2 - (ty - y) * scale;
  const cy = (y + ty) / 2 + (tx - x) * scale;
  path.quadraticCurveTo(cx, cy, tx, ty);
}

// Match curveBumpY while keeping the label clearance attached to the source.
function rankedPath(
  path: Path2D,
  edge: LearnSkillTreeLayoutEdge,
  x: number,
  y: number,
  tx: number,
  ty: number,
) {
  path.moveTo(x, y);
  const source = edge.points[0]!;
  for (let i = 1; i < edge.points.length; i++) {
    const p = edge.points[i]!;
    const last = i === edge.points.length - 1;
    const label = i === 1 && p.x === source.x;
    const nx = last ? tx : label ? x : p.x;
    const ny = last ? ty : label ? y + (p.y - source.y) : p.y;
    const mid = (y + ny) / 2;
    path.bezierCurveTo(x, mid, nx, mid, nx, ny);
    x = nx;
    y = ny;
  }
}

type Positions = ReadonlyMap<string, XYPosition>;
const cell = 96;
export function indexMap(nodes: readonly SkillTokenNodeData[]) {
  const cells = new Map<string, SkillTokenNodeData[]>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const { x, y, size } = n.entry;
    const radius = (size * n.nodeScale) / 2;
    for (
      let i = Math.floor((x + size / 2 - radius) / cell);
      i <= Math.floor((x + size / 2 + radius) / cell);
      i++
    )
      for (
        let j = Math.floor((y + size / 2 - radius) / cell);
        j <= Math.floor((y + size / 2 + radius) / cell);
        j++
      ) {
        const key = i + "," + j;
        const list = cells.get(key) ?? [];
        list.push(n);
        cells.set(key, list);
      }
  }
  return {
    byId,
    hit(x: number, y: number, livePositions: Positions) {
      const list = livePositions.size
        ? nodes
        : cells.get(Math.floor(x / cell) + "," + Math.floor(y / cell));
      return list?.findLast(({ id, entry, nodeScale, offRoute }) => {
        const pos = livePositions.get(id) ?? entry;
        return (
          !offRoute &&
          Math.max(Math.abs(x - pos.x - entry.size / 2), Math.abs(y - pos.y - entry.size / 2)) <=
            (entry.size * nodeScale) / 2
        );
      });
    },
  };
}

export function mapPalette(canvas: HTMLCanvasElement) {
  const css = getComputedStyle(canvas);
  const color = (name: string, fallback: string) =>
    css.getPropertyValue("--" + name).trim() || fallback;
  const colors = new Map<string, string>();
  return {
    ink: color("foreground", "#222"),
    paper: color("background", "#fff"),
    card: color("card", "#fff9ea"),
    primary: color("primary", "#2563eb"),
    success: color("success", "#16a34a"),
    muted: color("muted-foreground", "#71717a"),
    frameBorder: color("muted-foreground", "#655845"),
    border: color("border", "#d4d4d8"),

    font: css.fontFamily,
    tone(name: string) {
      let c = colors.get(name);
      if (!c) {
        c = color(
          "color-" + name + "-500",
          (
            {
              blue: "#3b82f6",
              amber: "#f59e0b",
              emerald: "#10b981",
              violet: "#8b5cf6",
              rose: "#f43f5e",
              cyan: "#06b6d4",
              orange: "#f97316",
              teal: "#14b8a6",
            } as Record<string, string>
          )[name] ?? "#3b82f6",
        );
        colors.set(name, c);
      }
      return c;
    },
  };
}
/** World font size so overview/landmark labels render at least 12px tall on screen. */
export function overviewCanvasLabelFontSize(zoom: number, isWaypoint: boolean, labels: string) {
  if (learnSkillTreeLod(zoom) !== "overview") return 15;
  return labels !== "all" || isWaypoint ? Math.max(15, 12 / zoom) : 15;
}

function paintCanvasResultBadge(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  mark: LearnMapResultMark,
  alpha: number,
  palette: ReturnType<typeof mapPalette>,
  surface: string,
) {
  if (mark === "none") return;
  ctx.globalAlpha = 1;
  ctx.fillStyle = surface;
  ctx.beginPath();
  ctx.arc(bx, by, 9.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha;
  if (mark === "alone") {
    ctx.fillStyle = palette.success;
    ctx.beginPath();
    ctx.arc(bx, by, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(bx - 3.5, by + 0.2);
    ctx.lineTo(bx - 1, by + 2.8);
    ctx.lineTo(bx + 3.8, by - 2.6);
    ctx.stroke();
    return;
  }
  if (mark === "helped") {
    // Half-filled contrast disc matching the DOM assisted badge, clearly distinct from passed alone.
    ctx.fillStyle = surface;
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = palette.ink;
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
    ctx.fill();
    return;
  }
  // mark === "unknown": neutral bordered "?" badge so unavailable results never read as 0 / none.
  ctx.fillStyle = surface;
  ctx.strokeStyle = palette.muted;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = palette.ink;
  ctx.font = "600 11px " + palette.font;
  ctx.fillText("?", bx, by + 0.5, 12);
}

export function paintMap(
  ctx: CanvasRenderingContext2D,
  view: Viewport,
  size: { width: number; height: number },
  nodes: readonly SkillTokenNodeData[],
  edges: readonly SkillEdgeData[],
  index: ReturnType<typeof indexMap>,
  palette: ReturnType<typeof mapPalette>,
  livePositions: Positions | null,
  compact: boolean,
  dragging?: string,
  frames: readonly LearnConnectedMapFrame[] = [],
) {
  const { width, height } = size;
  if (!width || !height) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(width * dpr),
    h = Math.round(height * dpr);
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
    ctx.canvas.width = w;
    ctx.canvas.height = h;
  }
  const z = view.zoom;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(dpr * z, 0, 0, dpr * z, view.x * dpr, view.y * dpr);
  const left = -view.x / z - 64,
    top = -view.y / z - 64,
    right = left + width / z + 128,
    bottom = top + height / z + 128;

  // Paint open connected-course frames FIRST so frames never cover edges, tokens, or labels.
  if (frames.length > 0) {
    ctx.setLineDash([]);
    ctx.lineWidth = Math.max(2.5, 1.75 / z);
    for (const frame of frames) {
      if (
        frame.x + frame.width < left ||
        frame.x > right ||
        frame.y + frame.height < top ||
        frame.y > bottom
      )
        continue;
      ctx.beginPath();
      ctx.roundRect(frame.x, frame.y, frame.width, frame.height, 24);
      ctx.globalAlpha = 1;
      ctx.fillStyle = palette.card;
      ctx.fill();
      ctx.strokeStyle = palette.frameBorder;
      ctx.stroke();
    }
  }

  ctx.lineCap = "round";
  const batches = new Map<
    string,
    { path: Path2D; color: string; alpha: number; weight: number; dash: "none" | "rel" | "cross" }
  >();
  for (const {
    edge,
    fromKey,
    toKey,
    fromPoint,
    graph,
    connected,
    crossCourse,
    dimmed,
    offRoute,
  } of edges) {
    if (offRoute) continue;
    const b = index.byId.get(toKey)?.entry;
    if (!b) continue;
    const a = fromPoint ? undefined : index.byId.get(fromKey)?.entry;
    if (!fromPoint && !a) continue;
    const start = fromPoint ?? livePositions?.get(fromKey) ?? a!;
    const end = livePositions?.get(toKey) ?? b;
    const x = fromPoint ? start.x : start.x + a!.size / 2,
      y = fromPoint ? start.y : start.y + a!.size / 2,
      tx = end.x + b.size / 2,
      ty = end.y + b.size / 2;
    if (
      Math.max(x, tx) < left ||
      Math.min(x, tx) > right ||
      Math.max(y, ty) < top ||
      Math.min(y, ty) > bottom
    )
      continue;
    const dash: "none" | "rel" | "cross" = crossCourse
      ? "cross"
      : edge.relationship
        ? "rel"
        : "none";
    const strong = graph ? connected : edge.highlightKind === "prereq";
    const color =
      dash !== "none" || (!graph && (strong || edge.walked)) ? palette.primary : palette.ink;
    const weight = crossCourse
      ? strong
        ? Math.max(2.75, 2 / z)
        : 1.75
      : strong
        ? dash !== "none"
          ? 2.5
          : 2
        : dash !== "none"
          ? 1.5
          : graph
            ? 1.25
            : 1.5;
    const alpha =
      (dimmed ? 0.2 : 1) *
      (crossCourse
        ? strong
          ? 0.95
          : 0.2
        : strong
          ? dash !== "none" || !graph
            ? 1
            : 0.8
          : dash !== "none" || edge.highlightKind === "unlocks"
            ? 0.5
            : edge.walked
              ? 0.6
              : 0.3);
    const key = `${color}/${weight}/${alpha}/${dash}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { path: new Path2D(), color, alpha, weight, dash };
      batches.set(key, batch);
    }
    if (crossCourse) {
      batch.path.moveTo(x, y);
      if (Math.abs(tx - x) >= Math.abs(ty - y)) {
        const mx = (x + tx) / 2;
        batch.path.bezierCurveTo(mx, y, mx, ty, tx, ty);
      } else {
        const my = (y + ty) / 2;
        batch.path.bezierCurveTo(x, my, tx, my, tx, ty);
      }
    } else if (graph) {
      graphPath(batch.path, edge, x, y, tx, ty);
    } else {
      rankedPath(batch.path, edge, x, start.y + a!.size, tx, end.y);
    }
  }
  for (const { path, color, alpha, weight, dash } of batches.values()) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = weight;
    if (dash === "cross") {
      // Scale dash & gap with stroke width so round caps never close the gap down to 12% zoom.
      const dashScale = Math.max(1, weight / 2.75);
      ctx.setLineDash([10 * dashScale, 7 * dashScale]);
    } else {
      ctx.setLineDash(dash === "rel" ? [5, 4] : []);
    }
    ctx.stroke(path);
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  if (!compact) return;
  const overview = learnSkillTreeLod(z) === "overview";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const data of nodes) {
    const { id, entry, selected, spotlight, offRoute, dimmed, nodeScale, neighbor, labels } = data;
    const { node, size: side } = entry;
    if (selected || spotlight || offRoute || dragging === id) continue;
    const pos = livePositions?.get(id) ?? entry;
    const x = pos.x + side / 2,
      y = pos.y + side / 2,
      r = (side * nodeScale) / 2;
    if (
      x + entry.labelWidth / 2 < left ||
      x - entry.labelWidth / 2 > right ||
      y < top ||
      y > bottom
    )
      continue;
    const alpha = dimmed ? 0.35 : 1;
    const surface = data.courseSourceId ? palette.card : palette.paper;
    const tone = palette.tone(data.cluster?.color ?? learnNodeKindMeta(node).color);
    ctx.beginPath();
    const article = resolveLearnNodeKind(node) === "article";
    if (article) ctx.roundRect(x - r, y - r, 2 * r, 2 * r, r * 0.3);
    else {
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 0.85, y - r / 2);
      ctx.lineTo(x + r * 0.85, y + r / 2);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r * 0.85, y + r / 2);
      ctx.lineTo(x - r * 0.85, y - r / 2);
      ctx.closePath();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = surface;
    ctx.fill();
    ctx.lineWidth = Math.max(neighbor ? 2 : 1.5, 0.85 / z);
    if (dimmed) {
      ctx.strokeStyle = surface;
      ctx.stroke();
    }
    ctx.fillStyle = tone;
    ctx.globalAlpha = alpha * (overview ? 0.34 : 0.18);
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = tone;
    ctx.stroke();
    if (article && !overview) {
      ctx.beginPath();
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x - 7, y - 6);
      ctx.lineTo(x - 7, y + 5);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x + 7, y + 5);
      ctx.lineTo(x + 7, y - 6);
      ctx.lineTo(x, y - 5);
      ctx.lineTo(x, y + 6);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (!overview) {
      const bx = x + r * 0.7;
      const by = y + r * 0.7;
      const mark = learnMapResultMark(node, entry.done, data.resultMark);
      if (data.due || node.mistakeCount || node.readiness === "needs-repair") {
        ctx.globalAlpha = 1;
        ctx.fillStyle = palette.paper;
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = palette.ink;
        ctx.font = "500 13px " + palette.font;
        ctx.fillText(data.due ? "\u25f7" : "!", bx, by, 14);
      } else if (node.status === "locked" && !data.courseSourceId) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = palette.paper;
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(bx - 5, by - 1, 10, 7, 1);
        ctx.moveTo(bx - 3, by - 1);
        ctx.arc(bx, by - 2, 3, Math.PI, Math.PI * 2);
        ctx.lineTo(bx + 3, by - 1);
        ctx.stroke();
      } else if (mark !== "none") {
        paintCanvasResultBadge(ctx, bx, by, mark, alpha, palette, surface);
      }
    }
    const isWaypoint = Boolean(node.landmark || entry.role === "capstone");
    if (
      (labels !== "focus" || neighbor) &&
      (!overview || labels === "all" || neighbor || isWaypoint)
    ) {
      const fontSize = overviewCanvasLabelFontSize(z, isWaypoint, labels);
      ctx.font = (isWaypoint ? "600 " : "500 ") + fontSize + "px " + palette.font;
      const labelY = y + r + 8 + fontSize / 2;
      const maxWidth = overview ? Math.max(entry.labelWidth, 96 / z) : entry.labelWidth;
      const label = (text: string, cy: number) => {
        const width = Math.min(maxWidth, ctx.measureText(text).width) + 6;
        ctx.globalAlpha = 1;
        ctx.fillStyle = surface;
        ctx.fillRect(x - width / 2, cy - fontSize * 0.6, width, fontSize * 1.2);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = palette.ink;
        ctx.fillText(text, x, cy, maxWidth);
      };
      if (!overview && entry.labelHeight > 16) {
        const mid = Math.floor(node.title.length / 2);
        const split = node.title.lastIndexOf(" ", mid + 3);
        const boundary = split > mid / 2 ? split : mid;
        label(node.title.slice(0, boundary), labelY);
        label(node.title.slice(boundary).trim(), labelY + 16);
      } else label(node.title, labelY);
      if (data.analogy && learnSkillTreeLod(z) === "cue")
        label(data.analogy, labelY + entry.labelHeight + 2);
    }
  }
  ctx.globalAlpha = 1;
}
