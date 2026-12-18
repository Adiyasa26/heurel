/// <reference types="vite-plus/client" />

import "@xyflow/react/base.css";

import {
  BaseEdge,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  Handle,
  type Node,
  type NodeMouseHandler,
  type NodeProps,
  type NodeTypes,
  Position,
  ReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import { memo, useState } from "react";

import {
  type BenchEdge,
  type BenchGraph,
  type BenchNode,
  EDGE_COLOR,
  EDGE_HIGHLIGHT,
  LABEL_FONT,
  MAX_ZOOM,
  MIN_ZOOM,
  SELECT_RING,
  STATUS_STYLE,
  TOKEN_SIZE,
  type View,
} from "./graph";

interface TokenData extends Record<string, unknown> {
  readonly node: BenchNode;
  readonly selected: boolean;
}
type TokenNode = Node<TokenData, "token">;

interface PathData extends Record<string, unknown> {
  readonly edge: BenchEdge;
  readonly highlighted: boolean;
}
type PathEdge = Edge<PathData, "path">;

const HIDDEN_HANDLE = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0 };

const TokenView = memo(function TokenView({ data }: NodeProps<TokenNode>) {
  const style = STATUS_STYLE[data.node.status];
  return (
    <div style={{ width: TOKEN_SIZE, height: TOKEN_SIZE, position: "relative" }}>
      <Handle type="target" position={Position.Top} isConnectable={false} style={HIDDEN_HANDLE} />
      <div
        data-bench-token={data.node.id}
        style={{
          width: TOKEN_SIZE,
          height: TOKEN_SIZE,
          borderRadius: "50%",
          boxSizing: "border-box",
          background: style.fill,
          border: `${data.selected ? 3 : 1.5}px solid ${data.selected ? SELECT_RING : style.stroke}`,
        }}
      />
      <div
        style={{
          position: "absolute",
          top: TOKEN_SIZE + 8,
          left: "50%",
          transform: "translateX(-50%)",
          maxWidth: 140,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          font: LABEL_FONT,
          color: style.text,
          pointerEvents: "none",
        }}
      >
        {data.node.label}
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        style={HIDDEN_HANDLE}
      />
    </div>
  );
});

const PathView = memo(function PathView({ data }: EdgeProps<PathEdge>) {
  if (!data) return null;
  return (
    <BaseEdge
      path={data.edge.path}
      interactionWidth={0}
      strokeLinecap="round"
      style={{
        stroke: data.highlighted ? EDGE_HIGHLIGHT : EDGE_COLOR,
        strokeWidth: data.highlighted ? 2 : 1.5,
      }}
    />
  );
});

const NODE_TYPES: NodeTypes = { token: TokenView };
const EDGE_TYPES: EdgeTypes = { path: PathView };

function toFlowNode(node: BenchNode, selected: boolean): TokenNode {
  return {
    id: node.id,
    type: "token",
    position: { x: node.x - TOKEN_SIZE / 2, y: node.y - TOKEN_SIZE / 2 },
    width: TOKEN_SIZE,
    height: TOKEN_SIZE,
    data: { node, selected },
  };
}

function toFlowEdge(edge: BenchEdge, highlighted: boolean): PathEdge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "path",
    data: { edge, highlighted },
  };
}

export interface FlowMapProps {
  readonly graph: BenchGraph;
  readonly initialView: View;
  readonly width: number;
  readonly height: number;
}

/**
 * The same map in @xyflow/react with the production canvas's interaction props. Selection keeps
 * every unchanged node and edge object, so React Flow re-renders only what the click changed:
 * the best case for the DOM renderer.
 */
export function FlowMap(props: FlowMapProps) {
  return (
    <ReactFlowProvider>
      <FlowMapInner {...props} />
    </ReactFlowProvider>
  );
}

function FlowMapInner({ graph, initialView, width, height }: FlowMapProps) {
  const [nodes, setNodes] = useState(() => graph.nodes.map((node) => toFlowNode(node, false)));
  const [edges, setEdges] = useState(() => graph.edges.map((edge) => toFlowEdge(edge, false)));
  const [selected, setSelected] = useState<string | null>(null);

  const onNodeClick: NodeMouseHandler<TokenNode> = (_event, clicked) => {
    if (clicked.id === selected) return;
    const previous = selected;
    setSelected(clicked.id);
    setNodes((current) =>
      current.map((node) =>
        node.id === clicked.id || node.id === previous
          ? toFlowNode(node.data.node, node.id === clicked.id)
          : node,
      ),
    );
    setEdges((current) =>
      current.map((edge) => {
        const lit = edge.source === clicked.id || edge.target === clicked.id;
        return lit === edge.data?.highlighted ? edge : toFlowEdge(edge.data!.edge, lit);
      }),
    );
  };

  return (
    <div data-testid="bench-flow-map" data-selected={selected ?? ""} style={{ width, height }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        defaultViewport={initialView}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        edgesReconnectable={false}
        elementsSelectable={false}
        selectNodesOnDrag={false}
        panOnDrag
        paneDragThreshold={3}
        panOnScroll
        panOnScrollSpeed={1}
        zoomOnScroll={false}
        zoomOnPinch
        zoomOnDoubleClick={false}
        zoomActivationKeyCode={["Control", "Meta"]}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={null}
        disableKeyboardA11y
        proOptions={{ hideAttribution: true }}
        style={{ background: "#ffffff" }}
        onNodeClick={onNodeClick}
      />
    </div>
  );
}
