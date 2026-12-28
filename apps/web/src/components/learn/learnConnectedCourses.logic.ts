import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnConnectedCourse,
  LearnConnectedCoursePicture,
  LearnConnectedCourseSource,
  LearnConnectedLesson,
  LearnTreeNodeSummary,
} from "@heurel/contracts/learn";
import {
  DEFAULT_LEARN_GRAPH_SETTINGS,
  LEARN_SKILL_LABEL_GAP,
  LEARN_SKILL_TREE_MAX_SCALE,
  LEARN_SKILL_TREE_MIN_SCALE,
  layoutLearnSkillTreeGeometry,
  learnCourseLocationKey,
  learnMapNodeKey,
  type LearnConnectedLessonSelection,
  type LearnConnectedMapEdge,
  type LearnConnectedMapLayer,
  type LearnConnectedMapNode,
  type LearnMapResultMark,
  type LearnSkillTreeLayout,
  type LearnSkillTreeView,
} from "./learnSkillTree.logic";

export interface LearnConnectedMapInset {
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
}

export const CONNECTED_CLOSED_WIDTH = 330;
export const CONNECTED_CLOSED_HEIGHT = 212;
export const CONNECTED_FRAME_HEADER_HEIGHT = 96;
const CONNECTED_FRAME_PADDING = 48;
export const CONNECTED_COURSE_GAP = 48;
export const CONNECTED_OWN_COURSE_GAP = 100;

export interface LearnConnectedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LearnConnectedCourseStats {
  readonly totalLessons: number;
  /** Zero when the course has no chapters or only one lesson. */
  readonly chaptersCount: number;
  /** Count of saved-picture lessons passed alone, never exceeding `totalLessons`. Null while results are unknown/unavailable. */
  readonly passedAloneCount: number | null;
}

export interface LearnConnectedCourseBox extends LearnConnectedRect {
  readonly sourceId: string;
  readonly title: string;
  readonly open: boolean;
  readonly hasPicture: boolean;
  readonly stats: LearnConnectedCourseStats;
  readonly source: LearnConnectedCourseSource;
  readonly workspaceRoot: string | undefined;
  readonly resultsAt: string | undefined;
  readonly newer: boolean;
  readonly isWriting: boolean;
  /** Bounds of the frame heading and its earliest lessons, for panning into view on Show lessons. */
  readonly revealRect: LearnConnectedRect;
}

export interface LearnConnectedMapFrame extends LearnConnectedRect {
  readonly sourceId: string;
}

export interface LearnConnectedBuildsOnLink {
  readonly sourceId: string;
  readonly courseTitle: string;
  readonly slug: string;
  readonly lessonTitle: string;
  readonly code: string;
}

export interface LearnConnectedCrossEdge extends LearnConnectedMapEdge {
  readonly sourceId: string;
  /** Present when the connected course is closed so the line starts on the closed big node's edge. */
  readonly fromPoint?: { readonly x: number; readonly y: number } | undefined;
  readonly connectedSlugs: ReadonlyArray<string>;
}

export interface LearnConnectedMapArrangement {
  readonly boxes: ReadonlyArray<LearnConnectedCourseBox>;
  readonly frames: ReadonlyArray<LearnConnectedMapFrame>;
  readonly layers: ReadonlyArray<LearnConnectedMapLayer>;
  readonly crossEdges: ReadonlyArray<LearnConnectedCrossEdge>;
  readonly buildsOnByOwnSlug: ReadonlyMap<string, ReadonlyArray<LearnConnectedBuildsOnLink>>;
}

interface CachedConnectedCourseLayout {
  readonly structureKey: string;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly nodes: ReadonlyArray<{
    readonly lesson: LearnConnectedLesson;
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly labelWidth: number;
    readonly labelHeight: number;
    readonly cluster:
      | {
          readonly id: string;
          readonly title: string;
          readonly color: LearnConnectedCoursePicture["clusters"][number]["color"];
        }
      | undefined;
  }>;
  readonly edges: ReadonlyArray<{
    readonly id: string;
    readonly fromSlug: string;
    readonly toSlug: string;
    readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
    readonly path: string;
    readonly relationship: LearnConnectedCoursePicture["relationships"][number]["kind"] | undefined;
  }>;
  /** Bounds (relative to inner origin 0,0) covering the earliest lessons so Show lessons brings them in view. */
  readonly firstLessonsBounds: LearnConnectedRect | null;
}

