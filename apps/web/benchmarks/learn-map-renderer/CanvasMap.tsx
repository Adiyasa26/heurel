import { linkVertical } from "d3-shape";
import { useEffect, useRef } from "react";

import {
  type BenchGraph,
  EDGE_COLOR,
  EDGE_HIGHLIGHT,
  incidentEdgeIds,
  LABEL_FONT,
  MAX_ZOOM,
  MIN_ZOOM,
  SELECT_RING,
  STATUS_STYLE,
  TOKEN_SIZE,
  type View,
} from "./graph";

const DRAG_THRESHOLD_PX = 3;
const HALF = TOKEN_SIZE / 2;
const LABEL_OFFSET = HALF + 8 + 11;

export interface CanvasMapProps {
  readonly graph: BenchGraph;
  readonly initialView: View;
  readonly width: number;
  readonly height: number;
  /** Called with each draw's main-thread time. */
  readonly onDraw?: (ms: number) => void;
}

/**
 * Prototype: the same map on one Canvas 2D surface. d3-shape draws the edges straight into the
 * context; pan, wheel and pinch mirror the production React Flow settings (drag and wheel pan,
 * ctrl+wheel zoom). Draws only what the viewport shows, once per frame when something changed.
 */
export function CanvasMap({ graph, initialView, width, height, onDraw }: CanvasMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return;
    const ctx = context;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    let view = initialView;
    let selected: string | null = null;
    let highlighted = incidentEdgeIds(graph, null);
    let frame = 0;
    const link = linkVertical().context(ctx);

    const draw = () => {
      const started = performance.now();
      frame = 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y);
      const minX = -view.x / view.zoom - 80;
      const minY = -view.y / view.zoom - 40;
      const maxX = (width - view.x) / view.zoom + 80;
      const maxY = (height - view.y) / view.zoom + 40;

      ctx.lineCap = "round";
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = EDGE_COLOR;
      ctx.beginPath();
      for (const edge of graph.edges) {
        if (highlighted.has(edge.id)) continue;
        if (Math.max(edge.sx, edge.tx) < minX || Math.min(edge.sx, edge.tx) > maxX) continue;
        if (edge.ty < minY || edge.sy > maxY) continue;
        link({ source: [edge.sx, edge.sy], target: [edge.tx, edge.ty] });
      }
      ctx.stroke();
      if (highlighted.size > 0) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = EDGE_HIGHLIGHT;
        ctx.beginPath();
        for (const edge of graph.edges) {
          if (highlighted.has(edge.id)) {
            link({ source: [edge.sx, edge.sy], target: [edge.tx, edge.ty] });
          }
        }
        ctx.stroke();
      }

      ctx.font = LABEL_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      for (const node of graph.nodes) {
        if (node.x < minX || node.x > maxX || node.y < minY || node.y > maxY) continue;
        const style = STATUS_STYLE[node.status];
        ctx.beginPath();
        ctx.arc(node.x, node.y, HALF, 0, Math.PI * 2);
        ctx.fillStyle = style.fill;
        ctx.fill();
        ctx.lineWidth = node.id === selected ? 3 : 1.5;
        ctx.strokeStyle = node.id === selected ? SELECT_RING : style.stroke;
        ctx.stroke();
        ctx.fillStyle = style.text;
        ctx.fillText(node.label, node.x, node.y + LABEL_OFFSET, 140);
      }
      canvas.dataset.drawn = String(Number(canvas.dataset.drawn ?? 0) + 1);
      onDraw?.(performance.now() - started);
    };
    const invalidate = () => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };

    const zoomAt = (px: number, py: number, factor: number) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
      const k = zoom / view.zoom;
      view = { zoom, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
      invalidate();
    };
    const hit = (px: number, py: number) => {
      const wx = (px - view.x) / view.zoom;
      const wy = (py - view.y) / view.zoom;
      let best: string | null = null;
      let bestDistance = HALF * HALF;
      for (const node of graph.nodes) {
        const d = (node.x - wx) ** 2 + (node.y - wy) ** 2;
        if (d <= bestDistance) {
          bestDistance = d;
          best = node.id;
        }
      }
      return best;
    };

    let press: { id: number; x: number; y: number; view: View; dragging: boolean } | null = null;
    const local = (event: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top] as const;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, view, dragging: false };
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!press || press.id !== event.pointerId) return;
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      if (!press.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      press.dragging = true;
      view = { ...press.view, x: press.view.x + dx, y: press.view.y + dy };
      invalidate();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!press || press.id !== event.pointerId) return;
      const wasDrag = press.dragging;
      press = null;
      if (wasDrag) return;
      const [px, py] = local(event);
      const id = hit(px, py);
      if (id === null) return;
      selected = id;
      highlighted = incidentEdgeIds(graph, id);
      canvas.dataset.selected = id;
      invalidate();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        // React Flow's wheelDelta (its x10 pinch factor applies on macOS only).
        const pinch = /Mac/.test(navigator.platform) ? 10 : 1;
        const delta =
          -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002) * pinch;
        const [px, py] = local(event);
        zoomAt(px, py, 2 ** delta);
        return;
      }
      view = { ...view, x: view.x - event.deltaX, y: view.y - event.deltaY };
      invalidate();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    draw();
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [graph, initialView, width, height, onDraw]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="bench-canvas-map"
      role="img"
      aria-label="Skill map"
      style={{ width, height, display: "block", touchAction: "none" }}
    />
  );
}
