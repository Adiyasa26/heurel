import type {
  LearnCheckFreshnessInput,
  LearnCheckFreshnessResult,
  LearnFreshness,
  LearnFreshnessFile,
  LearnFreshnessInput,
  LearnMaterial,
  LearnTarget,
} from "@heurel/contracts/learn";
import {
  fitLearnChanges,
  LEARN_CHANGE_PART_MAX_CHARS,
  type LearnChangePart,
} from "@heurel/provider-core/server/learnFreshnessPrompts";
import type { LearnOutdatedLessonsInput } from "@heurel/provider-core/server/textGeneration";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { learnMaterialLabel } from "@heurel/shared/learnMaterials";
import { versionMatchesLearnRange } from "@heurel/shared/learnVersionDrift";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { isLearnCourseBusy } from "./learnCourseRuns.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import { type LearnError, LearnMaterialError } from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import { hasLikelySecret } from "./learnSecrets.ts";
import * as LearnService from "./LearnService.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MANUAL_COOLDOWN = 10 * MINUTE;
const COURSE_INTERVAL = 30 * DAY;
const FAILURES_UNTIL_MAX_WAIT = 6;
const RESPONSE_TIMEOUT = "90 seconds" as const;
const CHANGED_SOURCE_LIMIT = 3;
const SOURCE_TITLE_MAX_CHARS = 200;
const APP_TEXT_MAX_CHARS = 80;
/** Of what a page does not say now, and of what waits: a long page must not make the file long. */
const KEPT_HASHES_LIMIT = 200;

/**
 * Whether what a course was written from has changed since. Looking at the pages is free; a model
 * is asked only about the parts of a change that it has not seen yet. No lesson ever changes because of it.
 */