export type LearnConnectedLayoutCache = Map<string, CachedConnectedCourseLayout>;

const MAX_DEFAULT_LAYOUT_CACHE = 64;
const defaultConnectedLayoutCache: LearnConnectedLayoutCache = new Map();

function readOrComputeConnectedPictureLayout(
  sourceId: string,
  picture: LearnConnectedCoursePicture,
  cache?: LearnConnectedLayoutCache | undefined,
): CachedConnectedCourseLayout {
  const structureKey = connectedPictureStructureKey(picture);
  if (cache) {
    const existing = cache.get(sourceId);
    if (existing && existing.structureKey === structureKey) return existing;
    const built = layoutConnectedPictureUncached(structureKey, picture);
    cache.set(sourceId, built);
    return built;
  }
  const existing = defaultConnectedLayoutCache.get(structureKey);
  if (existing) return existing;
  if (defaultConnectedLayoutCache.size >= MAX_DEFAULT_LAYOUT_CACHE) {
    const oldest = defaultConnectedLayoutCache.keys().next().value;
    if (oldest !== undefined) defaultConnectedLayoutCache.delete(oldest);
  }
  const built = layoutConnectedPictureUncached(structureKey, picture);
  defaultConnectedLayoutCache.set(structureKey, built);
  return built;
}

export function summarizeLearnConnectedCourse(
  course: LearnConnectedCourse,
): LearnConnectedCourseStats {
  const picture = course.picture;
  if (!picture) {
    return { totalLessons: 0, chaptersCount: 0, passedAloneCount: null };
  }
  const totalLessons = picture.lessons.length;
  const chaptersCount = totalLessons > 1 ? picture.clusters.length : 0;
  if (course.source === "unchecked" || course.results === undefined) {
    return { totalLessons, chaptersCount, passedAloneCount: null };
  }
  let alone = 0;
  for (const lesson of picture.lessons) {
    if (course.results[lesson.slug] === "alone") alone += 1;
  }
  return {
    totalLessons,
    chaptersCount,
    passedAloneCount: Math.min(alone, totalLessons),
  };
}

export function resolveConnectedLessonResultMark(
  course: LearnConnectedCourse,
  slug: string,
): LearnMapResultMark | undefined {
  if (course.source === "unchecked") return undefined;
  if (course.results === undefined) return "unknown";
  return course.results[slug] ?? "none";
}

function connectedPictureStructureKey(picture: LearnConnectedCoursePicture): string {
  return JSON.stringify([
    picture.clusters.map((cluster) => [cluster.id, cluster.color]),
    picture.lessons.map((lesson) => [
      lesson.slug,
      lesson.title,
      lesson.written,
      lesson.cluster ?? null,
      lesson.kind ?? null,
      lesson.role ?? null,
      lesson.landmark ?? false,
      lesson.prerequisites,
      lesson.parentSlug ?? null,
    ]),
    picture.relationships.map((rel) => [rel.from, rel.to, rel.kind]),
  ]);
}

