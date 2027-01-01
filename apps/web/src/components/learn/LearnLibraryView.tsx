import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { part, plural, T, useGT } from "gt-react";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { LearnHeaderUtilities } from "../sidebar/SidebarChrome";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { useSidebarMobile } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { LearnBookcase, navigateLearnBookcase } from "./LearnBookcase";
import { learnBookCloth } from "./LearnBookSpine";
import { LearnFirstCourse } from "./LearnFirstCourse";
import { LearnLibraryCrumb } from "./LearnLibraryCrumb";
import { LearnPageHeader } from "./LearnPageHeader";
import { createLearnShelfWatch, LearnShelfWatch } from "./learnShelfWatch";
import { LearnLibraryContext } from "./useLearnLibrary";
import { useCurrentLearnCourse } from "./learnCurrentCourse";

// Libraries seen empty since the app started: the first thing that lands in one unfolds its case.
const seenEmpty = new Set<EnvironmentId>();

const PAGE_EDGE = "px-(--workspace-gutter) md:px-(--learn-case-edge)";

export function LearnLibraryView() {
  const studio = use(LearnLibraryContext);
  const { setOpenMobile } = useSidebarMobile();
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the library has no sidebar, so a sheet left open by the page before would come back with the next page
  useEffect(() => setOpenMobile(false), [setOpenMobile]);
  return studio ? <Library studio={studio} /> : null;
}

function Library({
  studio,
}: {
  studio: NonNullable<React.ContextType<typeof LearnLibraryContext>>;
}) {
  const gt = useGT();
  const { library, environmentId, drafts, archivedDrafts, permissions } = studio;
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const shelves = useRef<HTMLDivElement>(null);
  const changeQuery = (value: string) => {
    setQuery(value);
    shelves.current?.scrollTo({ top: 0 });
  };
  const [topic, setTopic] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState<readonly HTMLElement[]>([]);
  const [watch] = useState(() => createLearnShelfWatch(setHidden));
  const [unfold] = useState(() => seenEmpty.has(environmentId));
  const current = useCurrentLearnCourse(studio);
  const isEmpty = library && !library.courses.length && !drafts.length && !archivedDrafts.length;
  // A draft that lands meanwhile, from Start or another window, must not take the line away.
  const showsFirst = isEmpty || !!topic;
  const waiting = hidden.filter((mark) => mark.dataset.learnMark === "waiting");
  const isCurrentHidden = hidden.some((mark) => mark.dataset.learnMark === "current");
  const count = waiting.length;
  const showWaiting = () => {
    const book = waiting[0]?.closest<HTMLElement>('[data-slot="learn-book"]');
    book?.scrollIntoView({ block: "center" });
    book?.focus({ preventScroll: true });
  };
  return (
    <div className="surface-grain flex min-h-0 flex-1 flex-col bg-background [--learn-case-edge:min(calc(var(--workspace-titlebar-content-left)+0.375rem),4rem)]">
      <LearnPageHeader
        data-testid="learn-library-header"
        hasSidebar={false}
        breadcrumb={<LearnLibraryCrumb current offersCourse={!!showsFirst} />}
        actions={<LearnHeaderUtilities />}
      />
      {showsFirst ? (
        <div
          ref={() => {
            seenEmpty.add(environmentId);
          }}
          className="flex min-h-0 flex-1 overflow-y-auto"
        >
          <LearnFirstCourse studio={studio} text={topic} onText={setTopic} />
        </div>
      ) : !library ? (
        <div className="m-auto grid justify-items-center gap-3">
          {studio.failed ? (
            <>
              <T>Could not load your library.</T>
              <Button onClick={studio.refresh}>
                <T>Try again</T>
              </Button>
            </>
          ) : (
            <Spinner />
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" onKeyDown={navigateLearnBookcase}>
          <h1 data-slot="learn-welcome-title" className="sr-only">
            <T>Library</T>
          </h1>
          <div
            data-scrolled={scrolled || undefined}
            className={cn(
              "learn-case-top relative z-3 flex items-center gap-3 pt-1.5 pb-1",
              PAGE_EDGE,
            )}
          >
            <InputGroup className="w-70 max-md:w-auto max-md:flex-1">
              <InputGroupAddon align="inline-start">
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={search}
                type="search"
                size="sm"
                value={query}
                placeholder={gt({ context: "search field placeholder" })`Search`}
                aria-label={gt`Search your library`}
                onChange={(event) => changeQuery(event.currentTarget.value)}
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Clear search`}
                    onClick={() => {
                      changeQuery("");
                      search.current?.focus();
                    }}
                  >
                    <XIcon />
                  </Button>
                </InputGroupAddon>
              )}
            </InputGroup>
            <Button
              variant="outline"
              disabled={!permissions.canEnsureDraft}
              onClick={() => void studio.plan()}
            >
              <PlusIcon />
              <T>New course</T>
            </Button>
            {(count > 0 || (current && isCurrentHidden)) && (
              <div
                className={cn(
                  "ms-auto flex min-w-0 items-center gap-3.5 max-md:absolute max-md:end-(--workspace-gutter) max-md:top-full max-md:mt-2 max-md:rounded-md max-md:border max-md:bg-(--surface-raised) max-md:p-1.5 max-md:shadow-md",
                  isCurrentHidden && "max-md:start-(--workspace-gutter)",
                )}
              >
                {count > 0 && (
                  <Button variant="warning-outline" size="sm-pill" onClick={showWaiting}>
                    {gt`${plural(
                      { count },
                      {
                        one: part`${{ count }} needs your OK`,
                        other: part`${{ count }} need your OK`,
                      },
                    )}`}
                  </Button>
                )}
                {current && isCurrentHidden && (
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="learn-case-mini"
                      style={{ backgroundColor: learnBookCloth(current.course.courseUid) }}
                    />
                    <span dir="auto" className="min-w-0 truncate font-serif text-base">
                      {current.course.title}
                    </span>
                    <Button
                      size="sm"
                      variant="learn-resume"
                      className="max-md:ms-auto"
                      onClick={current.open}
                    >
                      {current.action === "start" ? <T>Start</T> : <T>Resume</T>}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
          <div
            ref={shelves}
            data-learn-shelves=""
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto will-change-scroll max-md:scroll-pt-14 [scrollbar-gutter:stable]"
            onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}
          >
            <div
              ref={() => {
                seenEmpty.delete(environmentId);
              }}
              className={cn("learn-case-page flex min-h-full flex-col py-2.5", PAGE_EDGE)}
            >
              <LearnShelfWatch value={watch}>
                <LearnBookcase studio={studio} query={query} current={current} unfold={unfold} />
              </LearnShelfWatch>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