export class LearnFreshnessService extends Context.Service<
  LearnFreshnessService,
  {
    readonly get: (input: LearnFreshnessInput) => Effect.Effect<LearnFreshness, LearnError>;
    readonly checkNow: (
      input: LearnCheckFreshnessInput,
    ) => Effect.Effect<LearnCheckFreshnessResult, LearnError>;
    readonly dismiss: (input: LearnFreshnessInput) => Effect.Effect<LearnFreshness, LearnError>;
    /** Checks at most one course that is due, and nothing while the setting is off. */
    readonly checkDue: Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnFreshnessService") {}

type SourceState = LearnFreshnessFile["sourceState"][string];
type Apps = NonNullable<LearnCheckFreshnessInput["discoveredApps"]>;
type Counts = Omit<LearnCheckFreshnessResult, "freshness">;

interface Part extends LearnChangePart {
  /** One for each of its sentences. */
  readonly hashes: ReadonlyArray<string>;
}

type Look =
  | { readonly kind: "unreadable" }
  | { readonly kind: "same"; readonly state: SourceState }
  | {
      readonly kind: "changed";
      readonly state: SourceState;
      readonly title: string;
      readonly ref: string;
      /** What no model has seen yet. */
      readonly parts: ReadonlyArray<Part>;
    };

const LONG_PART = new RegExp(`.{1,${LEARN_CHANGE_PART_MAX_CHARS}}`, "gu");
/** Sentences, so that a small edit does not count a whole paragraph as changed. */
const partsOf = (text: string) =>
  new Set(
    text
      .split(/\n|(?<=[.!?])\s+|(?<=[。！？])/)
      .flatMap((part) => part.replace(/\s+/g, " ").trim().match(LONG_PART) ?? []),
  );

/** The sentences that `other` does not have, by the shared one before them. */
const groupChanges = (parts: ReadonlySet<string>, other: ReadonlySet<string>) => {
  const groups = new Map<string, string[]>();
  let anchor = "";
  for (const part of parts) {
    if (other.has(part)) {
      anchor = part;
      continue;
    }
    const group = groups.get(anchor);
    if (group === undefined) groups.set(anchor, [part]);
    else group.push(part);
  }
  return groups;
};

/** What only one of the two texts says, each old sentence with the new one in its place. */
const compareTexts = (before: string, after: string): ReadonlyArray<LearnChangePart> => {
  const old = partsOf(before);
  const current = partsOf(after);
  const removed = groupChanges(old, current);
  const added = groupChanges(current, old);
  return [...new Set([...added.keys(), ...removed.keys()])].flatMap((anchor) => {
    const [gone = [], arrived = []] = [removed.get(anchor), added.get(anchor)];
    return Array.from({ length: Math.max(gone.length, arrived.length) }, (_, index) => ({
      removed: gone[index],
      added: arrived[index],
    }));
  });
};

const textOf = (parts: ReadonlyArray<Part>, side: "added" | "removed") =>
  parts.flatMap((part) => part[side] ?? []).join("\n");

const headingsOf = (material: string) =>
  Array.from(
    material.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").matchAll(/^#{1,3}\s+(.+?)\s*#*$/gm),
    ([, heading = ""]) => heading,
  );

const toFreshness = (
  file: LearnFreshnessFile | undefined,
  { currentSlug, usedSlugs }: Pick<LearnService.LearnLessonTexts, "currentSlug" | "usedSlugs">,
): LearnFreshness => ({
  ...(file?.checkedAt === undefined ? {} : { checkedAt: file.checkedAt }),
  isDismissed: file?.dismissedAt !== undefined,
  flaggedLessons: (file?.flaggedLessons ?? []).flatMap((lesson) => {
    const slug = currentSlug(lesson.slug);
    return usedSlugs.has(slug) ? [{ ...lesson, slug: slug as typeof lesson.slug }] : [];
  }),
});

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const scheduler = yield* Scheduler.Scheduler;
  const checks = yield* KeyedLock.make<string>();
  const writes = yield* KeyedLock.make<string>();
  const recent = new Map<string, { readonly at: number; readonly counts: Counts }>();
  /** Courses whose own check failed, so that a broken provider is not asked every hour. */
  const failedAt = new Map<string, number>();
  let nextSweepAt = 0;
  /** What the desktop app found last. A check that runs by itself has no other way to know. */
  const lastApps = new Map<string, Apps[number]>();

  const hashOf = (text: string) =>
    digest.digest(Digest.sha256, Buffer.from(text)).pipe(Effect.map(Hex.encode), Effect.orDie);

  const open = Effect.fnUntraced(function* (input: LearnFreshnessInput) {
    const texts = yield* learn.readLessonTexts(input);
    const workspace = yield* overlay.resolveWorkspace(texts.workspaceRoot);
    return { ...texts, workspace };
  });

  /** A copied folder has no web pages of its own: they belong to the original course. */
  const findEntry = Effect.fnUntraced(function* (workspaceRoot: string) {
    const { courseUid } = yield* learn.findCourseUid({ workspaceRoot });
    const entry = LearnRegistryRepository.findLearnRegistryEntryByWorkspace(
      yield* registry.list,
      workspaceRoot,
    );
    return entry === undefined || (courseUid !== undefined && entry.courseUid !== courseUid)
      ? undefined
      : entry;
  });

  const isBusy = (entry: LearnRegistryRepository.LearnRegistryEntry) =>
    drafts.list.pipe(
      Effect.flatMap((list) => isLearnCourseBusy(entry, list)),
      Effect.provideService(ProjectService.ProjectService, projects),
      Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
    );

  const withHashes = (parts: ReadonlyArray<LearnChangePart>) =>
    Effect.forEach(parts, (part) =>
      Effect.forEach(
        [
          ...(part.removed === undefined ? [] : [`-${part.removed}`]),
          ...(part.added === undefined ? [] : [`+${part.added}`]),
        ],
        hashOf,
      ).pipe(
        Effect.map((hashes): Part => ({ ...part, hashes: hashes.map((it) => it.slice(0, 16)) })),
      ),
    );

  const lookAtPage = Effect.fnUntraced(function* (
    courseUid: string,
    item: LearnMaterial,
    known: SourceState | undefined,
  ) {
    const owner = { _tag: "Course", courseUid } as const;
    const page = yield* materials.lookAtPage({
      courseUid,
      sourceId: item.sourceId,
      known: known ?? {},
    });
    if (page === undefined) {
      return known === undefined
        ? ({ kind: "unreadable" } satisfies Look)
        : ({ kind: "same", state: known } satisfies Look);
    }
    const { etag, lastModified } = page.validators;
    const textHash = yield* hashOf(page.text);
    const seen: SourceState = {
      ...(etag === undefined ? {} : { etag }),
      ...(lastModified === undefined ? {} : { lastModified }),
      ...(known?.askedAt === undefined ? {} : { askedAt: known.askedAt }),
      ...(known?.askedParts === undefined ? {} : { askedParts: known.askedParts }),
      textHash,
    };
    if (known?.textHash === textHash) return { kind: "same", state: seen } satisfies Look;
    // The learner allowed the text that was saved, not what the page says today.
    if (hasLikelySecret(Buffer.from(page.text))) return { kind: "unreadable" } satisfies Look;
    const saved = yield* materials.read(owner, item.sourceId);
    if (saved === undefined) return { kind: "unreadable" } satisfies Look;
    const difference = yield* withHashes(compareTexts(saved, page.text));
    const asked = new Set(known?.askedParts);
    const present = new Set(difference.flatMap(({ hashes }) => hashes));
    const isAsked = (hash: string) => asked.has(hash);
    const state = {
      ...seen,
      // Also some that the page took back: it can say them again tomorrow.
      askedParts: [
        ...[...asked].filter((hash) => !present.has(hash)).slice(-KEPT_HASHES_LIMIT),
        ...[...present].filter(isAsked),
      ],
    };
    const queue = new Map((known?.waitingParts ?? []).map((hash, index) => [hash, index]));
    const placeOf = ({ hashes }: Part) =>
      Math.min(queue.size, ...hashes.map((hash) => queue.get(hash) ?? queue.size));
    // The longest waiting first, or new text at the top of a page would keep out what is below it.
    const parts = difference
      .filter(({ hashes }) => !hashes.every(isAsked))
      .toSorted((a, b) => placeOf(a) - placeOf(b));
    if (parts.length === 0) return { kind: "same", state } satisfies Look;
    return {
      kind: "changed",
      state,
      title: item.name,
      ref: learnMaterialLabel(item),
      parts,
    } satisfies Look;
  });

  /** Undefined when nobody knows the version, or whether the lessons were written for it. */
  const lookAtApp = Effect.fnUntraced(function* (
    target: LearnTarget | undefined,
    known: LearnFreshnessFile["sourceState"],
  ) {
    if (target?.appId === undefined || target.versionRange === undefined) return undefined;
    const app = lastApps.get(target.appId);
    if (app?.version === undefined) return undefined;
    const isMatch = versionMatchesLearnRange(app.version, target.versionRange, {
      appId: target.appId,
    });
    if (isMatch === undefined) return undefined;
    const key = `app:${target.appId}`;
    if (isMatch) return { key, look: { kind: "same", state: {} } satisfies Look };
    // Only the main version: an app that updates itself every week is not news every week.
    const mainVersion = /\d+/.exec(app.version)?.[0] ?? app.version;
    const state: SourceState = {
      textHash: yield* hashOf(`${target.versionRange}\n${mainVersion}`),
    };
    if (known[key]?.textHash === state.textHash) {
      return { key, look: { kind: "same", state } satisfies Look };
    }
    const [name, range, version] = [
      target.displayName ?? app.displayName,
      target.versionRange,
      app.version,
    ].map((text) => text.slice(0, APP_TEXT_MAX_CHARS).trim());
    return {
      key,
      look: {
        kind: "changed",
        state,
        title: `${name} ${version}`,
        ref: "App",
        parts: yield* withHashes([
          {
            removed: `The lessons were written for ${name} ${range}.`,
            added: `The learner now uses ${name} ${version}.`,
          },
        ]),
      } satisfies Look,
    };
  });

  const askModel = Effect.fnUntraced(
    function* (input: Pick<LearnOutdatedLessonsInput, "changes" | "lessons">) {
      const { textGenerationModelSelection } = yield* serverSettings.getSettings;
      // An empty folder, so a CLI provider cannot look at the course or the learner's notes.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-freshness-" });
      return yield* textGeneration.findOutdatedLearnLessons({
        ...input,
        cwd,
        modelSelection: textGenerationModelSelection,
        responseTimeout: RESPONSE_TIMEOUT,
      });
    },
    Effect.scoped,
    // Provider errors and nested HTTP spans can echo the page.
    Effect.withTracerEnabled(false),
    Effect.mapError((cause) => classifyLearnGenerationFailure("checkFreshness", cause)),
  );

  /** The caller holds the course's check lock. */
  const check = Effect.fn("LearnFreshnessService.check")(function* (
    input: LearnFreshnessInput,
    courseUid: string,
    mayAskModel: Effect.Effect<boolean, LearnError>,
  ) {
    const course = yield* open(input);
    const tree = yield* learn.getTree(input);
    const before = yield* overlay.readFreshness(course.workspace);
    const known = before?.sourceState ?? {};
    const { materials: items } = yield* materials.list({ _tag: "Course", courseUid });
    const pages = items.filter(
      (item) => item.page !== undefined && item.needsConsent !== true && item.missing !== true,
    );
    const looks = new Map<string, Look>(
      yield* Effect.forEach(
        pages,
        (item) =>
          lookAtPage(courseUid, item, known[item.sourceId]).pipe(
            Effect.orElseSucceed((): Look => ({ kind: "unreadable" })),
            Effect.map((look) => [item.sourceId, look] as const),
          ),
        { concurrency: 2 },
      ),
    );
    const app = yield* lookAtApp(tree.target, known);
    const all = [...(app === undefined ? [] : [[app.key, app.look] as const]), ...looks];
    // The ones that waited longest first, or a page that always changes would keep others out.
    const lastAskedAt = (key: string) => Date.parse(known[key]?.askedAt ?? "1970-01-01");
    const changed = all
      .flatMap(([key, look]) => (look.kind === "changed" ? [{ key, look }] : []))
      .toSorted((a, b) => lastAskedAt(a.key) - lastAskedAt(b.key));
    const candidates = changed.slice(0, CHANGED_SOURCE_LIMIT);
    const fitting = fitLearnChanges(candidates.map(({ look }) => look.parts));
    const asked = candidates.map((entry, index) => ({ ...entry, sent: fitting[index] ?? [] }));
    const unreadablePages = [...looks.values()].filter(({ kind }) => kind === "unreadable").length;
    const counts: Counts = {
      pages: pages.length,
      unreadablePages,
      postponedPages:
        changed.length - asked.filter(({ look, sent }) => sent.length === look.parts.length).length,
      comparedSources: all.length - unreadablePages,
    };
    if (counts.comparedSources === 0) {
      return { counts, freshness: toFreshness(before, course), isDone: false };
    }

    let flagged: LearnFreshnessFile["flaggedLessons"] = [];
    if (asked.length > 0) {
      if (!(yield* mayAskModel)) {
        return { counts, freshness: toFreshness(before, course), isDone: false };
      }
      const headings = new Map(course.lessons.map((it) => [it.slug, headingsOf(it.material)]));
      const answer = yield* askModel({
        changes: asked.map(({ look, sent }) => ({
          ref: look.ref,
          removed: textOf(sent, "removed"),
          added: textOf(sent, "added"),
        })),
        lessons: tree.nodes.map(({ slug, title }) => ({
          slug,
          title,
          headings: headings.get(slug) ?? [],
        })),
      });
      flagged = answer.flaggedLessons.flatMap(({ reason, slug, source }) => {
        const node = tree.nodes.find((entry) => entry.slug === slug);
        if (node === undefined) return [];
        const from = asked.find(({ look }) => look.ref === source)?.look.title;
        return [
          {
            slug: node.slug,
            reason,
            ...(from === undefined
              ? {}
              : { sourceTitle: from.slice(0, SOURCE_TITLE_MAX_CHARS).trim() }),
          },
        ];
      });
    }

    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const seen = Object.fromEntries<SourceState>([
      ...all.flatMap(([key, look]) => (look.kind === "same" ? [[key, look.state] as const] : [])),
      ...asked.map(({ key, look, sent }) => {
        const askedParts = [
          ...new Set([...(look.state.askedParts ?? []), ...sent.flatMap(({ hashes }) => hashes)]),
        ];
        const waitingParts = look.parts
          .slice(sent.length)
          .flatMap(({ hashes }) => hashes.filter((hash) => !askedParts.includes(hash)))
          .slice(0, KEPT_HASHES_LIMIT);
        // Without a hash or validators, the page is read again for the parts that did not fit.
        const state = sent.length === look.parts.length ? look.state : { waitingParts };
        return [key, { ...state, askedParts, askedAt: checkedAt }] as const;
      }),
    ]);
    const isStillThere = (key: string) => key.startsWith("app:") || looks.has(key);
    const file = yield* writes.withLock(
      courseUid,
      Effect.gen(function* () {
        // The learner can have dismissed the old ones while the model read.
        const current = yield* overlay.readFreshness(course.workspace);
        const old = current?.flaggedLessons ?? [];
        const stillOpen = current?.dismissedAt === undefined ? old : [];
        const next: LearnFreshnessFile = {
          version: 1,
          checkedAt,
          sourceState: {
            ...Object.fromEntries(Object.entries(known).filter(([key]) => isStillThere(key))),
            ...seen,
          },
          ...(flagged.length > 0
            ? {
                flaggedLessons: [
                  ...flagged,
                  ...stillOpen.filter(
                    (lesson) => !flagged.some(({ slug }) => slug === lesson.slug),
                  ),
                ],
              }
            : {
                flaggedLessons: old,
                ...(current?.dismissedAt === undefined ? {} : { dismissedAt: current.dismissedAt }),
              }),
        };
        yield* overlay.writeFreshness(course.workspace, course.courseId, next);
        return next;
      }),
    );
    recent.set(courseUid, { at: yield* Clock.currentTimeMillis, counts });
    failedAt.delete(courseUid);
    return { counts, freshness: toFreshness(file, course), isDone: true };
  });

  const get: LearnFreshnessService["Service"]["get"] = Effect.fn("LearnFreshnessService.get")(
    function* (input) {
      const course = yield* open(input);
      return toFreshness(yield* overlay.readFreshness(course.workspace), course);
    },
  );

  const checkNow: LearnFreshnessService["Service"]["checkNow"] = Effect.fn(
    "LearnFreshnessService.checkNow",
  )(function* ({ discoveredApps, ...input }) {
    for (const app of discoveredApps ?? []) lastApps.set(app.appId, app);
    const { workspaceRoot } = yield* learn.readLessonTexts(input);
    const entry = yield* findEntry(workspaceRoot);
    if (entry === undefined) {
      const freshness = yield* get(input);
      return { freshness, pages: 0, unreadablePages: 0, postponedPages: 0, comparedSources: 0 };
    }
    return yield* checks.withLock(
      entry.courseUid,
      Effect.gen(function* () {
        const last = recent.get(entry.courseUid);
        if (last !== undefined && (yield* Clock.currentTimeMillis) - last.at < MANUAL_COOLDOWN) {
          return { freshness: yield* get(input), ...last.counts };
        }
        if (yield* isBusy(entry))
          return yield* new LearnMaterialError({ reason: "course-writing" });
        const { counts, freshness } = yield* check(input, entry.courseUid, Effect.succeed(true));
        return { freshness, ...counts };
      }),
    );
  });

  const dismiss: LearnFreshnessService["Service"]["dismiss"] = Effect.fn(
    "LearnFreshnessService.dismiss",
  )(function* (input) {
    const course = yield* open(input);
    const entry = yield* findEntry(course.workspaceRoot);
    return yield* writes.withLock(
      entry?.courseUid ?? course.workspaceRoot,
      Effect.gen(function* () {
        const file = yield* overlay.readFreshness(course.workspace);
        if (file === undefined || file.dismissedAt !== undefined) return toFreshness(file, course);
        const next = { ...file, dismissedAt: DateTime.formatIso(yield* DateTime.now) };
        yield* overlay.writeFreshness(course.workspace, course.courseId, next);
        return toFreshness(next, course);
      }),
    );
  });

  const isOn = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.learnMonthlyCheckEnabled),
    Effect.orElseSucceed(() => false),
  );

  /** Kept on disk as well: the desktop app restarts often, and the pages can be gone for good. */
  const noteFailure = Effect.fnUntraced(function* (courseUid: string, workspaceRoot: string) {
    const now = yield* DateTime.now;
    failedAt.set(courseUid, now.epochMilliseconds);
    yield* writes
      .withLock(
        courseUid,
        Effect.gen(function* () {
          const course = yield* open({ workspaceRoot });
          const file = yield* overlay.readFreshness(course.workspace);
          yield* overlay.writeFreshness(course.workspace, course.courseId, {
            version: 1,
            sourceState: {},
            flaggedLessons: [],
            ...file,
            failure: { at: DateTime.formatIso(now), count: (file?.failure?.count ?? 0) + 1 },
          });
        }),
      )
      .pipe(Effect.ignore);
  });

  const checkDue: LearnFreshnessService["Service"]["checkDue"] = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now < nextSweepAt || !(yield* isOn)) return;
    nextSweepAt = now + HOUR;
    const courses = yield* Effect.forEach(yield* registry.list, (entry) =>
      overlay.resolveWorkspace(entry.workspaceRoot).pipe(
        Effect.flatMap(overlay.readFreshness),
        // A folder that is gone or cannot be read is not checked.
        Effect.map((file) => {
          const checkedAt = file?.checkedAt === undefined ? 0 : Date.parse(file.checkedAt);
          if (file?.failure === undefined) {
            return [{ entry, triedAt: checkedAt, dueAt: checkedAt + COURSE_INTERVAL }];
          }
          const triedAt = Date.parse(file.failure.at);
          // 1, 2, 4, 8 and 16 days, and then as long as after a check that worked.
          const wait =
            file.failure.count < FAILURES_UNTIL_MAX_WAIT
              ? DAY * 2 ** (file.failure.count - 1)
              : COURSE_INTERVAL;
          return [{ entry, triedAt, dueAt: triedAt + wait }];
        }),
        Effect.orElseSucceed(() => []),
      ),
    ).pipe(Effect.map((list) => list.flat().toSorted((a, b) => a.triedAt - b.triedAt)));
    // Also after a restart, there is one check an hour at most.
    const newest = Math.max(0, ...courses.map(({ triedAt }) => triedAt));
    if (now - newest < HOUR) {
      nextSweepAt = newest + HOUR;
      return;
    }
    for (const { dueAt, entry } of courses) {
      const { archivedAt, courseUid, workspaceRoot } = entry;
      if (archivedAt !== undefined || now < dueAt) continue;
      if (now - (failedAt.get(courseUid) ?? -DAY) < DAY) continue;
      if (yield* isBusy(entry)) continue;
      const result = yield* checks
        .withLock(courseUid, check({ workspaceRoot }, courseUid, isOn))
        .pipe(Effect.result);
      if (Result.isSuccess(result)) {
        const { counts, isDone } = result.success;
        // A course without web pages costs nothing, so the next one can have its turn.
        if (!isDone && counts.pages === 0) continue;
        if (!isDone && (yield* isOn)) yield* noteFailure(courseUid, workspaceRoot);
        return;
      }
      yield* noteFailure(courseUid, workspaceRoot);
      yield* Effect.logWarning("Learn could not check a course for outdated lessons", {
        error: result.failure._tag,
      });
      return;
    }
  }).pipe(Effect.withSpan("LearnFreshnessService.checkDue"));

  yield* scheduler.register("learn-freshness", checkDue);

  return LearnFreshnessService.of({ get, checkNow, dismiss, checkDue });
});

export const layer = Layer.effect(LearnFreshnessService, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnOverlayService.layer,
      LearnDraftRepository.layer,
      LearnRegistryRepository.layer,
    ),
  ),
);