function layoutConnectedPictureUncached(
  structureKey: string,
  picture: LearnConnectedCoursePicture,
): CachedConnectedCourseLayout {
  const clusterById = new Map(picture.clusters.map((cluster) => [cluster.id, cluster]));
  const summaries: LearnTreeNodeSummary[] = picture.lessons.map((lesson) => ({
    slug: lesson.slug,
    title: lesson.title,
    childrenSlugs: [],
    status: "active",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
    readiness: lesson.written ? "ready" : "planned",
    ...(lesson.cluster === undefined ? {} : { cluster: lesson.cluster }),
    ...(lesson.kind === undefined ? {} : { kind: lesson.kind }),
    ...(lesson.role === undefined ? {} : { role: lesson.role }),
    ...(lesson.landmark === undefined ? {} : { landmark: lesson.landmark }),
    ...(lesson.prerequisites.length > 0 ? { prerequisites: lesson.prerequisites } : {}),
    ...(lesson.parentSlug === undefined ? {} : { parentSlug: lesson.parentSlug }),
  }));
  const lessonBySlug = new Map(picture.lessons.map((lesson) => [lesson.slug, lesson]));

  const geometry = layoutLearnSkillTreeGeometry(summaries, picture.clusters, {
    mode: "graph",
    relationships: picture.relationships,
    graphSettings: DEFAULT_LEARN_GRAPH_SETTINGS,
  });

  if (geometry.nodes.length === 0) {
    return {
      structureKey,
      innerWidth: 0,
      innerHeight: 0,
      nodes: [],
      edges: [],
      firstLessonsBounds: null,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of geometry.nodes) {
    const labelHalf = Math.max(node.size, node.labelWidth) / 2;
    const cx = node.x + node.size / 2;
    minX = Math.min(minX, cx - labelHalf);
    maxX = Math.max(maxX, cx + labelHalf);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y + node.size + LEARN_SKILL_LABEL_GAP + node.labelHeight);
  }

  const offsetX = -minX;
  const offsetY = -minY;
  const nodes = geometry.nodes.map((entry) => {
    const lesson = lessonBySlug.get(entry.node.slug)!;
    const cluster = lesson.cluster !== undefined ? clusterById.get(lesson.cluster) : undefined;
    return {
      lesson,
      x: entry.x + offsetX,
      y: entry.y + offsetY,
      size: entry.size,
      labelWidth: entry.labelWidth,
      labelHeight: entry.labelHeight,
      cluster,
    };
  });

  const edges = geometry.edges.map((edge) => {
    const shifted = edge.points.map((point) => ({
      x: point.x + offsetX,
      y: point.y + offsetY,
    }));
    const path =
      shifted.length === 3
        ? `M${shifted[0]!.x},${shifted[0]!.y}Q${shifted[1]!.x},${shifted[1]!.y} ${shifted[2]!.x},${shifted[2]!.y}`
        : shifted.length >= 2
          ? `M${shifted[0]!.x},${shifted[0]!.y}L${shifted[shifted.length - 1]!.x},${shifted[shifted.length - 1]!.y}`
          : "";
    return {
      id: edge.id,
      fromSlug: edge.from,
      toSlug: edge.to,
      points: shifted,
      path,
      relationship: edge.relationship,
    };
  });

  // Earliest lessons: up to 3 root/lowest-prerequisite lessons by order so Show lessons brings
  // both the heading and the start of the course into view.
  const roots = nodes.filter((entry) => entry.lesson.prerequisites.length === 0);
  const earliest = (roots.length > 0 ? roots : nodes).slice(0, 3);
  let fMinX = Number.POSITIVE_INFINITY;
  let fMinY = Number.POSITIVE_INFINITY;
  let fMaxX = Number.NEGATIVE_INFINITY;
  let fMaxY = Number.NEGATIVE_INFINITY;
  for (const entry of earliest) {
    const half = Math.max(entry.size, entry.labelWidth) / 2;
    const cx = entry.x + entry.size / 2;
    fMinX = Math.min(fMinX, cx - half);
    fMaxX = Math.max(fMaxX, cx + half);
    fMinY = Math.min(fMinY, entry.y);
    fMaxY = Math.max(fMaxY, entry.y + entry.size + LEARN_SKILL_LABEL_GAP + entry.labelHeight);
  }
  const firstLessonsBounds =
    earliest.length > 0
      ? { x: fMinX, y: fMinY, width: fMaxX - fMinX, height: fMaxY - fMinY }
      : null;

  return {
    structureKey,
    innerWidth: Math.max(0, maxX - minX),
    innerHeight: Math.max(0, maxY - minY),
    nodes,
    edges,
    firstLessonsBounds,
  };
}

