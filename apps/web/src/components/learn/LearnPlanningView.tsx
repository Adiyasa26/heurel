import { LearnShell, useLearnPanel } from "./LearnShell";
import { LearnPanel } from "./LearnPanel";
import { LearnCorner } from "./LearnCorner";
import { useLearnHome } from "./useLearnHome";
import { useLearnHomeLists } from "./useLearnHomeLists";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { LearnMakingContext } from "./LearnMakingScene";
import { LearnMakingHead, LearnMakingPanel } from "./LearnMakingPanel";
import { useLearnMaking } from "./useLearnMaking";
import { use, useState } from "react";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  LearnActivityContext,
  type LearnActivityHost,
  type LearnActivityTarget,
} from "./LearnCourseGeneration";
import { LearnCourseWizard } from "./LearnCourseWizard";
import { observeResize } from "~/lib/observeResize";
import { randomUUID } from "~/lib/utils";
import { LearnPlanningChatProvider } from "./LearnPlanningInChat";
import { learnDraftDisplayTitle } from "./learnLibrary.logic";
import type { LearnStudioSearch } from "./learnRouteSearch";
import { LearnLibraryContext, useLearnDraft } from "./useLearnLibrary";

/** Room for the creation page and its activity beside it. */
const PANEL_MIN_PAGE_WIDTH = 900;

export function LearnPlanningView({
  search,
  environmentId,
}: {
  search: LearnStudioSearch;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const studio = use(LearnLibraryContext);
  const navigate = useNavigate();
  const background = use(HiddenThreadContext);
  const [created, setCreated] = useState<LearnDraft>();
  // The id of the draft a blank page makes. It keys the wizard too, so the page a learner is typing
  // on stays mounted when its first autosave puts that draft in the URL.
  const [freshId, setFreshId] = useState(() => randomUUID());
  const page = search.draft ?? "";
  const [shownPage, setShownPage] = useState(page);
  if (page !== shownPage) {
    setShownPage(page);
    if (page !== freshId) setFreshId(randomUUID());
  }
  const [opened, setOpened] = useState<{
    readonly draftId: string;
    readonly target: LearnActivityTarget;
    readonly isExpanded: boolean;
  }>();
  const [hasPanelRoom, setHasPanelRoom] = useState(false);
  const measure = (element: HTMLDivElement) =>
    observeResize(element, ([entry]) => {
      if (entry) setHasPanelRoom(entry.contentRect.width >= PANEL_MIN_PAGE_WIDTH);
    });
  const { draft, error } = useLearnDraft(
    environmentId,
    { draftId: search.draft ?? "" },
    !!search.draft,
  );
  const saved = draft === undefined && created?.id === search.draft ? created : draft;
  const activity = saved && opened?.draftId === saved.id ? opened : null;
  const isPanel = hasPanelRoom && !activity?.isExpanded;
  const isActivityPage = activity !== null && !isPanel;

  if (!studio) return null;
  const closeActivity = () => setOpened(undefined);
  const activityHost: LearnActivityHost | null = saved
    ? {
        opened: activity?.target ?? null,
        isPanel,
        open: (target) => setOpened({ draftId: saved.id, target, isExpanded: false }),
        expand: () => setOpened((now) => now && { ...now, isExpanded: true }),
        close: closeActivity,
      }
    : null;
  const listed =
    saved?.unsentTopic && !saved.topicText
      ? studio.drafts.find((item) => item.id === saved.id)
      : saved;
  const title = learnDraftDisplayTitle(listed, gt`New course`);
  return (
    <PlanningShell studio={studio} draft={saved ?? null} title={title}>
      <div
        ref={measure}
        className="learn-planning relative flex min-h-0 min-w-0 flex-1 flex-col"
        data-activity={isActivityPage || undefined}
      >
        {isActivityPage && (
          <div className="flex justify-end px-3 py-1">
            <Button size="sm" onClick={closeActivity}>
              <T>Back to course</T>
            </Button>
          </div>
        )}
        <LearnActivityContext value={activityHost}>
          {search.draft && !saved ? (
            <div className="m-auto grid justify-items-center gap-4">
              {saved === undefined && !error ? (
                <Spinner />
              ) : (
                <>
                  <p role="alert">{error ?? <T>This course draft is no longer available.</T>}</p>
                  <Button onClick={studio.home}>
                    <T>Back to all courses</T>
                  </Button>
                </>
              )}
            </div>
          ) : saved?.proposal ? (
            <LearnPlanningChatProvider
              key={saved.id}
              environmentId={environmentId}
              draft={saved}
              actions={studio.actions}
              permissions={studio.permissions}
              standalone
            />
          ) : (
            <LearnCourseWizard
              key={search.draft ?? freshId}
              environmentId={environmentId}
              draftId={search.draft ?? freshId}
              draft={saved ?? null}
              materialUpload={studio.materialUpload}
              pageReader={studio.pageReader}
              actions={studio.actions}
              permissions={studio.permissions}
              background={background}
              onCreated={(next) => {
                setCreated(next);
                void navigate({
                  to: "/learn/new",
                  search: { env: environmentId, draft: next.id },
                  replace: true,
                });
              }}
            />
          )}
        </LearnActivityContext>
      </div>
    </PlanningShell>
  );
}

function PlanningShell({
  studio,
  draft,
  title,
  children,
}: {
  studio: NonNullable<React.ContextType<typeof LearnLibraryContext>>;
  draft: LearnDraft | null;
  title: string;
  children: React.ReactNode;
}) {
  const home = useLearnHome(studio, false);
  const panel = useLearnPanel(draft?.id ?? null);
  const lists = useLearnHomeLists(studio, home, !!panel.tab || !!panel.query.trim());
  const progress = useLearnMaking(studio.environmentId, draft);
  const entry = home.entries.find((e) => e.kind === "draft" && e.island.draft.id === draft?.id);
  return (
    <LearnMakingContext value={{ land: home.land, progress }}>
      <LearnShell
        panelOpen={panel.open}
        left={
          <LearnPanel
            panel={panel}
            studio={studio}
            lists={lists}
            home={home}
            draftId={draft?.id}
            head={<LearnMakingHead title={title} home={studio.home} />}
            body={
              <LearnMakingPanel
                studio={studio}
                title={title}
                draft={draft}
                state={entry?.kind === "draft" ? entry.state : undefined}
              />
            }
          />
        }
        corner={<LearnCorner environmentId={studio.environmentId} />}
      >
        {children}
      </LearnShell>
    </LearnMakingContext>
  );
}
