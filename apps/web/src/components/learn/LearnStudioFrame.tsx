import { useLearnStudioStore } from "~/learnStudioStore";
import {
  type ReactNode,
  Activity,
  createContext,
  use,
  useDeferredValue,
  useEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useSidebarMobile } from "../ui/sidebar";

import { LearnCorner } from "./LearnCorner";
import { LearnHomeTabs } from "./LearnHomeLists";
import { LearnHomeView } from "./LearnHomeView";
import { LearnPanel } from "./LearnPanel";
import { LearnShell, useLearnPanel } from "./LearnShell";
import { useLearnHome } from "./useLearnHome";
import { useLearnHomeLists } from "./useLearnHomeLists";
import { LearnLibraryContext, type useLearnLibrary } from "./useLearnLibrary";

export const CourseActivityContext = createContext<
  import("./LearnCourseGeneration").LearnActivityTarget | null
>(null);
export const CourseColorsContext = createContext<ReadonlyMap<string, number>>(new Map());
export const CoursePanelContext = createContext<ReturnType<typeof useLearnPanel> | null>(null);
type Spot = "head" | "body" | "middle" | "corner";
const SpotsContext = createContext<Readonly<Record<Spot, HTMLElement | null>> | null>(null);

/** Puts a course's own parts into the shell around it. Outside a shell they stay where they are. */
export function LearnShellSpot({
  name,
  children,
}: {
  readonly name: Spot;
  readonly children: ReactNode;
}) {
  const spots = use(SpotsContext);
  if (!spots) return children;
  const spot = spots[name];
  return spot && createPortal(children, spot);
}

interface FrameProps {
  /** The folder of the course on screen, or null at home. */
  readonly course: string | null;
  readonly children?: ReactNode;
}

/**
 * The home map and the course on it share one shell, so the panel stays as it is between them.
 * The map stays mounted while a course is open: its islands are there again at once.
 */
export function LearnStudioFrame(props: FrameProps) {
  const studio = use(LearnLibraryContext);
  const { setOpenMobile } = useSidebarMobile();
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- Learn has no sidebar, so a sheet left open by the page before would come back with the next page
  useEffect(() => setOpenMobile(false), [setOpenMobile]);
  return studio ? <Frame key={studio.environmentId} {...props} studio={studio} /> : null;
}

function Frame({
  studio,
  course,
  children,
}: FrameProps & { readonly studio: ReturnType<typeof useLearnLibrary> }) {
  const isHome = course === null;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- home has no panel, including when reached with browser Back
  useEffect(() => {
    if (isHome) useLearnStudioStore.getState().setTutorOpen(false);
  }, [isHome]);
  const home = useLearnHome(studio, isHome);
  const colors = new Map<string, number>();
  for (const { island } of home.entries) {
    if (island.kind !== "course") continue;
    colors.set(island.key, island.color);
    if (island.course) colors.set(island.course.workspaceRoot, island.color);
  }
  const panel = useLearnPanel(course);
  const entry =
    course &&
    home.entries.find((e) => e.kind === "course" && e.island.course?.workspaceRoot === course);
  const activity = entry && entry.kind === "course" ? entry.activity : null;
  const lists = useLearnHomeLists(studio, home, !!panel.tab || !!panel.query.trim());
  const tab = useDeferredValue(panel.query.trim() ? null : panel.tab);
  const selected = useDeferredValue(panel.idea);
  const list = tab
    ? {
        tab,
        idea: lists.ideas.find((idea) => idea.id === selected),
        waiting: tab === "ideas" ? undefined : lists.waiting[tab],
      }
    : null;
  const [head, setHead] = useState<HTMLElement | null>(null);
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [middle, setMiddle] = useState<HTMLElement | null>(null);
  const [corner, setCorner] = useState<HTMLElement | null>(null);
  return (
    <LearnShell
      middleRef={setMiddle}
      panelOpen={panel.open}
      left={
        <LearnPanel
          studio={studio}
          panel={panel}
          home={home}
          lists={lists}
          {...(!isHome && {
            head: <div ref={setHead} className="contents" />,
            body: <div ref={setBody} className="contents" />,
          })}
        />
      }
      middle={isHome && <LearnHomeTabs lists={lists} panel={panel} />}
      corner={
        <>
          <div ref={setCorner} className="contents" />
          {isHome && <LearnCorner environmentId={studio.environmentId} />}
        </>
      }
    >
      <Activity mode={isHome ? "visible" : "hidden"}>
        <LearnHomeView studio={studio} home={home} list={list} />
      </Activity>
      <SpotsContext value={{ head, body, middle, corner }}>
        <CoursePanelContext value={panel}>
          <CourseActivityContext value={activity}>
            <CourseColorsContext value={colors}>{children}</CourseColorsContext>
          </CourseActivityContext>
        </CoursePanelContext>
      </SpotsContext>
    </LearnShell>
  );
}