function ownCourseBounds(ownLayout: LearnSkillTreeLayout): {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
} {
  if (ownLayout.nodes.length === 0) {
    return {
      minX: 0,
      minY: 0,
      maxX: Math.max(320, ownLayout.width),
      maxY: Math.max(240, ownLayout.height),
    };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const entry of ownLayout.nodes) {
    const half = Math.max(entry.size, entry.labelWidth) / 2;
    const cx = entry.x + entry.size / 2;
    minX = Math.min(minX, cx - half);
    maxX = Math.max(maxX, cx + half);
    minY = Math.min(minY, entry.y);
    maxY = Math.max(maxY, entry.y + entry.size + LEARN_SKILL_LABEL_GAP + entry.labelHeight);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Resolves `buildsOn` codes on the own course against connected courses in list order
 * (first course wins when two connected courses share a code).
 */
export function resolveLearnBuildsOn(
  ownNodes: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "buildsOn">>,
  courses: ReadonlyArray<LearnConnectedCourse>,
): ReadonlyMap<string, ReadonlyArray<LearnConnectedBuildsOnLink>> {
  const byCode = new Map<string, LearnConnectedBuildsOnLink>();
  for (const course of courses) {
    if (!course.picture) continue;
    for (const lesson of course.picture.lessons) {
      if (!lesson.code || byCode.has(lesson.code)) continue;
      byCode.set(lesson.code, {
        sourceId: course.sourceId,
        courseTitle: course.title,
        slug: lesson.slug,
        lessonTitle: lesson.title,
        code: lesson.code,
      });
    }
  }
  const byOwnSlug = new Map<string, LearnConnectedBuildsOnLink[]>();
  for (const ownNode of ownNodes) {
    if (!ownNode.buildsOn?.length) continue;
    const seen = new Set<string>();
    const links: LearnConnectedBuildsOnLink[] = [];
    for (const code of ownNode.buildsOn) {
      const target = byCode.get(code);
      if (!target) continue;
      const dedupeKey = `${target.sourceId}\u0000${target.slug}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      links.push(target);
    }
    if (links.length > 0) byOwnSlug.set(ownNode.slug, links);
  }
  return byOwnSlug;
}

/**
 * Lays out connected courses beside the own course (Map A — Side by side on wide viewports,
 * stacked above on narrow viewports) without moving any own lesson or letting frames overlap.
 */
export function layoutLearnConnectedCourses(
  ownLayout: LearnSkillTreeLayout,
  courses: ReadonlyArray<LearnConnectedCourse>,
  openSourceIds: ReadonlySet<string>,
  options: {
    readonly narrow?: boolean | undefined;
    readonly cache?: LearnConnectedLayoutCache | undefined;
  } = {},
): LearnConnectedMapArrangement {
  const buildsOnByOwnSlug = resolveLearnBuildsOn(
    ownLayout.nodes.map((entry) => entry.node),
    courses,
  );
  if (courses.length === 0) {
    return {
      boxes: [],
      frames: [],
      layers: [],
      crossEdges: [],
      buildsOnByOwnSlug,
    };
  }

  const narrow = options.narrow ?? false;
  const ownBounds = ownCourseBounds(ownLayout);
  const ownMidX = (ownBounds.minX + ownBounds.maxX) / 2;
  const ownMidY = (ownBounds.minY + ownBounds.maxY) / 2;

  const sized = courses.map((course) => {
    const stats = summarizeLearnConnectedCourse(course);
    const hasPicture = course.picture !== undefined;
    const open = hasPicture && stats.totalLessons > 0 && openSourceIds.has(course.sourceId);
    const cached =
      open && course.picture
        ? readOrComputeConnectedPictureLayout(course.sourceId, course.picture, options.cache)
        : null;
    const width =
      open && cached
        ? Math.max(380, Math.ceil(cached.innerWidth + CONNECTED_FRAME_PADDING * 2))
        : CONNECTED_CLOSED_WIDTH;
    const height =
      open && cached
        ? Math.ceil(
            CONNECTED_FRAME_HEADER_HEIGHT +
              Math.max(160, cached.innerHeight) +
              CONNECTED_FRAME_PADDING * 2,
          )
        : CONNECTED_CLOSED_HEIGHT;
    return { course, stats, hasPicture, open, cached, width, height };
  });

  const totalStackHeight =
    sized.reduce((sum, entry) => sum + entry.height, 0) +
    Math.max(0, sized.length - 1) * CONNECTED_COURSE_GAP;

  const boxes: LearnConnectedCourseBox[] = [];
  const frames: LearnConnectedMapFrame[] = [];
  const layers: LearnConnectedMapLayer[] = [];
  const boxBySourceId = new Map<string, LearnConnectedCourseBox>();
  const openNodePosByKey = new Map<
    string,
    { readonly x: number; readonly y: number; readonly size: number }
  >();

  let cursorY = narrow
    ? ownBounds.minY - CONNECTED_OWN_COURSE_GAP - totalStackHeight
    : ownMidY - totalStackHeight / 2;
  const rightEdge = ownBounds.minX - CONNECTED_OWN_COURSE_GAP;

  for (const item of sized) {
    const x = narrow ? ownMidX - item.width / 2 : rightEdge - item.width;
    const y = cursorY;
    cursorY += item.height + CONNECTED_COURSE_GAP;

    let revealRect: LearnConnectedRect = { x, y, width: item.width, height: item.height };
    if (item.open && item.cached) {
      const innerOriginX = x + (item.width - item.cached.innerWidth) / 2;
      const innerOriginY = y + CONNECTED_FRAME_HEADER_HEIGHT + CONNECTED_FRAME_PADDING;

      if (item.cached.firstLessonsBounds) {
        const first = item.cached.firstLessonsBounds;
        const rMinX = Math.min(x, innerOriginX + first.x - 24);
        const rMinY = y;
        const rMaxX = Math.max(
          x + Math.min(item.width, 420),
          innerOriginX + first.x + first.width + 24,
        );
        const rMaxY = Math.max(
          y + CONNECTED_FRAME_HEADER_HEIGHT,
          innerOriginY + first.y + first.height + 24,
        );
        revealRect = {
          x: rMinX,
          y: rMinY,
          width: rMaxX - rMinX,
          height: rMaxY - rMinY,
        };
      }

      const currentClusterById = new Map(
        (item.course.picture?.clusters ?? []).map((cluster) => [cluster.id, cluster]),
      );
      const nodes: LearnConnectedMapNode[] = item.cached.nodes.map((entry) => {
        const worldX = innerOriginX + entry.x;
        const worldY = innerOriginY + entry.y;
        const key = learnMapNodeKey(item.course.sourceId, entry.lesson.slug);
        openNodePosByKey.set(key, { x: worldX, y: worldY, size: entry.size });
        const cluster =
          entry.lesson.cluster !== undefined
            ? (currentClusterById.get(entry.lesson.cluster) ?? entry.cluster)
            : undefined;
        return {
          slug: entry.lesson.slug,
          title: entry.lesson.title,
          x: worldX,
          y: worldY,
          size: entry.size,
          labelWidth: entry.labelWidth,
          labelHeight: entry.labelHeight,
          written: entry.lesson.written,
          result: resolveConnectedLessonResultMark(item.course, entry.lesson.slug),
          ...(entry.lesson.kind === undefined ? {} : { kind: entry.lesson.kind }),
          ...(entry.lesson.role === undefined ? {} : { role: entry.lesson.role }),
          ...(entry.lesson.landmark === undefined ? {} : { landmark: entry.lesson.landmark }),
          ...(cluster === undefined ? {} : { cluster }),
        };
      });

      const edges: LearnConnectedMapEdge[] = item.cached.edges.map((edge) => {
        const shifted = edge.points.map((point) => ({
          x: innerOriginX + point.x,
          y: innerOriginY + point.y,
        }));
        const path =
          shifted.length === 3
            ? `M${shifted[0]!.x},${shifted[0]!.y}Q${shifted[1]!.x},${shifted[1]!.y} ${shifted[2]!.x},${shifted[2]!.y}`
            : shifted.length >= 2
              ? `M${shifted[0]!.x},${shifted[0]!.y}L${shifted[shifted.length - 1]!.x},${shifted[shifted.length - 1]!.y}`
              : "";
        return {
          id: `${item.course.sourceId}:${edge.id}`,
          fromKey: learnMapNodeKey(item.course.sourceId, edge.fromSlug),
          toKey: learnMapNodeKey(item.course.sourceId, edge.toSlug),
          points: shifted,
          path,
          ...(edge.relationship === undefined ? {} : { relationship: edge.relationship }),
          crossCourse: false,
        };
      });

      frames.push({ sourceId: item.course.sourceId, x, y, width: item.width, height: item.height });
      layers.push({
        sourceId: item.course.sourceId,
        title: item.course.title,
        nodes,
        edges,
      });
    }

    const box: LearnConnectedCourseBox = {
      sourceId: item.course.sourceId,
      title: item.course.title,
      x,
      y,
      width: item.width,
      height: item.height,
      open: item.open,
      hasPicture: item.hasPicture,
      stats: item.stats,
      source: item.course.source,
      workspaceRoot: item.course.workspaceRoot,
      resultsAt: item.course.resultsAt,
      newer: item.course.newer,
      isWriting: item.course.isWriting,
      revealRect,
    };
    boxes.push(box);
    boxBySourceId.set(item.course.sourceId, box);
  }

  // Build dashed cross-course edges. Multiple lines from one closed course to the same own lesson
  // merge into a single line anchored cleanly on the closed card's edge.
  const ownBySlug = new Map(ownLayout.nodes.map((entry) => [entry.node.slug, entry]));
  const closedGroups = new Map<
    string,
    { sourceId: string; ownSlug: string; connectedSlugs: string[] }
  >();
  const crossEdges: LearnConnectedCrossEdge[] = [];

  for (const [ownSlug, links] of buildsOnByOwnSlug) {
    const ownEntry = ownBySlug.get(ownSlug);
    if (!ownEntry) continue;
    const toX = ownEntry.x + ownEntry.size / 2;
    const toY = ownEntry.y + ownEntry.size / 2;
    for (const link of links) {
      const box = boxBySourceId.get(link.sourceId);
      if (!box) continue;
      if (box.open) {
        const fromKey = learnMapNodeKey(link.sourceId, link.slug);
        const fromPos = openNodePosByKey.get(fromKey);
        if (!fromPos) continue;
        const fromX = fromPos.x + fromPos.size / 2;
        const fromY = fromPos.y + fromPos.size / 2;
        crossEdges.push({
          id: `cross:${fromKey}->${ownSlug}`,
          sourceId: link.sourceId,
          fromKey,
          toKey: learnMapNodeKey(null, ownSlug),
          points: [
            { x: fromX, y: fromY },
            { x: toX, y: toY },
          ],
          path: `M${fromX},${fromY}L${toX},${toY}`,
          crossCourse: true,
          connectedSlugs: [link.slug],
        });
      } else {
        const groupKey = `${link.sourceId}\u0000${ownSlug}`;
        let group = closedGroups.get(groupKey);
        if (!group) {
          group = { sourceId: link.sourceId, ownSlug, connectedSlugs: [] };
          closedGroups.set(groupKey, group);
        }
        group.connectedSlugs.push(link.slug);
      }
    }
  }

  // Group closed edges by course so anchor points distribute cleanly along the card edge.
  const closedBySource = new Map<
    string,
    Array<{ sourceId: string; ownSlug: string; connectedSlugs: string[] }>
  >();
  for (const group of closedGroups.values()) {
    const list = closedBySource.get(group.sourceId) ?? [];
    list.push(group);
    closedBySource.set(group.sourceId, list);
  }
  for (const [sourceId, groups] of closedBySource) {
    const box = boxBySourceId.get(sourceId);
    if (!box) continue;
    groups.sort((a, b) => {
      const ea = ownBySlug.get(a.ownSlug);
      const eb = ownBySlug.get(b.ownSlug);
      if (!ea || !eb) return a.ownSlug.localeCompare(b.ownSlug);
      return narrow ? ea.x - eb.x : ea.y - eb.y;
    });
    const count = groups.length;
    for (let i = 0; i < count; i++) {
      const group = groups[i]!;
      const ownEntry = ownBySlug.get(group.ownSlug);
      if (!ownEntry) continue;
      const ratio = count === 1 ? 0.5 : (i + 1) / (count + 1);
      const fromPoint = narrow
        ? { x: box.x + box.width * (0.15 + 0.7 * ratio), y: box.y + box.height }
        : { x: box.x + box.width, y: box.y + box.height * (0.18 + 0.64 * ratio) };
      const toX = ownEntry.x + ownEntry.size / 2;
      const toY = ownEntry.y + ownEntry.size / 2;
      crossEdges.push({
        id: `cross-closed:${sourceId}->${group.ownSlug}`,
        sourceId,
        fromKey: `course-box:${sourceId}`,
        toKey: learnMapNodeKey(null, group.ownSlug),
        fromPoint,
        points: [fromPoint, { x: toX, y: toY }],
        path: `M${fromPoint.x},${fromPoint.y}L${toX},${toY}`,
        crossCourse: true,
        connectedSlugs: group.connectedSlugs,
      });
    }
  }

  return {
    boxes,
    frames,
    layers,
    crossEdges,
    buildsOnByOwnSlug,
  };
}

/** Fits the own course together with every connected big node and open frame inside the viewport. */
export function fitLearnMapWithConnected(
  ownLayout: LearnSkillTreeLayout,
  boxes: ReadonlyArray<LearnConnectedRect>,
  viewport: { readonly width: number; readonly height: number },
  inset: LearnConnectedMapInset = {},
): LearnSkillTreeView {
  const right = inset.right ?? 0;
  const top = inset.top ?? 0;
  const availableWidth = Math.max(1, viewport.width - right);
  const availableHeight = Math.max(1, viewport.height - top);
  const own = ownCourseBounds(ownLayout);
  let minX = own.minX;
  let minY = own.minY;
  let maxX = own.maxX;
  let maxY = own.maxY;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  const pad = 40;
  const contentWidth = Math.max(1, maxX - minX + pad * 2);
  const contentHeight = Math.max(1, maxY - minY + pad * 2);
  const scale = Math.max(
    LEARN_SKILL_TREE_MIN_SCALE,
    Math.min(
      LEARN_SKILL_TREE_MAX_SCALE,
      Math.min(availableWidth / contentWidth, availableHeight / contentHeight, 1),
    ),
  );
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    scale,
    x: availableWidth / 2 - cx * scale,
    y: top + availableHeight / 2 - cy * scale,
  };
}

/**
 * Pans the current view just far enough (keeping zoom unchanged) so `rect` is inside the
 * unobstructed viewport. Returns `current` by reference when `rect` is already in view.
 */
export function revealLearnConnectedRect(
  rect: LearnConnectedRect,
  current: LearnSkillTreeView,
  viewport: { readonly width: number; readonly height: number },
  inset: LearnConnectedMapInset = {},
): LearnSkillTreeView {
  const margin = 24;
  const visibleLeft = margin;
  const visibleTop = (inset.top ?? 0) + margin;
  const visibleRight = Math.max(visibleLeft + 1, viewport.width - (inset.right ?? 0) - margin);
  const visibleBottom = Math.max(visibleTop + 1, viewport.height - margin);

  const screenLeft = rect.x * current.scale + current.x;
  const screenTop = rect.y * current.scale + current.y;
  const screenRight = (rect.x + rect.width) * current.scale + current.x;
  const screenBottom = (rect.y + rect.height) * current.scale + current.y;

  let dx = 0;
  if (screenRight - screenLeft > visibleRight - visibleLeft) {
    if (screenLeft < visibleLeft || screenLeft > visibleRight - 48) {
      dx = visibleLeft - screenLeft;
    }
  } else if (screenLeft < visibleLeft) {
    dx = visibleLeft - screenLeft;
  } else if (screenRight > visibleRight) {
    dx = visibleRight - screenRight;
  }

  let dy = 0;
  if (screenBottom - screenTop > visibleBottom - visibleTop) {
    if (screenTop < visibleTop || screenTop > visibleBottom - 48) {
      dy = visibleTop - screenTop;
    }
  } else if (screenTop < visibleTop) {
    dy = visibleTop - screenTop;
  } else if (screenBottom > visibleBottom) {
    dy = visibleBottom - screenBottom;
  }

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return current;
  return {
    x: current.x + dx,
    y: current.y + dy,
    scale: current.scale,
  };
}

/** Session-scoped "Back to <Course>" and return-state restore kept outside the page. */
export interface LearnConnectedReturnTarget {
  readonly fromEnvironmentId: EnvironmentId;
  readonly fromWorkspaceRoot: string;
  readonly fromCourseUid: string | undefined;
  readonly fromCourseTitle: string;
  readonly mapMode: "path" | "graph";
  readonly selectedSlug: string | null;
  readonly selectedConnected: LearnConnectedLessonSelection | null;
  readonly openSourceIds: ReadonlyArray<string>;
}

export interface LearnConnectedRestoreState {
  readonly mapMode: "path" | "graph";
  readonly selectedSlug: string | null;
  readonly selectedConnected: LearnConnectedLessonSelection | null;
  readonly openSourceIds: ReadonlyArray<string>;
}

const learnConnectedReturns = new Map<string, LearnConnectedReturnTarget>();
const learnConnectedRestores = new Map<string, LearnConnectedRestoreState>();

function returnLocationKey(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | null | undefined,
) {
  return learnCourseLocationKey(environmentId, workspaceRoot, undefined);
}

/** Saves where the learner left from, keyed by the destination computer + folder. */
export function saveLearnConnectedReturn(
  targetEnvironmentId: EnvironmentId,
  targetWorkspaceRoot: string,
  target: LearnConnectedReturnTarget,
): void {
  learnConnectedReturns.set(returnLocationKey(targetEnvironmentId, targetWorkspaceRoot), target);
}

export function readLearnConnectedReturn(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | null | undefined,
): LearnConnectedReturnTarget | null {
  if (!environmentId || !workspaceRoot) return null;
  return learnConnectedReturns.get(returnLocationKey(environmentId, workspaceRoot)) ?? null;
}

/** Consumes the return target and stages the origin course's restore state. */
export function triggerLearnConnectedReturn(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | null | undefined,
): LearnConnectedReturnTarget | null {
  if (!environmentId || !workspaceRoot) return null;
  const key = returnLocationKey(environmentId, workspaceRoot);
  const target = learnConnectedReturns.get(key) ?? null;
  if (!target) return null;
  learnConnectedReturns.delete(key);
  learnConnectedRestores.set(
    returnLocationKey(target.fromEnvironmentId, target.fromWorkspaceRoot),
    {
      mapMode: target.mapMode,
      selectedSlug: target.selectedSlug,
      selectedConnected: target.selectedConnected,
      openSourceIds: target.openSourceIds,
    },
  );
  return target;
}

/** Read-only peek so React StrictMode double-initializations never drop a pending restore. */
export function peekLearnConnectedRestore(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | null | undefined,
): LearnConnectedRestoreState | null {
  if (!environmentId || !workspaceRoot) return null;
  return learnConnectedRestores.get(returnLocationKey(environmentId, workspaceRoot)) ?? null;
}

/** Clears a pending restore after commit; when `expected` is provided, only deletes that exact entry. */
export function clearLearnConnectedRestore(
  environmentId: EnvironmentId | null,
  workspaceRoot: string | null | undefined,
  expected?: LearnConnectedRestoreState | null,
): void {
  if (!environmentId || !workspaceRoot) return;
  const key = returnLocationKey(environmentId, workspaceRoot);
  if (expected !== undefined && learnConnectedRestores.get(key) !== expected) return;
  learnConnectedRestores.delete(key);
}

export function forgetLearnConnectedSession(): void {
  learnConnectedReturns.clear();
  learnConnectedRestores.clear();
  defaultConnectedLayoutCache.clear();
}
