import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnConnectedCourse,
  LearnConnectedCoursePicture,
  LearnConnectedCourseSource,
  LearnConnectedLesson,
  LearnTreeNodeSummary,
} from "@heurel/contracts/learn";
import type { LearnMapPoint } from "@heurel/shared/learnIsland";
import {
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
  type LearnSkillTreeGeometry,
  type LearnSkillTreeView,
} from "./learnSkillTree.logic";

import {
  LEARN_CLOSED_ISLAND_RADIUS,
  LEARN_ISLAND_SHORE,
  type LearnIslandArrangement,
  placeLearnIslands,
} from "./learnMapIslands.logic";

export interface LearnConnectedMapInset {
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
}

/** Height kept free above a fitted map, where the top island's name goes. */
const MAP_FIT_TOP_PX = 72;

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
  /** Present when the connected course is closed so the line starts in the middle of its island. */
  readonly fromPoint?: { readonly x: number; readonly y: number } | undefined;
  readonly connectedSlugs: ReadonlyArray<string>;
}

export interface LearnConnectedMapArrangement {
  readonly boxes: ReadonlyArray<LearnConnectedCourseBox>;
  readonly layers: ReadonlyArray<LearnConnectedMapLayer>;
  readonly crossEdges: ReadonlyArray<LearnConnectedCrossEdge>;
  readonly buildsOnByOwnSlug: ReadonlyMap<string, ReadonlyArray<LearnConnectedBuildsOnLink>>;
}

interface CachedConnectedCourseLayout {
  readonly structureKey: string;
  /** Middle of the lessons, and the distance from it to the shore. */
  readonly center: LearnMapPoint;
  readonly radius: number;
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
    readonly relationship: LearnConnectedCoursePicture["relationships"][number]["kind"] | undefined;
  }>;
}

/** Corners of a connected course's lessons, by slug. */
export type LearnConnectedPlaces = ReadonlyMap<string, LearnMapPoint>;
export type LearnConnectedLayoutCache = Map<string, CachedConnectedCourseLayout>;

const MAX_DEFAULT_LAYOUT_CACHE = 64;
const defaultConnectedLayoutCache: LearnConnectedLayoutCache = new Map();

