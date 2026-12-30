import type { LearnTreeSnapshot } from "@heurel/contracts/learn";
import { skippedLearnSlugs } from "@heurel/shared/learnTree";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, ChevronsRightIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { isElectron } from "~/env";

import { learnNodeKindMeta } from "./learnNodeMeta";
import { summarizeLearnSkillTree } from "./learnSkillTree.logic";

interface LearnFinalProjectBannerProps {
  readonly tree: LearnTreeSnapshot;
  readonly canStart: boolean;
  readonly canCancel: boolean;
  readonly busy: boolean;
  /** "Not now" was chosen here before, so the entry card is a strip. */
  readonly notNow: boolean;
  readonly onNotNow: () => void;
  readonly onStart: (capstoneSlug: string) => void;
  readonly onCancel: () => void;
  readonly onOpenLesson: (slug: string) => void;
}

const rowClass =
  "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 bg-card/85 px-5 text-xs";

function DesktopCheckNote({ node }: { readonly node: LearnTreeSnapshot["nodes"][number] }) {
  return node.needsWindowCheck === true && !isElectron ? (
    <p className="text-muted-foreground">
      <T>Checking this needs the Heurel desktop app.</T>
    </p>
  ) : null;
}

/** The final project's place above the map: going straight to it, its open checks, and the end. */
export function LearnFinalProjectBanner({
  tree,
  canStart,
  canCancel,
  busy,
  notNow,
  onNotNow,
  onStart,
  onCancel,
  onOpenLesson,
}: LearnFinalProjectBannerProps) {
  const gt = useGT();
  const m = useMessages();
  const nodeOf = (slug: string | undefined) => tree.nodes.find((node) => node.slug === slug);
  const status = tree.courseCompletion?.status;

  if (status === "capstone-passed-needs-remaining") {
    const remaining = (tree.courseCompletion?.missingCheckSlugs ?? []).flatMap(
      (slug) => nodeOf(slug) ?? [],
    );
    return (
      <section
        data-testid="learn-final-project-remaining"
        aria-labelledby="learn-final-project-heading"
        className="shrink-0 space-y-2 border-b border-border/60 bg-card/85 px-5 py-2.5 text-xs"
      >
        <div className="space-y-0.5">
          <h2 id="learn-final-project-heading" className="font-medium text-foreground">
            {gt`${plural(
              { count: remaining.length },
              {
                "=1": "Final project passed! Finish 1 remaining check",
                other: part`Final project passed! Finish ${{ count: remaining.length }} remaining checks`,
              },
            )}`}
          </h2>
          <p className="text-muted-foreground">
            <T>
              Your project didn't cover these hands-on skills. Pass them to complete the course.
            </T>
          </p>
        </div>
        <ul className="max-h-40 divide-y divide-border/60 overflow-y-auto">
          {remaining.map((node) => {
            const kind = m(learnNodeKindMeta(node).label);
            const chapter = tree.clusters?.find((cluster) => cluster.id === node.cluster)?.title;
            return (
              <li key={node.slug} className="flex items-center justify-between gap-3 py-1.5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{node.title}</p>
                  <p className="truncate text-muted-foreground">
                    {chapter ? `${kind} · ${chapter}` : kind}
                  </p>
                  <DesktopCheckNote node={node} />
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Open the check of ${{ title: node.title }}`}
                  onClick={() => onOpenLesson(node.slug)}
                >
                  <T>Open check</T>
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  if (status === "completed-via-capstone") {
    const mastered = summarizeLearnSkillTree(tree).owned;
    const skipped = skippedLearnSlugs(tree).size;
    return (
      <div data-testid="learn-final-project-completed" className={`${rowClass} py-1.5`}>
        <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground tabular-nums">
          <ChevronsRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {gt`${{ mastered }} mastered · ${{ skipped }} skipped (open anytime)`}
        </p>
        <Badge size="micro" variant="success">
          <CheckIcon />
          <T>Via final project</T>
        </Badge>
      </div>
    );
  }

  const challenged = nodeOf(tree.capstoneChallenge?.capstoneSlug);
  if (challenged !== undefined && tree.capstoneChallenge?.completedAt === undefined) {
    return (
      <div data-testid="learn-final-project-started" className={`${rowClass} py-1.5`}>
        <div className="min-w-0">
          <p className="text-muted-foreground">
            <T>
              The final project is open: <Var name="title">{challenged.title}</Var>
            </T>
          </p>
          <DesktopCheckNote node={challenged} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="xs" variant="outline" onClick={() => onOpenLesson(challenged.slug)}>
            <T>Open the final project</T>
          </Button>
          {canCancel ? (
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={onCancel}>
              <T>Back to the lessons</T>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const capstone = nodeOf(tree.challengeableCapstoneSlug);
  if (capstone === undefined || !canStart) return null;
  const start = (
    <Button
      size="xs"
      variant={notNow ? "outline" : "default"}
      data-testid="learn-final-project-start"
      disabled={busy || (capstone.needsWindowCheck === true && !isElectron)}
      onClick={() => onStart(capstone.slug)}
    >
      <T>Try the final project</T>
    </Button>
  );
  if (notNow) {
    return (
      <div data-testid="learn-final-project-strip" className={`${rowClass} py-1`}>
        <div>
          <p className="text-muted-foreground">
            <T>Already know this?</T>
          </p>
          <DesktopCheckNote node={capstone} />
        </div>
        {start}
      </div>
    );
  }
  return (
    <div data-testid="learn-final-project-card" className={`${rowClass} py-2.5`}>
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-foreground">
          <T>Already know this? Try the final project</T>
        </p>
        <p className="text-muted-foreground">
          <T>
            Pass <Var name="title">{capstone.title}</Var> on your own to finish the course. Earlier
            lessons stay open if you want them later.
          </T>
        </p>
        <DesktopCheckNote node={capstone} />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {start}
        <Button size="xs" variant="ghost-muted" onClick={() => onNotNow()}>
          <T>Not now</T>
        </Button>
      </div>
    </div>
  );
}
