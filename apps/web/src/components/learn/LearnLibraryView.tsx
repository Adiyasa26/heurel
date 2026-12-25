import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT } from "gt-react";
import { ArrowRightIcon, PlusIcon, SearchIcon } from "lucide-react";
import { use, useState } from "react";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Spinner } from "../ui/spinner";
import { LearnBookCover } from "./LearnBookSpine";
import { LearnLibraryCollection, navigateLibraryBooks } from "./LearnLibraryCollection";
import { LearnLibraryCrumb } from "./LearnLibraryCrumb";
import { LearnPageHeader } from "./LearnPageHeader";
import { LearnPaperStack } from "./LearnPaperStack";
import { LearnLibraryContext, resumeSearch } from "./useLearnLibrary";
import { useLearnStarters } from "./LearnPlanningView";

export function LearnLibraryView() {
  const studio = use(LearnLibraryContext);
  const navigate = useNavigate();
  const gt = useGT();
  const starters = useLearnStarters();
  const [query, setQuery] = useState("");
  if (!studio) return null;
  const { library, permissions, environmentId, groups, drafts, archivedDrafts, plan, refresh } =
    studio;
  const progress = library?.courses.find(
    (course) => course.workspaceRoot === library.resume?.workspaceRoot,
  )?.progress;
  const resume = library?.resume;
  const empty = library && !library.courses.length && !drafts.length && !archivedDrafts.length;
  const searching = query.trim().length > 0;
  const courseCount = groups.active.length + groups.completed.length;
  // Until the learner chose the results of a course, nobody knows its progress.
  const known = [...groups.active, ...groups.completed].filter((c) => !c.resultsIssue);
  const inProgress = known.filter(
    (c) => c.progress.mastered > 0 && c.progress.mastered < c.progress.total,
  ).length;
  const masteredModules = known.reduce((sum, c) => sum + c.progress.mastered, 0);
  return (
    <div className="surface-grain flex min-h-0 flex-1 flex-col bg-background">
      <LearnPageHeader
        data-testid="learn-library-header"
        hasSidebar
        breadcrumb={<LearnLibraryCrumb current />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div
          onKeyDown={navigateLibraryBooks}
          className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 pt-6 pb-16 sm:px-9 lg:px-12"
        >
          {!library ? (
            studio.failed ? (
              <div className="grid justify-items-center gap-3">
                <T>Could not load your library.</T>
                <Button onClick={refresh}>
                  <T>Try again</T>
                </Button>
              </div>
            ) : (
              <div className="mx-auto">
                <Spinner />
              </div>
            )
          ) : null}
          {empty && (
            <section className="mx-auto flex max-w-2xl flex-col items-center gap-6 py-6 text-center">
              <div aria-hidden="true" className="w-52 sm:w-72">
                <LearnPaperStack
                  seed="first-course"
                  title={gt`New course`}
                  status="draft"
                  size="desk"
                />
              </div>
              <h1
                data-slot="learn-welcome-title"
                className="font-serif max-w-lg text-4xl font-medium tracking-tight text-balance sm:text-5xl"
              >
                <T>Your first course starts with a question.</T>
              </h1>
              <Button size="lg" disabled={!permissions.canEnsureDraft} onClick={() => void plan()}>
                <PlusIcon />
                <T>New course</T>
              </Button>
              <div className="flex flex-wrap justify-center gap-2">
                {starters.map((s) => (
                  <Button
                    key={s.id}
                    size="sm"
                    variant="outline"
                    disabled={!permissions.canEnsureDraft}
                    onClick={() => void plan(undefined, s.id)}
                  >
                    {s.label}
                  </Button>
                ))}
              </div>
            </section>
          )}
          {library && !empty ? (
            <section className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
              <div className="grid gap-1.5">
                <h1
                  data-slot="learn-welcome-title"
                  className="font-serif text-3xl font-medium tracking-tight sm:text-4xl"
                >
                  <T>Your library</T>
                </h1>
                <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground tabular-nums">
                  <span>
                    {gt`${plural(
                      { count: courseCount },
                      {
                        one: part`${{ count: courseCount }} course`,
                        other: part`${{ count: courseCount }} courses`,
                      },
                    )}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{gt`${{ count: inProgress }} in progress`}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {gt`${plural(
                      { count: masteredModules },
                      {
                        one: part`${{ count: masteredModules }} module mastered`,
                        other: part`${{ count: masteredModules }} modules mastered`,
                      },
                    )}`}
                  </span>
                </p>
              </div>
              <InputGroup className="w-56 max-sm:w-full">
                <InputGroupAddon align="inline-start">
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  size="sm"
                  value={query}
                  placeholder={gt`Search your library`}
                  aria-label={gt`Search your library`}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              </InputGroup>
            </section>
          ) : null}
          {resume && !searching && (
            <section className="grid gap-4">
              <h2 className="text-xl font-semibold tracking-tight">
                <T>Continue learning</T>
              </h2>
              <div
                data-heurel-sheet
                className="surface-grain flex flex-wrap items-center gap-5 rounded-2xl border bg-card p-5 shadow-sm sm:p-7"
              >
                <LearnBookCover
                  seed={resume.courseUid}
                  title={resume.courseTitle}
                  mastered={progress?.mastered ?? 0}
                  total={progress?.total ?? 0}
                />
                <div className="min-w-0 flex-[1_1_14rem] space-y-1.5 wrap-anywhere">
                  <p className="text-sm text-muted-foreground">{resume.courseTitle}</p>
                  <h3 className="text-xl font-semibold tracking-tight">
                    {resume.nodeTitle ?? resume.nodeSlug}
                  </h3>
                  {resume.handoffSummary && (
                    <p className="text-sm text-muted-foreground">{resume.handoffSummary}</p>
                  )}
                </div>
                <Button
                  onClick={() =>
                    void navigate({ to: "/learn", search: resumeSearch(environmentId, resume) })
                  }
                >
                  <T>Resume lesson</T>
                  <ArrowRightIcon />
                </Button>
              </div>
            </section>
          )}
          {library && !empty && <LearnLibraryCollection query={query} />}
        </div>
      </div>
    </div>
  );
}