function readOrComputeConnectedPictureLayout(
  sourceId: string,
  picture: LearnConnectedCoursePicture,
  cache?: LearnConnectedLayoutCache | undefined,
  savedPlaces?: ((sourceId: string) => LearnConnectedPlaces | undefined) | undefined,
): CachedConnectedCourseLayout {
  const structureKey = connectedPictureStructureKey(picture);
  if (cache) {
    const existing = cache.get(sourceId);
    if (existing && existing.structureKey === structureKey) return existing;
    const previous = existing
      ? new Map(existing.nodes.map(({ lesson, x, y }) => [lesson.slug, { x, y }]))
      : savedPlaces?.(sourceId);
    const built = layoutConnectedPictureUncached(structureKey, picture, previous);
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

/** What the learner can do with a connected course from the map or from its lists. */
export function learnConnectedCourseAbilities(course: LearnConnectedCourse): {
  readonly show: boolean;
  readonly goTo: boolean;
  readonly update: boolean;
} {
  const reachable = course.source !== "missing" && course.source !== "unchecked";
  return {
    show: course.picture !== undefined && course.picture.lessons.length > 0,
    goTo: reachable && course.workspaceRoot !== undefined,
    update:
      reachable && course.source !== "unreadable" && (course.newer || course.picture === undefined),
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
  previousPositions?: LearnConnectedPlaces | undefined,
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
    previousPositions,
  });

  const nodes = geometry.nodes.map((entry) => {
    const lesson = lessonBySlug.get(entry.node.slug)!;
    return {
      lesson,
      x: entry.x,
      y: entry.y,
      size: entry.size,
      labelWidth: entry.labelWidth,
      labelHeight: entry.labelHeight,
      cluster: lesson.cluster !== undefined ? clusterById.get(lesson.cluster) : undefined,
    };
  });
  return {
    structureKey,
    ...islandCircle(nodes),
    nodes,
    edges: geometry.edges.map((edge) => ({
      id: edge.id,
      fromSlug: edge.from,
      toSlug: edge.to,
      points: edge.points,
      relationship: edge.relationship,
    })),
  };
}

function islandCircle(nodes: ReadonlyArray<LearnMapPoint & { readonly size: number }>): {
  readonly center: LearnMapPoint;
  readonly radius: number;
} {
  if (nodes.length === 0) return { center: { x: 0, y: 0 }, radius: LEARN_CLOSED_ISLAND_RADIUS };
  const xs = nodes.map((node) => node.x + node.size / 2);
  const ys = nodes.map((node) => node.y + node.size / 2);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const reach = Math.max(...xs.map((left, index) => Math.hypot(left - x, ys[index]! - y)));
  return { center: { x, y }, radius: reach + LEARN_ISLAND_SHORE };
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
 * Places every connected course as an island around the own course, without moving any own
 * lesson. See `placeLearnIslands` for what keeps an island in its place.
 */
export function layoutLearnConnectedCourses(
  ownLayout: Pick<LearnSkillTreeGeometry, "nodes">,
  courses: ReadonlyArray<LearnConnectedCourse>,
  openSourceIds: ReadonlySet<string>,
  options: {
    readonly arrangement?: LearnIslandArrangement | undefined;
    readonly cache?: LearnConnectedLayoutCache | undefined;
    /** Where a course's lessons stood last time, for one that is not in `cache` yet. */
    readonly savedPlaces?: ((sourceId: string) => LearnConnectedPlaces | undefined) | undefined;
  } = {},
): LearnConnectedMapArrangement {
  const buildsOnByOwnSlug = resolveLearnBuildsOn(
    ownLayout.nodes.map((entry) => entry.node),
    courses,
  );
  if (courses.length === 0) {
    return { boxes: [], layers: [], crossEdges: [], buildsOnByOwnSlug };
  }

  const sized = courses.map((course) => {
    const stats = summarizeLearnConnectedCourse(course);
    const cached =
      course.picture && stats.totalLessons > 0
        ? readOrComputeConnectedPictureLayout(
            course.sourceId,
            course.picture,
            options.cache,
            options.savedPlaces,
          )
        : null;
    return {
      course,
      stats,
      cached,
      open: cached !== null && openSourceIds.has(course.sourceId),
      radius: cached?.radius ?? LEARN_CLOSED_ISLAND_RADIUS,
    };
  });
  const own = islandCircle(ownLayout.nodes);
  const centers = placeLearnIslands(
    { ...own.center, radius: own.radius },
    sized,
    options.arrangement,
  );

  const boxes: LearnConnectedCourseBox[] = [];
  const layers: LearnConnectedMapLayer[] = [];
  const boxBySourceId = new Map<string, LearnConnectedCourseBox>();
  const openNodePosByKey = new Map<
    string,
    { readonly x: number; readonly y: number; readonly size: number }
  >();

  sized.forEach((item, index) => {
    const center = centers[index]!;
    const { sourceId } = item.course;
    if (item.open && item.cached) {
      const dx = center.x - item.cached.center.x;
      const dy = center.y - item.cached.center.y;
      const currentClusterById = new Map(
        (item.course.picture?.clusters ?? []).map((cluster) => [cluster.id, cluster]),
      );
      const nodes = item.cached.nodes.map((entry): LearnConnectedMapNode => {
        const { lesson } = entry;
        const x = entry.x + dx;
        const y = entry.y + dy;
        openNodePosByKey.set(learnMapNodeKey(sourceId, lesson.slug), { x, y, size: entry.size });
        const cluster =
          lesson.cluster !== undefined
            ? (currentClusterById.get(lesson.cluster) ?? entry.cluster)
            : undefined;
        return {
          slug: lesson.slug,
          title: lesson.title,
          x,
          y,
          size: entry.size,
          labelWidth: entry.labelWidth,
          labelHeight: entry.labelHeight,
          written: lesson.written,
          result: resolveConnectedLessonResultMark(item.course, lesson.slug),
          ...(lesson.kind === undefined ? {} : { kind: lesson.kind }),
          ...(lesson.role === undefined ? {} : { role: lesson.role }),
          ...(lesson.landmark === undefined ? {} : { landmark: lesson.landmark }),
          ...(cluster === undefined ? {} : { cluster }),
        };
      });
      const edges = item.cached.edges.map((edge): LearnConnectedMapEdge => {
        const points = edge.points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
        const [from, control, to] = points;
        return {
          id: `${sourceId}:${edge.id}`,
          fromKey: learnMapNodeKey(sourceId, edge.fromSlug),
          toKey: learnMapNodeKey(sourceId, edge.toSlug),
          points,
          path: `M${from!.x},${from!.y}Q${control!.x},${control!.y} ${to!.x},${to!.y}`,
          ...(edge.relationship === undefined ? {} : { relationship: edge.relationship }),
          crossCourse: false,
        };
      });
      layers.push({ sourceId, title: item.course.title, nodes, edges });
    }

    const radius = item.open ? item.radius : LEARN_CLOSED_ISLAND_RADIUS;
    const box: LearnConnectedCourseBox = {
      sourceId,
      title: item.course.title,
      x: center.x - radius,
      y: center.y - radius,
      width: radius * 2,
      height: radius * 2,
      open: item.open,
      hasPicture: item.course.picture !== undefined,
      stats: item.stats,
      source: item.course.source,
      workspaceRoot: item.course.workspaceRoot,
      resultsAt: item.course.resultsAt,
      newer: item.course.newer,
      isWriting: item.course.isWriting,
    };
    boxes.push(box);
    boxBySourceId.set(sourceId, box);
  });

  // Build dashed cross-course edges. Multiple lines from one closed course to the same own lesson
  // merge into a single line from the middle of its island.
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

  for (const group of closedGroups.values()) {
    const box = boxBySourceId.get(group.sourceId);
    const ownEntry = ownBySlug.get(group.ownSlug);
    if (!box || !ownEntry) continue;
    const fromPoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const toX = ownEntry.x + ownEntry.size / 2;
    const toY = ownEntry.y + ownEntry.size / 2;
    crossEdges.push({
      id: `cross-closed:${group.sourceId}->${group.ownSlug}`,
      sourceId: group.sourceId,
      fromKey: `course-box:${group.sourceId}`,
      toKey: learnMapNodeKey(null, group.ownSlug),
      fromPoint,
      points: [fromPoint, { x: toX, y: toY }],
      path: `M${fromPoint.x},${fromPoint.y}L${toX},${toY}`,
      crossCourse: true,
      connectedSlugs: group.connectedSlugs,
    });
  }

  return { boxes, layers, crossEdges, buildsOnByOwnSlug };
}

/**
 * Fits the own course and every connected island, with room for the names above them. When they
 * do not fit at the smallest zoom, it centers the own course.
 */
export function fitLearnMapWithConnected(
  ownLayout: Pick<LearnSkillTreeGeometry, "nodes">,
  boxes: ReadonlyArray<LearnConnectedRect>,
  viewport: { readonly width: number; readonly height: number },
  inset: LearnConnectedMapInset = {},
): LearnSkillTreeView {
  const right = inset.right ?? 0;
  const top = (inset.top ?? 0) + (boxes.length ? MAP_FIT_TOP_PX : 32);
  const availableWidth = Math.max(1, viewport.width - right);
  const availableHeight = Math.max(1, viewport.height - top);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const entry of ownLayout.nodes) {
    const x = entry.x + entry.size / 2;
    const y = entry.y + entry.size / 2;
    minX = Math.min(minX, x - LEARN_ISLAND_SHORE);
    minY = Math.min(minY, y - LEARN_ISLAND_SHORE);
    maxX = Math.max(maxX, x + LEARN_ISLAND_SHORE);
    maxY = Math.max(maxY, y + LEARN_ISLAND_SHORE);
  }
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (minX > maxX) minX = minY = maxX = maxY = 0;
  const pad = 12;
  const contentWidth = Math.max(1, maxX - minX + pad * 2);
  const contentHeight = Math.max(1, maxY - minY + pad * 2);
  const wanted = Math.min(availableWidth / contentWidth, availableHeight / contentHeight, 1);
  const scale = Math.max(LEARN_SKILL_TREE_MIN_SCALE, Math.min(LEARN_SKILL_TREE_MAX_SCALE, wanted));
  // Too many courses for one readable view: the learner's own stays in the middle.
  const own = wanted < scale ? islandCircle(ownLayout.nodes).center : null;
  const cx = own?.x ?? (minX + maxX) / 2;
  const cy = own?.y ?? (minY + maxY) / 2;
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
  readonly hiddenSourceIds: ReadonlyArray<string>;
}

export interface LearnConnectedRestoreState {
  readonly mapMode: "path" | "graph";
  readonly selectedSlug: string | null;
  readonly selectedConnected: LearnConnectedLessonSelection | null;
  readonly hiddenSourceIds: ReadonlyArray<string>;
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
      hiddenSourceIds: target.hiddenSourceIds,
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
