import type { LearnDataFigureSpec } from "@heurel/contracts/learn";
import { T, useGT, Var } from "gt-react";
import { TableIcon } from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

type BarFigure = Extract<LearnDataFigureSpec, { readonly chartType: "bars" }>;
type PointsFigure = Extract<LearnDataFigureSpec, { readonly chartType: "points" }>;
type PairedFigure = Extract<LearnDataFigureSpec, { readonly chartType: "paired" }>;
type MarkerShape = "circle" | "square" | "triangle" | "diamond";
type PatternKind = "solid" | "hatch" | "dots" | "cross";

interface GroupStyle {
  readonly colorClass: string;
  readonly shape: MarkerShape;
  readonly pattern: PatternKind;
  readonly dashArray?: string | undefined;
}

/** High-contrast Daybreak light/dark palette (>= 3:1 marks) paired with shape and pattern for grayscale. */
const GROUP_STYLES: ReadonlyArray<GroupStyle> = [
  { colorClass: "text-sky-700 dark:text-sky-400", shape: "circle", pattern: "solid" },
  {
    colorClass: "text-orange-700 dark:text-orange-400",
    shape: "square",
    pattern: "hatch",
    dashArray: "6 3",
  },
  {
    colorClass: "text-emerald-700 dark:text-emerald-400",
    shape: "triangle",
    pattern: "dots",
    dashArray: "2 3",
  },
  {
    colorClass: "text-violet-700 dark:text-violet-400",
    shape: "diamond",
    pattern: "cross",
    dashArray: "8 3 2 3",
  },
];

function groupStyleMap(groups: ReadonlyArray<string | undefined>): ReadonlyMap<string, GroupStyle> {
  const map = new Map<string, GroupStyle>();
  for (const raw of groups) {
    const key = raw ?? "";
    if (!map.has(key)) {
      map.set(key, GROUP_STYLES[map.size % GROUP_STYLES.length]!);
    }
  }
  return map;
}

function formatAxisNumber(value: number): string {
  if (Object.is(value, -0) || value === 0) return "0";
  const abs = Math.abs(value);
  if (Number.isInteger(value)) return String(value);
  if (abs >= 100) return String(Number(value.toFixed(1)));
  if (abs >= 1) return String(Number(value.toFixed(2)));
  return String(Number(value.toPrecision(3)));
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

function computeLinearTicks(min: number, max: number, includeZero: boolean): ReadonlyArray<number> {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return includeZero ? [0] : [];
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) {
    const fallback = new Set<number>();
    if (includeZero) fallback.add(0);
    fallback.add(min);
    fallback.add(max);
    return [...fallback].sort((a, b) => a - b);
  }
  const rawStep = span / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residual = rawStep / magnitude;
  const niceStep =
    residual <= 1.5
      ? magnitude
      : residual <= 3
        ? 2 * magnitude
        : residual <= 7
          ? 5 * magnitude
          : 10 * magnitude;
  if (!Number.isFinite(niceStep) || niceStep <= 0) {
    const fallback = new Set<number>([min, max]);
    if (includeZero) fallback.add(0);
    return [...fallback].sort((a, b) => a - b);
  }
  const start = Math.ceil(min / niceStep) * niceStep;
  const seen = new Set<number>();
  for (let step = 0; step <= 32; step += 1) {
    const current = start + step * niceStep;
    if (!Number.isFinite(current) || current > max + niceStep * 1e-6) break;
    const cleaned = Math.abs(current) < niceStep * 1e-9 ? 0 : Number(current.toPrecision(15));
    if (cleaned >= min - niceStep * 1e-6 && cleaned <= max + niceStep * 1e-6) {
      seen.add(cleaned);
    }
  }
  if (includeZero) {
    seen.add(0);
  }
  if (seen.size === 0) {
    seen.add(includeZero ? 0 : min);
    seen.add(max);
  }
  return [...seen].sort((a, b) => a - b);
}

