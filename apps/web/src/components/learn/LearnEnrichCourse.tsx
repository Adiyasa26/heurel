import { scopeThreadRef } from "@heurel/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnTreeSnapshot } from "@heurel/contracts/learn";
import { LEARN_RELATIONSHIPS_FILE } from "@heurel/shared/learnAuthoring";
import { part, plural, T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { useQuietThreadShell } from "~/state/entities";

import { buildEnrichCourseTurn, learnFreshTutorRunOutcome } from "./learnTutor.logic";
import type { LearnTutorController } from "./useLearnTutor";

type EnrichRun =
  | { readonly phase: "sending" }
  | { readonly phase: "unsent" }
  | { readonly phase: "sent"; readonly threadId: ThreadId; readonly seenThread: boolean }
  | { readonly phase: "completed" | "failed"; readonly threadId: ThreadId };

interface EnrichState {
  readonly workspaceRoot: string;
  readonly courseId: string;
  readonly run: EnrichRun;
}

export type LearnEnrichPhase = "sending" | "unsent" | "working" | "completed" | "failed";

export interface LearnEnrichRunController {
  /** The open course's run, or null when it has none. */
  readonly phase: LearnEnrichPhase | null;
  readonly start: (courseTitle: string) => Promise<void>;
}

/**
 * The one enrichment run of the workspace, tracked by its own tutor thread rather than the tutor
 * pane, so its end re-reads the course with the pane closed, another chat on show, or the course
 * details collapsed.
 */
export function useLearnEnrichRun(input: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly courseId: string | null;
  readonly tutor: LearnTutorController;
  /** Shows the new chat without dropping the conversation on screen. */
  readonly onSent: () => void;
  readonly onSettled: (run: { readonly workspaceRoot: string; readonly courseId: string }) => void;
}): LearnEnrichRunController {
  const { environmentId, workspaceRoot, courseId, tutor } = input;
  const [state, setState] = useState<EnrichState | null>(null);
  const run = state?.run ?? null;
  const tracked = run?.phase === "sent" ? run : null;
  const shell = useQuietThreadShell(
    tracked === null || environmentId === null
      ? null
      : scopeThreadRef(environmentId, tracked.threadId),
  );
  if (state !== null && tracked !== null) {
    const present = shell !== null && shell.deletedAt === null;
    const seenThread = tracked.seenThread || shell !== null;
    const outcome = learnFreshTutorRunOutcome(present ? shell.source.status : null, seenThread);
    if (outcome !== "working") {
      setState({ ...state, run: { phase: outcome, threadId: tracked.threadId } });
    } else if (seenThread !== tracked.seenThread) {
      setState({ ...state, run: { ...tracked, seenThread } });
    }
  }

  const settled = run?.phase === "completed" || run?.phase === "failed" ? run.threadId : null;
  const notifySettled = useEffectEvent(() => {
    if (state !== null) input.onSettled(state);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the tutor's agent writes course files outside React, so a settled run re-reads the course
  useEffect(() => {
    if (settled !== null) notifySettled();
  }, [settled]);

  const own =
    state !== null && state.workspaceRoot === workspaceRoot && state.courseId === courseId;
  const phase: LearnEnrichPhase | null =
    !own || run === null ? null : run.phase === "sent" ? "working" : run.phase;

  const start = async (courseTitle: string) => {
    if (workspaceRoot === null || courseId === null || !tutor.canUseTutor) return;
    const scope = { workspaceRoot, courseId };
    const turn = buildEnrichCourseTurn({ workspaceRoot, courseTitle });
    setState({ ...scope, run: { phase: "sending" } });
    const threadId = await tutor.sendToTutor({
      prompt: turn.prompt,
      titleSeed: `Connections: ${courseTitle}`,
      forceNewThread: true,
      learnContext: turn.brief,
    });
    if (threadId === null) {
      setState({ ...scope, run: { phase: "unsent" } });
      return;
    }
    setState({ ...scope, run: { phase: "sent", threadId, seenThread: false } });
    input.onSent();
  };

  return { phase, start };
}

/**
 * "Enrich existing course": after a preview the learner confirms, a fresh tutor chat adds
 * cross-concept connections to the additive relationships file and nothing else.
 */
export function LearnEnrichCourse({
  tree,
  tutor,
  enrich,
}: {
  readonly tree: Pick<LearnTreeSnapshot, "courseId" | "title" | "nodes"> & {
    readonly relationships?: ReadonlyArray<unknown> | undefined;
  };
  readonly tutor: LearnTutorController;
  readonly enrich: LearnEnrichRunController;
}) {
  const gt = useGT();
  const [previewCourse, setPreviewCourse] = useState<string | null>(null);
  const phase = enrich.phase;
  const working = phase === "sending" || phase === "working";
  const preview = previewCourse === tree.courseId && !working;
  const count = tree.relationships?.length ?? 0;

  if (tree.nodes.length < 2) return null;

  const confirm = async () => {
    setPreviewCourse(null);
    await enrich.start(tree.title);
  };

  return (
    <section
      aria-label={gt`Enrich existing course`}
      className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-40 flex-1">
          <p className="font-medium">
            <T>Connections between concepts</T>
          </p>
          <p className="text-muted-foreground">
            {count === 0
              ? gt`No cross-concept connections yet.`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} cross-concept connection.`,
                    other: part`${{ count }} cross-concept connections.`,
                  },
                )}`}
          </p>
        </div>
        {!working && !preview ? (
          <Button
            size="xs"
            variant="outline"
            disabled={!tutor.canUseTutor || tutor.busy}
            onClick={() => setPreviewCourse(tree.courseId)}
          >
            <T>Enrich course…</T>
          </Button>
        ) : null}
      </div>

      {!tutor.canUseTutor ? (
        <p className="text-muted-foreground">
          <T>The AI tutor is not available for this course here, so it cannot be enriched.</T>
        </p>
      ) : null}

      {preview ? (
        <div className="flex flex-col gap-2 border-t pt-2">
          <ul className="list-disc space-y-1 ps-4 text-muted-foreground">
            <li>
              <T>
                A new tutor chat reads your lessons and adds only connections it can justify. It may
                add none.
              </T>
            </li>
            <li>
              <T>
                It writes only{" "}
                <code>
                  <Var>{LEARN_RELATIONSHIPS_FILE}</Var>
                </code>{" "}
                and keeps every connection already there. Lessons, the course map, exercises, and
                your progress stay unchanged.
              </T>
            </li>
            <li>
              <T>Your course files are sent to the AI provider of the tutor chat's model.</T>
            </li>
            <li>
              <T>
                To undo, remove the added entries from{" "}
                <code>
                  <Var>{LEARN_RELATIONSHIPS_FILE}</Var>
                </code>
                , or delete the file if this run created it. The tutor's reply says which.
              </T>
            </li>
          </ul>
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={() => setPreviewCourse(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              disabled={!tutor.canUseTutor || tutor.busy}
              onClick={() => void confirm()}
            >
              <T>Add connections</T>
            </Button>
          </div>
        </div>
      ) : null}

      {working ? (
        <p role="status" className="text-muted-foreground">
          <T>The tutor is looking for connections. The map updates when it finishes.</T>
        </p>
      ) : phase === "completed" ? (
        <p role="status" className="text-muted-foreground">
          <T>Finished. The tutor chat lists what it added and why.</T>
        </p>
      ) : phase === "failed" ? (
        <p role="alert" className="text-destructive">
          {gt`The tutor request failed.`}
        </p>
      ) : phase === "unsent" ? (
        <p role="alert" className="text-destructive">
          {tutor.error ?? gt`Could not start the tutor chat. Nothing in the course changed.`}
        </p>
      ) : null}
    </section>
  );
}
