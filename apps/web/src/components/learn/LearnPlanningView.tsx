import { scopedThreadKey } from "@heurel/client-runtime/environment";
import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { LearnDraft } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Activity, use, useLayoutEffect, useRef, useState } from "react";
import { HiddenThreadContext } from "../chat/backgroundThread";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import {
  LearnActivityContext,
  LearnCreationActivity,
  type LearnActivityTarget,
} from "./LearnCourseGeneration";
import { LearnCourseWizard } from "./LearnCourseWizard";
import { WorkspaceBreadcrumbItem, WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { LearnLibraryCrumb } from "./LearnLibraryCrumb";
import {
  LearnBreadcrumbButton,
  LearnBreadcrumbSeparator,
  LearnPageHeader,
} from "./LearnPageHeader";
import { randomUUID } from "~/lib/utils";
import { LearnPlanningChatProvider } from "./LearnPlanningInChat";
import { learnDraftDisplayTitle } from "./learnLibrary.logic";
import type { LearnStudioSearch } from "./learnRouteSearch";
import { LearnLibraryContext, useLearnDraft } from "./useLearnLibrary";

export function useLearnStarters() {
  const gt = useGT();
  return [
    {
      id: "language",
      label: gt`Speak Spanish on a trip`,
      prompt: gt`I want to order food and ask for directions in Spanish on my next trip.`,
    },
    {
      id: "data",
      label: gt`Understand my data`,
      prompt: gt`How can I use a spreadsheet to understand my monthly spending?`,
    },
    {
      id: "music",
      label: gt`Play a song by ear`,
      prompt: gt`I want to learn to play a favorite song by ear. Where should I start?`,
    },
  ] as const;
}

export function LearnPlanningView({
  search,
  environmentId,
  hasSidebar,
}: {
  search: LearnStudioSearch;
  environmentId: EnvironmentId;
  hasSidebar: boolean;
}) {
  const gt = useGT();
  const studio = use(LearnLibraryContext);
  const navigate = useNavigate();
  const background = use(HiddenThreadContext);
  const starters = useLearnStarters();
  const [created, setCreated] = useState<LearnDraft>();
  // The id of the draft a blank page makes. It keys the wizard too, so the page a learner is typing
  // on stays mounted when its first autosave puts that draft in the URL.
  const [freshId, setFreshId] = useState(() => randomUUID());
  const page = search.draft ?? search.starter ?? "";
  const [shownPage, setShownPage] = useState(page);
  if (page !== shownPage) {
    setShownPage(page);
    if (page !== freshId) setFreshId(randomUUID());
  }
  const [opened, setOpened] = useState<{
    draftId: string;
    threadId: ThreadId;
    initialThreadRef?: ScopedThreadRef | undefined;
    focusRequest?: "approval" | "user_input" | undefined;
  }>();
  const rootRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasActivityOpenRef = useRef(false);
  const { draft, error } = useLearnDraft(
    environmentId,
    { draftId: search.draft ?? "" },
    !!search.draft,
  );
  const saved = draft === undefined && created?.id === search.draft ? created : draft;
  const starter = starters.find((item) => item.id === search.starter)?.prompt;
  const activity =
    saved && opened?.draftId === saved.id
      ? {
          draft: saved,
          threadId: opened.threadId,
          initialThreadRef: opened.initialThreadRef,
          focusRequest: opened.focusRequest,
        }
      : null;
  const activityOpen = activity !== null;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- brings keyboard focus back when closing creation activity
  useLayoutEffect(() => {
    const wasOpen = wasActivityOpenRef.current;
    wasActivityOpenRef.current = activityOpen;
    if (!wasOpen || activityOpen) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected && !opener.hasAttribute("disabled") && opener.offsetParent) {
      opener.focus();
      return;
    }
    rootRef.current?.querySelector<HTMLElement>("[data-learn-generation-primary-action]")?.focus();
  }, [activityOpen]);

  if (!studio) return null;
  const closeActivity = () => setOpened(undefined);
  const openActivityForSaved = (target: ThreadId | LearnActivityTarget) => {
    if (!saved) return;
    const active = rootRef.current?.ownerDocument.activeElement;
    openerRef.current = active instanceof HTMLElement ? active : null;
    const resolved = typeof target === "string" ? { threadId: target } : target;
    setOpened({
      draftId: saved.id,
      threadId: resolved.threadId,
      initialThreadRef: resolved.initialThreadRef,
      focusRequest: resolved.focusRequest,
    });
  };
  const listed =
    saved?.unsentTopic && !saved.topicText
      ? studio.drafts.find((item) => item.id === saved.id)
      : saved;
  const title = learnDraftDisplayTitle(listed, gt`New course`);
  return (
    <div ref={rootRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background surface-grain">
      <LearnPageHeader
        data-testid="learn-planning-header"
        hasSidebar={hasSidebar}
        breadcrumb={
          <>
            <LearnLibraryCrumb />
            <LearnBreadcrumbSeparator />
            {activity ? (
              <>
                <WorkspaceBreadcrumbItem className="min-w-0 shrink @max-[30rem]/learn-heading:hidden">
                  <LearnBreadcrumbButton onClick={closeActivity}>{title}</LearnBreadcrumbButton>
                </WorkspaceBreadcrumbItem>
                <LearnBreadcrumbSeparator className="@max-[30rem]/learn-heading:hidden" />
                <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                  <WorkspaceBreadcrumbText>
                    <T>Creation activity</T>
                  </WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbItem>
              </>
            ) : (
              <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                <WorkspaceBreadcrumbText>{title}</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
            )}
          </>
        }
        actions={
          activity && (
            <Button size="sm" variant="ghost" onClick={closeActivity}>
              <T>Close</T>
            </Button>
          )
        }
      />
      {activity && (
        <>
          <h1 className="sr-only">
            <T>Creation activity</T>
          </h1>
          <LearnCreationActivity
            key={
              activity.initialThreadRef
                ? `${activity.threadId}:${scopedThreadKey(activity.initialThreadRef)}`
                : activity.threadId
            }
            header={false}
            environmentId={environmentId}
            threadId={activity.threadId}
            initialThreadRef={activity.initialThreadRef}
            focusRequest={activity.focusRequest}
            destination={
              learnDraftStatus(activity.draft) === "ready" ? activity.draft.destination : undefined
            }
            onClose={closeActivity}
          />
        </>
      )}
      <Activity mode={activity ? "hidden" : "visible"}>
        <LearnActivityContext value={saved ? openActivityForSaved : null}>
          {search.draft && !saved ? (
            <div className="m-auto grid justify-items-center gap-4">
              {saved === undefined && !error ? (
                <Spinner />
              ) : (
                <>
                  <p role="alert">{error ?? <T>This course draft is no longer available.</T>}</p>
                  <Button onClick={studio.home}>
                    <T>Back to Library</T>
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
              starter={starter}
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
      </Activity>
    </div>
  );
}