function normalizedPosition(value: number, min: number, max: number): number {
  const span = max - min;
  if (span === 0) return 0.5;
  if (Number.isFinite(span)) return (value - min) / span;
  const halfSpan = max / 2 - min / 2;
  return halfSpan === 0 || !Number.isFinite(halfSpan) ? 0.5 : (value / 2 - min / 2) / halfSpan;
}

function medianOf(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function keyItems<T>(
  items: ReadonlyArray<T>,
  baseKeyOf: (item: T) => string,
): ReadonlyArray<{ readonly key: string; readonly item: T }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = baseKeyOf(item);
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: `${base}#${seen}`, item };
  });
}

function ShapeMark({
  shape,
  cx,
  cy,
  r = 4.5,
  className,
  hollow = false,
  title,
}: {
  readonly shape: MarkerShape;
  readonly cx: number;
  readonly cy: number;
  readonly r?: number;
  readonly className: string;
  readonly hollow?: boolean;
  readonly title?: string;
}) {
  const fill = hollow ? "var(--card)" : "currentColor";
  const stroke = "currentColor";
  const strokeWidth = hollow ? 2 : 1.5;
  return (
    <g className={className} data-shape={shape}>
      {title ? <title>{title}</title> : null}
      {shape === "circle" ? (
        <circle cx={cx} cy={cy} r={r} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      ) : shape === "square" ? (
        <rect
          x={cx - r}
          y={cy - r}
          width={r * 2}
          height={r * 2}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      ) : shape === "triangle" ? (
        <polygon
          points={`${cx},${cy - r * 1.15} ${cx + r * 1.1},${cy + r * 0.9} ${cx - r * 1.1},${cy + r * 0.9}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      ) : (
        <polygon
          points={`${cx},${cy - r * 1.2} ${cx + r * 1.15},${cy} ${cx},${cy + r * 1.2} ${cx - r * 1.15},${cy}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )}
    </g>
  );
}

function BarPatternDefs({ prefix }: { readonly prefix: string }) {
  return (
    <defs>
      <pattern
        id={`${prefix}-hatch`}
        className={GROUP_STYLES[1]!.colorClass}
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="6" height="6" fill="currentColor" fillOpacity="0.18" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="2.5" />
      </pattern>
      <pattern
        id={`${prefix}-dots`}
        className={GROUP_STYLES[2]!.colorClass}
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
      >
        <rect width="6" height="6" fill="currentColor" fillOpacity="0.14" />
        <circle cx="3" cy="3" r="1.5" fill="currentColor" />
      </pattern>
      <pattern
        id={`${prefix}-cross`}
        className={GROUP_STYLES[3]!.colorClass}
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="6" height="6" fill="currentColor" fillOpacity="0.14" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1.5" />
        <line x1="0" y1="0" x2="6" y2="0" stroke="currentColor" strokeWidth="1.5" />
      </pattern>
    </defs>
  );
}

function BarsChart({ spec }: { readonly spec: BarFigure }) {
  const patternPrefix = useId().replaceAll(":", "");
  const styles = groupStyleMap(spec.items.map((item) => item.group));
  const hasMultipleGroups = styles.size > 1;
  const values = spec.items.map((item) => item.value);
  // Bar charts always include 0 on the value axis so lengths stay proportional to magnitudes.
  const minVal = Math.min(0, ...values);
  const rawMax = Math.max(0, ...values);
  const maxVal = minVal === rawMax ? 1 : rawMax;
  const ticks = computeLinearTicks(minVal, maxVal, true);

  const compactUnit = spec.unit.length <= 10 ? ` ${spec.unit}` : "";
  const width = 660;
  const leftPad = 148;
  const negLabelSpace = minVal < 0 ? 116 : 0;
  const plotStartX = leftPad + negLabelSpace;
  const rightPad = 132;
  const topPad = 16;
  const rowHeight = 32;
  const barHeight = 18;
  const bottomPad = 40;
  const plotWidth = width - plotStartX - rightPad;
  const plotHeight = spec.items.length * rowHeight;
  const height = topPad + plotHeight + bottomPad;

  const xOf = (value: number) => plotStartX + normalizedPosition(value, minVal, maxVal) * plotWidth;
  const zeroX = xOf(0);

  return (
    <svg
      role="img"
      aria-label={spec.altText}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full overflow-visible"
      data-chart-type="bars"
    >
      <BarPatternDefs prefix={patternPrefix} />
      {ticks.map((tick) => {
        const x = xOf(tick);
        const isZero = tick === 0;
        return (
          <g key={tick}>
            <line
              x1={x}
              x2={x}
              y1={topPad}
              y2={topPad + plotHeight}
              stroke="currentColor"
              className={isZero ? "text-foreground/60" : "text-border"}
              strokeWidth={isZero ? 1.5 : 1}
              strokeDasharray={isZero ? undefined : "2 3"}
              data-zero-baseline={isZero ? "true" : undefined}
            />
            <text
              x={x}
              y={topPad + plotHeight + 16}
              textAnchor="middle"
              className="fill-muted-foreground text-2xs tabular-nums"
            >
              {formatAxisNumber(tick)}
            </text>
          </g>
        );
      })}
      <text
        x={plotStartX + plotWidth / 2}
        y={height - 6}
        textAnchor="middle"
        className="fill-muted-foreground text-2xs font-medium"
      >
        {spec.unit}
      </text>
      {keyItems(spec.items, (item) => `${item.group ?? ""}:${item.label}:${item.value}`).map(
        ({ key, item }, rowNumber) => {
          const style = styles.get(item.group ?? "") ?? GROUP_STYLES[0]!;
          const rowY = topPad + rowNumber * rowHeight;
          const barY = rowY + (rowHeight - barHeight) / 2;
          const valX = xOf(item.value);
          const rectX = Math.min(zeroX, valX);
          const rectWidth = Math.max(2, Math.abs(valX - zeroX));
          const fill =
            style.pattern === "solid" ? "currentColor" : `url(#${patternPrefix}-${style.pattern})`;
          const fullValueLabel = `${formatAxisNumber(item.value)} ${spec.unit}${
            item.denominator !== undefined ? ` (n=${item.denominator})` : ""
          }`;
          const compactValueLabel = truncateLabel(
            `${formatAxisNumber(item.value)}${compactUnit}${
              item.denominator !== undefined ? ` (n=${item.denominator})` : ""
            }`,
            item.value < 0 ? 16 : 19,
          );
          const labelX = item.value >= 0 ? rectX + rectWidth + 6 : rectX - 6;
          const labelAnchor = item.value >= 0 ? "start" : "end";
          const rowTitle = item.group ? `${item.label} (${item.group})` : item.label;

          return (
            <g key={key} className={style.colorClass}>
              <title>{`${rowTitle}: ${fullValueLabel}${item.note ? ` (${item.note})` : ""}`}</title>
              {hasMultipleGroups ? (
                <ShapeMark
                  shape={style.shape}
                  cx={leftPad - 138}
                  cy={rowY + rowHeight / 2}
                  r={3.5}
                  className={style.colorClass}
                />
              ) : null}
              <text
                x={leftPad - 8}
                y={rowY + rowHeight / 2 + 4}
                textAnchor="end"
                className="fill-foreground text-2xs font-medium"
              >
                {truncateLabel(rowTitle, hasMultipleGroups ? 19 : 21)}
              </text>
              <rect
                x={rectX}
                y={barY}
                width={rectWidth}
                height={barHeight}
                rx={2}
                fill={fill}
                fillOpacity={style.pattern === "solid" ? 0.82 : 1}
                stroke="currentColor"
                strokeWidth={1.5}
              />
              <text
                x={labelX}
                y={rowY + rowHeight / 2 + 4}
                textAnchor={labelAnchor}
                className="fill-foreground text-2xs font-medium tabular-nums"
              >
                {compactValueLabel}
              </text>
            </g>
          );
        },
      )}
    </svg>
  );
}

function PointsChart({ spec }: { readonly spec: PointsFigure }) {
  const gt = useGT();
  const styles = groupStyleMap(spec.items.map((item) => item.group));
  const grouped = new Map<string, Array<PointsFigure["items"][number]>>();
  for (const item of spec.items) {
    const key = item.group ?? "";
    const list = grouped.get(key);
    if (list) list.push(item);
    else grouped.set(key, [item]);
  }
  const groupEntries = [...grouped.entries()];
  const values = spec.items.map((item) => item.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const pad = rawMax === rawMin ? Math.max(1, Math.abs(rawMin) * 0.08) : (rawMax - rawMin) * 0.08;
  const minVal = rawMin - pad;
  const maxVal = rawMax + pad;
  const ticks = computeLinearTicks(minVal, maxVal, false);

  const width = 620;
  const leftPad = 152;
  const rightPad = 92;
  const topPad = 20;
  const trackHeight = 46;
  const bottomPad = 42;
  const plotWidth = width - leftPad - rightPad;
  const plotHeight = groupEntries.length * trackHeight;
  const height = topPad + plotHeight + bottomPad;

  const xOf = (value: number) => leftPad + normalizedPosition(value, minVal, maxVal) * plotWidth;
  const showDirectPointLabels = spec.items.length <= 8;

  return (
    <svg
      role="img"
      aria-label={spec.altText}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full overflow-visible"
      data-chart-type="points"
    >
      {ticks.map((tick) => {
        const x = xOf(tick);
        return (
          <g key={tick}>
            <line
              x1={x}
              x2={x}
              y1={topPad}
              y2={topPad + plotHeight}
              stroke="currentColor"
              className="text-border"
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <text
              x={x}
              y={topPad + plotHeight + 16}
              textAnchor="middle"
              className="fill-muted-foreground text-2xs tabular-nums"
            >
              {formatAxisNumber(tick)}
            </text>
          </g>
        );
      })}
      <text
        x={leftPad + plotWidth / 2}
        y={height - 6}
        textAnchor="middle"
        className="fill-muted-foreground text-2xs font-medium"
      >
        {spec.unit}
      </text>
      {groupEntries.map(([groupKey, items], groupIndex) => {
        const style = styles.get(groupKey) ?? GROUP_STYLES[0]!;
        const centerY = topPad + groupIndex * trackHeight + trackHeight / 2;
        const median = medianOf(items.map((item) => item.value));
        const medianX = xOf(median);
        const groupLabel = groupKey || gt`All`;

        // Deterministically offset points that share nearly identical x-positions so ties stay visible.
        const sorted = [...items].sort((a, b) => a.value - b.value);
        const placed: Array<{ x: number; y: number; item: PointsFigure["items"][number] }> = [];
        for (const item of sorted) {
          const x = xOf(item.value);
          const nearby = placed.filter((prev) => Math.abs(prev.x - x) < 9).length;
          const step = Math.ceil(nearby / 2) * 7;
          const yOffset = nearby === 0 ? 0 : nearby % 2 === 1 ? -step : step;
          placed.push({ x, y: centerY + Math.max(-16, Math.min(16, yOffset)), item });
        }

        return (
          <g key={groupKey === "" ? "__ungrouped__" : `group:${groupKey}`}>
            <line
              x1={leftPad}
              x2={leftPad + plotWidth}
              y1={centerY}
              y2={centerY}
              stroke="currentColor"
              className="text-border/70"
              strokeWidth={1}
            />
            <ShapeMark
              shape={style.shape}
              cx={leftPad - 138}
              cy={centerY}
              r={4}
              className={style.colorClass}
            />
            <text
              x={leftPad - 8}
              y={centerY + 4}
              textAnchor="end"
              className="fill-foreground text-2xs font-medium"
            >
              {`${truncateLabel(groupLabel, 16)} (n=${items.length})`}
            </text>
            <line
              x1={medianX}
              x2={medianX}
              y1={centerY - 15}
              y2={centerY + 15}
              stroke="currentColor"
              className={style.colorClass}
              strokeWidth={2.25}
              data-summary-tick="median"
            />
            <text
              x={leftPad + plotWidth + 8}
              y={centerY + 4}
              textAnchor="start"
              className="fill-muted-foreground text-2xs tabular-nums"
            >
              {gt`med ${{ value: formatAxisNumber(median) }}`}
            </text>
            {keyItems(placed, ({ item: pointItem }) => `${pointItem.label}:${pointItem.value}`).map(
              ({ key, item: { x, y, item } }) => (
                <g key={key}>
                  <ShapeMark
                    shape={style.shape}
                    cx={x}
                    cy={y}
                    r={4.5}
                    className={style.colorClass}
                    title={`${item.label}: ${formatAxisNumber(item.value)} ${spec.unit}${
                      item.note ? ` (${item.note})` : ""
                    }`}
                  />
                  {showDirectPointLabels ? (
                    <text
                      x={x}
                      y={y - 8}
                      textAnchor="middle"
                      className="fill-muted-foreground text-3xs"
                    >
                      {truncateLabel(item.label, 12)}
                    </text>
                  ) : null}
                </g>
              ),
            )}
          </g>
        );
      })}
    </svg>
  );
}

function PairedChart({ spec }: { readonly spec: PairedFigure }) {
  const gt = useGT();
  const styles = groupStyleMap(spec.items.map((item) => item.group));
  const beforeTitle = spec.beforeLabel ?? gt`Before`;
  const afterTitle = spec.afterLabel ?? gt`After`;

  const presentValues: number[] = [];
  for (const item of spec.items) {
    if (item.before !== null) presentValues.push(item.before);
    if (item.after !== null) presentValues.push(item.after);
  }
  const missingItems = spec.items.filter((item) => item.before === null || item.after === null);

  if (presentValues.length === 0) {
    return (
      <div
        role="img"
        aria-label={spec.altText}
        className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground"
        data-chart-type="paired"
      >
        <T>All paired measurements are missing.</T>
      </div>
    );
  }

  const rawMin = Math.min(...presentValues);
  const rawMax = Math.max(...presentValues);
  const pad = rawMax === rawMin ? Math.max(1, Math.abs(rawMin) * 0.1) : (rawMax - rawMin) * 0.1;
  const minVal = rawMin - pad;
  const maxVal = rawMax + pad;
  const ticks = computeLinearTicks(minVal, maxVal, false);

  const width = 620;
  const topPad = 32;
  const bottomPad = 24;
  const plotHeight = 200;
  const height = topPad + plotHeight + bottomPad;
  const xAxis = 68;
  const xBefore = 210;
  const xAfter = 410;

  const yOf = (value: number) =>
    topPad + plotHeight - normalizedPosition(value, minVal, maxVal) * plotHeight;
  const showDirectLabels = spec.items.length <= 12;
  const showGroupKey = styles.size > 1 && !showDirectLabels;

  return (
    <div className="grid gap-2">
      {showGroupKey ? (
        <div
          className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
          data-paired-group-key="true"
        >
          {[...styles.entries()].map(([groupKey, style]) => (
            <span
              key={groupKey === "" ? "__ungrouped__" : `group:${groupKey}`}
              className="inline-flex items-center gap-1.5"
            >
              <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true">
                <line
                  x1="1"
                  y1="6"
                  x2="23"
                  y2="6"
                  stroke="currentColor"
                  className={style.colorClass}
                  strokeWidth={2}
                  strokeDasharray={style.dashArray}
                />
                <ShapeMark
                  shape={style.shape}
                  cx={12}
                  cy={6}
                  r={3.5}
                  className={style.colorClass}
                />
              </svg>
              <span>{groupKey || gt`All`}</span>
            </span>
          ))}
        </div>
      ) : null}
      <svg
        role="img"
        aria-label={spec.altText}
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full overflow-visible"
        data-chart-type="paired"
      >
        {ticks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={xAxis}
                x2={width - 24}
                y1={y}
                y2={y}
                stroke="currentColor"
                className="text-border"
                strokeWidth={1}
                strokeDasharray="2 3"
              />
              <text
                x={xAxis - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-muted-foreground text-2xs tabular-nums"
              >
                {formatAxisNumber(tick)}
              </text>
            </g>
          );
        })}
        <text
          x={4}
          y={14}
          textAnchor="start"
          className="fill-muted-foreground text-2xs font-medium"
        >
          <title>{spec.unit}</title>
          {truncateLabel(spec.unit, 22)}
        </text>
        <text
          x={xBefore}
          y={16}
          textAnchor="middle"
          className="fill-foreground text-xs font-semibold"
        >
          {beforeTitle}
        </text>
        <text
          x={xAfter}
          y={16}
          textAnchor="middle"
          className="fill-foreground text-xs font-semibold"
        >
          {afterTitle}
        </text>
        <line
          x1={xBefore}
          x2={xBefore}
          y1={topPad}
          y2={topPad + plotHeight}
          stroke="currentColor"
          className="text-border"
          strokeWidth={1}
        />
        <line
          x1={xAfter}
          x2={xAfter}
          y1={topPad}
          y2={topPad + plotHeight}
          stroke="currentColor"
          className="text-border"
          strokeWidth={1}
        />
        {spec.items.map((item) => {
          const style = styles.get(item.group ?? "") ?? GROUP_STYLES[0]!;
          const beforeText =
            item.before === null ? gt`missing` : `${formatAxisNumber(item.before)} ${spec.unit}`;
          const afterText =
            item.after === null ? gt`missing` : `${formatAxisNumber(item.after)} ${spec.unit}`;
          const title = `${item.label}${item.group ? ` (${item.group})` : ""}: ${beforeTitle} ${beforeText}, ${afterTitle} ${afterText}`;

          if (item.before !== null && item.after !== null) {
            const y1 = yOf(item.before);
            const y2 = yOf(item.after);
            return (
              <g key={item.id} className={style.colorClass} data-pair-status="complete">
                <title>{title}</title>
                <line
                  x1={xBefore}
                  y1={y1}
                  x2={xAfter}
                  y2={y2}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeDasharray={style.dashArray}
                />
                <ShapeMark shape={style.shape} cx={xBefore} cy={y1} className={style.colorClass} />
                <ShapeMark shape={style.shape} cx={xAfter} cy={y2} className={style.colorClass} />
                {showDirectLabels ? (
                  <>
                    <text
                      x={xBefore - 10}
                      y={y1 + 4}
                      textAnchor="end"
                      className="fill-foreground text-2xs tabular-nums"
                    >
                      {`${truncateLabel(item.label, 14)} ${formatAxisNumber(item.before)}`}
                    </text>
                    <text
                      x={xAfter + 10}
                      y={y2 + 4}
                      textAnchor="start"
                      className="fill-foreground text-2xs tabular-nums"
                    >
                      {`${formatAxisNumber(item.after)}${item.group ? ` · ${truncateLabel(item.group, 12)}` : ""}`}
                    </text>
                  </>
                ) : null}
              </g>
            );
          }

          if (item.before !== null) {
            const y1 = yOf(item.before);
            return (
              <g key={item.id} className={style.colorClass} data-pair-status="missing-after">
                <title>{title}</title>
                <ShapeMark
                  shape={style.shape}
                  cx={xBefore}
                  cy={y1}
                  hollow
                  className={style.colorClass}
                />
                <text
                  x={xBefore + 10}
                  y={y1 + 4}
                  textAnchor="start"
                  className="fill-muted-foreground text-2xs italic"
                >
                  {gt`${{ label: truncateLabel(item.label, 14) }} (${{ value: formatAxisNumber(item.before) }} → missing)`}
                </text>
              </g>
            );
          }

          if (item.after !== null) {
            const y2 = yOf(item.after);
            return (
              <g key={item.id} className={style.colorClass} data-pair-status="missing-before">
                <title>{title}</title>
                <ShapeMark
                  shape={style.shape}
                  cx={xAfter}
                  cy={y2}
                  hollow
                  className={style.colorClass}
                />
                <text
                  x={xAfter - 10}
                  y={y2 + 4}
                  textAnchor="end"
                  className="fill-muted-foreground text-2xs italic"
                >
                  {gt`${{ label: truncateLabel(item.label, 14) }} (missing → ${{ value: formatAxisNumber(item.after) }})`}
                </text>
              </g>
            );
          }

          return null;
        })}
      </svg>
      {missingItems.length > 0 ? (
        <div
          className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"
          data-missing-pairs="true"
        >
          <span className="font-medium text-foreground">
            <T>Missing values (not plotted as 0):</T>
          </span>{" "}
          {missingItems.map((item, index) => (
            <span key={item.id}>
              {index > 0 ? "; " : ""}
              {item.before === null && item.after === null
                ? gt`${{ label: item.label }}: missing both`
                : item.before === null
                  ? gt`${{ label: item.label }}: missing ${{ column: beforeTitle }}`
                  : gt`${{ label: item.label }}: missing ${{ column: afterTitle }}`}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DataFigureTable({ spec }: { readonly spec: LearnDataFigureSpec }) {
  const gt = useGT();
  const hasGroup = spec.items.some((item) => item.group !== undefined);

  if (spec.chartType === "paired") {
    const beforeTitle = spec.beforeLabel ?? gt`Before`;
    const afterTitle = spec.afterLabel ?? gt`After`;
    return (
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">{`${spec.title}: ${spec.question} (${spec.unit})`}</caption>
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                <T>Item</T>
              </th>
              {hasGroup ? (
                <th scope="col" className="px-3 py-2 font-medium">
                  <T>Group</T>
                </th>
              ) : null}
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {`${beforeTitle} (${spec.unit})`}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {`${afterTitle} (${spec.unit})`}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {spec.items.map((item) => (
              <tr key={item.id}>
                <td className="px-3 py-1.5 font-medium">{item.label}</td>
                {hasGroup ? <td className="px-3 py-1.5">{item.group ?? "-"}</td> : null}
                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                  {item.before === null ? (
                    <span className="italic text-muted-foreground">
                      <T>Missing</T>
                    </span>
                  ) : (
                    String(item.before)
                  )}
                </td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                  {item.after === null ? (
                    <span className="italic text-muted-foreground">
                      <T>Missing</T>
                    </span>
                  ) : (
                    String(item.after)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const hasDenominator =
    spec.chartType === "bars" && spec.items.some((item) => item.denominator !== undefined);
  const hasNote = spec.items.some((item) => item.note !== undefined);

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-left text-xs">
        <caption className="sr-only">{`${spec.title}: ${spec.question} (${spec.unit})`}</caption>
        <thead className="bg-muted/60 text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              <T>Item</T>
            </th>
            {hasGroup ? (
              <th scope="col" className="px-3 py-2 font-medium">
                <T>Group</T>
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {gt`Value (${{ unit: spec.unit }})`}
            </th>
            {hasDenominator ? (
              <th scope="col" className="px-3 py-2 text-right font-medium">
                n
              </th>
            ) : null}
            {hasNote ? (
              <th scope="col" className="px-3 py-2 font-medium">
                <T>Note</T>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {keyItems(spec.items, (item) => `${item.group ?? ""}:${item.label}:${item.value}`).map(
            ({ key, item }) => (
              <tr key={key}>
                <td className="px-3 py-1.5 font-medium">{item.label}</td>
                {hasGroup ? <td className="px-3 py-1.5">{item.group ?? "-"}</td> : null}
                <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                  {String(item.value)}
                </td>
                {hasDenominator ? (
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                    {"denominator" in item && item.denominator !== undefined
                      ? String(item.denominator)
                      : "-"}
                  </td>
                ) : null}
                {hasNote ? (
                  <td className="px-3 py-1.5 text-muted-foreground">{item.note ?? ""}</td>
                ) : null}
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Pure SVG scientific data figure (`bars`, `points`, or `paired`) with table toggle and read-first gating. */
export function LearnDataFigureView({ spec }: { readonly spec: LearnDataFigureSpec }) {
  const gt = useGT();
  const choiceGroupName = useId();
  const [showTable, setShowTable] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);

  const hasReadFirst = spec.readFirstPrompt !== undefined;
  const hasTakeaway = spec.takeaway !== undefined;
  const takeawayVisible = !hasReadFirst || revealed || selectedChoice !== null;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-foreground">{spec.question}</p>
            {spec.schematic === true ? (
              <Badge size="sm" variant="outline">
                <T>Schematic</T>
              </Badge>
            ) : null}
          </div>
          {spec.sourceNote ? (
            <p className="text-xs text-muted-foreground">{spec.sourceNote}</p>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-pressed={showTable}
          onClick={() => setShowTable((current) => !current)}
        >
          <TableIcon className="size-3.5" aria-hidden="true" />
          {showTable ? <T>View as figure</T> : <T>View as table</T>}
        </Button>
      </div>

      {showTable ? (
        <DataFigureTable spec={spec} />
      ) : spec.chartType === "bars" ? (
        <BarsChart spec={spec} />
      ) : spec.chartType === "points" ? (
        <PointsChart spec={spec} />
      ) : (
        <PairedChart spec={spec} />
      )}

      {hasReadFirst ? (
        <div className="grid gap-2 rounded-lg border bg-muted/30 p-3">
          <p className="text-xs font-medium text-foreground">{spec.readFirstPrompt}</p>
          {spec.readFirstChoices ? (
            <fieldset className="grid gap-1.5">
              <legend className="sr-only">{gt`Choose what you read from the figure`}</legend>
              {keyItems(spec.readFirstChoices, (choice) => choice).map(({ key, item: choice }) => (
                <label
                  key={key}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs",
                    selectedChoice === choice && "border-primary bg-primary/5 font-medium",
                  )}
                >
                  <input
                    type="radio"
                    name={choiceGroupName}
                    checked={selectedChoice === choice}
                    onChange={() => {
                      setSelectedChoice(choice);
                      setRevealed(true);
                    }}
                  />
                  <span>{choice}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {hasTakeaway ? (
            <div className="flex items-center gap-2">
              {!takeawayVisible ? (
                <Button type="button" size="xs" variant="outline" onClick={() => setRevealed(true)}>
                  <T>Reveal explanation</T>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setRevealed(false);
                    setSelectedChoice(null);
                  }}
                >
                  <T>Hide explanation</T>
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {takeawayVisible && spec.takeaway ? (
        <div
          aria-live="polite"
          className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs leading-relaxed text-foreground"
          data-figure-takeaway="true"
        >
          {selectedChoice ? (
            <p className="mb-1 text-muted-foreground">
              <T>
                Your reading: <Var>{selectedChoice}</Var>
              </T>
            </p>
          ) : null}
          <p>{spec.takeaway}</p>
        </div>
      ) : null}
    </div>
  );
}
