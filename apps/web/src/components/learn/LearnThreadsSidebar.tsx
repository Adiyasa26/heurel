import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@heurel/client-runtime/environment";
import {
  isLearnChapterWritingOpen,
  isLearnChapterWritingPaused,
} from "@heurel/client-runtime/state/learn";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import type { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnContextRecord } from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { LearnChapterWriting, LearnSessionHandoff } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { AlertCircleIcon, GraduationCapIcon, XIcon } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useState,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { PanelTabCloseButton } from "~/components/ui/panel-tab-close-button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type LearnThreadsView, useLearnStudioStore } from "~/learnStudioStore";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useChildThreadInputs, useQuietThreadShell } from "~/state/entities";
import type { ThreadRouteTarget } from "~/threadRoutes";

import { readLocalApi } from "~/localApi";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { lazyPanel } from "~/lib/lazyPanel";
import { LearnSurfacePicker, useLearnSurfaces, type LearnAction } from "./LearnSurfacePicker";
import type { LearnSurface } from "~/learnStudioStore";
import { LearnPracticeTab } from "./LearnPracticeTab";

const FileBrowserPanel = lazyPanel(() => import("../files/FileBrowserPanel"));
import { RightPanelTabScrollButtons, useRightPanelTabScroll } from "../RightPanelTabScroll";
import Sidebar from "../Sidebar";
import {
  draftTerminalLabel,
  useDraftTerminalLabels,
  useSidebarDraftPreview,
} from "../sidebar/SidebarDraftBlock";

import type { SidebarRouteReveal } from "../sidebar/routeReveal";
import {
  closeLearnThreadTab,
  isLiveLearnDraftTab,
  learnChatFile,
  type LearnOpenFile,
  type LearnThreadTab,
  learnThreadTabKey,
  promoteLearnThreadTabs,
  resolveLearnThreadTabs,
  sameLearnThreadTab,
} from "./learnPane.logic";
import { type LearnActivityTarget, LearnCreationActivity } from "./LearnCourseGeneration";
import { isLearnTutorThreadWorking } from "./learnTutor.logic";
import { BoundLearnPlanningChat } from "./LearnPlanningInChat";
import { LearnFileView } from "./LearnFileView";
import { MaterialIcon } from "./LearnTopicReferences";
import { LearnLookBeaconActions } from "./LearnLookBeaconActions";
import { LearnTutorThread, useLearnTutorTurnSettled } from "./LearnTutorPane";
import type { LearnTutorController } from "./useLearnTutor";

export interface LearnThreadsSidebarProps {
  readonly planningThreadId?: ThreadId | undefined;
  readonly authoringThreadIds?: readonly ThreadId[] | undefined;
  readonly writing?: LearnChapterWriting | null | undefined;
  readonly activityTarget?: LearnActivityTarget | null | undefined;
  readonly onActivityTargetChange?: ((target: LearnActivityTarget | null) => void) | undefined;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly material?: ReactNode;
  readonly cards?: ReactNode;
  readonly cwd?: string | undefined;
  readonly courseId?: string | undefined;
  readonly canBrowse?: boolean;
  readonly toggleTerminal?: (() => void) | undefined;
  /** Files open as tabs after the conversations, and the one shown in place of them. */
  readonly files: ReadonlyArray<LearnOpenFile>;
  readonly file: LearnOpenFile | null;
  readonly tutor: LearnTutorController;
  readonly view: LearnThreadsView;
  readonly onViewChange: (view: LearnThreadsView) => void;
  /** A thread's run ended, so the course it may have changed should be read again. */
  readonly onTutorTurnSettled: () => void;
  /** The module on screen, attached to every turn the chat sends. */
  readonly readLearnContext: (() => LearnContextRecord | null) | undefined;
  /** Where the last session ended, which seeds a fresh tutor chat. */
  readonly readSessionHandoff: () => LearnSessionHandoff | null;
  readonly mode: "inline" | "sheet";
  readonly maximized: boolean;
  /** The panel toggle, shown in the tab bar when the panel is a sheet. */
}

/** The chat on screen: a thread, or the unsent draft of one. */
interface LearnShownChat {
  readonly tab: LearnThreadTab;
  readonly threadRef: ScopedThreadRef;
  readonly draftId: DraftId | null;
}

function preventMiddleButtonDefault(event: ReactMouseEvent) {
  if (event.button === 1) event.preventDefault();
}

/** A draft's title as the app sidebar lists it, or New conversation while it is empty. */
function useLearnDraftTitle(draftId: DraftId | null): string {
  const gt = useGT();
  const composer = useComposerDraftStore((store) =>
    draftId === null ? null : (store.draftsByThreadKey[draftId] ?? null),
  );
  const preview = useSidebarDraftPreview(composer, null);
  return composerDraftHasUserContent(composer) ? preview : gt`New conversation`;
}

function LearnThreadTabButton({
  environmentId,
  tab,
  onActivate,
  onClose,
  ...props
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: LearnThreadTab;
  readonly active: boolean;
  readonly ownsDesktopTitleBar: boolean;
  readonly onActivate: (tab: LearnThreadTab) => void;
  readonly onClose: (tab: LearnThreadTab) => void;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(
    tab.kind === "thread" ? scopeThreadRef(environmentId, tab.threadId) : null,
  );
  const draftTitle = useLearnDraftTitle(tab.kind === "draft" ? tab.draftId : null);
  const title = tab.kind === "draft" ? draftTitle : (shell?.title ?? gt`New conversation`);
  return (
    <SidebarTab
      {...props}
      tabKey={learnThreadTabKey(tab)}
      title={title}
      dir={textDirection(title) ?? "auto"}
      icon={<GraduationCapIcon className="size-3 shrink-0" />}
      onActivate={() => onActivate(tab)}
      onClose={() => onClose(tab)}
    />
  );
}

function SidebarTab(props: {
  readonly tabKey: string;
  readonly title: string;
  readonly dir: "ltr" | "rtl" | "auto";
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly ownsDesktopTitleBar: boolean;
  readonly onActivate: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { title, onActivate, onClose } = props;
  return (
    <div
      data-active-tab={props.active}
      data-learn-thread-tab={props.tabKey}
      onClick={(event) => {
        if (event.target === event.currentTarget) onActivate();
      }}
      onContextMenu={async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const action = await readLocalApi()?.contextMenu.show(
          [{ id: "close", label: gt`Close tab` }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        );
        if (action === "close" && event.target instanceof Element && event.target.isConnected)
          onClose();
      }}
      onKeyDown={(event) => {
        openContextMenuFromKeyboard(event);
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          const bar = event.currentTarget.closest("[data-right-panel-tabbar]");
          onClose();
          requestAnimationFrame(() => {
            bar
              ?.querySelector<HTMLButtonElement>(
                "[data-active-tab=true] button[aria-pressed], [data-learn-add-surface]",
              )
              ?.focus();
          });
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(
          event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
            "button[aria-pressed]",
          ),
        );
        const i = buttons.findIndex((button) => event.currentTarget.contains(button));
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (i + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
        buttons[next]?.click();
      }}
      onMouseDown={preventMiddleButtonDefault}
      onMouseUp={preventMiddleButtonDefault}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        onClose();
      }}
      className={cn(
        "cursor-pointer group/tab flex h-6 max-w-36 shrink-0 items-center gap-0.5 rounded-md pr-2 pl-1.5 text-xs",
        props.ownsDesktopTitleBar && "[-webkit-app-region:no-drag]",
        props.active
          ? "bg-foreground/12 text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "text-muted-foreground hover:bg-control-hover hover:text-foreground",
      )}
    >
      <PanelTabCloseButton label={gt`Close ${{ title }}`} onClick={onClose}>
        {props.icon}
      </PanelTabCloseButton>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className="cursor-pointer flex h-full min-w-0 items-center rounded-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-pressed={props.active}
            onClick={onActivate}
          />
        }
        label={title}
      >
        <span dir={props.dir} className="truncate">
          {title}
        </span>
      </SharedTooltipTrigger>
    </div>
  );
}

function chapterNameFromAuthoringTitle(
  title: string | null | undefined,
  gt: ReturnType<typeof useGT>,
) {
  if (!title) return null;
  if (title.startsWith("Write chapter: ")) {
    const name = title.slice("Write chapter: ".length).trim();
    return name.length > 0 ? name : gt`Next chapter`;
  }
  if (title.startsWith("Repair course: ")) return gt`Repair`;
  if (title.startsWith("Continue course: ")) return gt`Next chapter`;
  return null;
}

function AuthoringActivityButton({
  environmentId,
  threadId,
  index,
  writing,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly index: number;
  readonly writing: LearnChapterWriting | null | undefined;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(threadRef);
  const childInputs = useChildThreadInputs(threadRef);
  const activeWriting = writing?.threadId === threadId ? writing : null;
  const chapterName =
    activeWriting !== null
      ? activeWriting.stage.startsWith("repair:")
        ? gt`Repair`
        : (activeWriting.clusterTitle ?? gt`Next chapter`)
      : chapterNameFromAuthoringTitle(shell?.title, gt);

  let label: string;
  if (chapterName === null) {
    label = gt`View creation activity · ${{ attempt: index + 1 }}`;
  } else {
    let stateLabel: string | null = null;
    if (activeWriting !== null) {
      if (activeWriting.ended !== undefined) {
        stateLabel =
          activeWriting.ended.outcome === "unfinished"
            ? gt`Not finished`
            : activeWriting.ended.outcome === "stopped"
              ? gt`Stopped`
              : gt`Failed`;
      } else if (isLearnChapterWritingOpen(activeWriting)) {
        if (resolvePendingThreadAttention(shell, childInputs) !== null) {
          stateLabel = gt`Needs your OK`;
        } else if (isLearnChapterWritingPaused(activeWriting, shell)) {
          stateLabel = gt`Paused`;
        } else {
          stateLabel = gt`Writing`;
        }
      } else {
        stateLabel = gt`Stopped`;
      }
    } else if (shell !== null) {
      if (resolvePendingThreadAttention(shell, childInputs) !== null) {
        stateLabel = gt`Needs your OK`;
      } else if (isLearnTutorThreadWorking(shell.source.status)) {
        stateLabel = gt`Writing`;
      } else if (
        shell.runtime?.status === "failed" &&
        shell.runtime.lastErrorClass === "usage_limit"
      ) {
        stateLabel = gt`Paused`;
      } else if (shell.source.status === "interrupted" || shell.source.status === "cancelled") {
        stateLabel = gt`Stopped`;
      } else if (shell.source.status === "failed") {
        stateLabel = gt`Failed`;
      } else if (shell.source.status === "completed") {
        stateLabel = gt`Ready`;
      }
    }
    label =
      stateLabel !== null
        ? gt`${{ chapter: chapterName }} · ${{ state: stateLabel }}`
        : chapterName;
  }

  return (
    <Button
      variant="ghost"
      size="xs"
      className="w-full justify-start"
      onClick={() => onOpen(threadId)}
    >
      <span className="min-w-0 truncate">{label}</span>
    </Button>
  );
}

/** Heurel's right sidebar: the project's threads and drafts, and the ones open as tabs as chats. */
export function LearnThreadsSidebar({
  planningThreadId,
  authoringThreadIds,
  writing,
  activityTarget: controlledActivityTarget,
  onActivityTargetChange,
  environmentId,
  projectId,
  files,
  file,
  tutor,
  view,
  onViewChange,
  onTutorTurnSettled,
  readLearnContext,
  readSessionHandoff,
  mode,
  maximized,
  material,
  cards,
  cwd,
  courseId,
  canBrowse,
  toggleTerminal,
}: LearnThreadsSidebarProps) {
  const gt = useGT();
  const handleNewThread = useNewThreadHandler();
  const surfaces = useLearnSurfaces();
  const opened = useLearnStudioStore((state) => state.surfaces);
  const browserDraft = useLearnStudioStore((state) => state.browserDraft);
  const address = useLearnStudioStore((state) => state.address);
  const [ready, setReady] = useState(false);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- let the tab strip paint before mounting the chat editor
  useEffect(() => {
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setReady(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);
  const [localActivity, setLocalActivity] = useState<LearnActivityTarget | null>(null);
  const activeActivity =
    controlledActivityTarget !== undefined ? controlledActivityTarget : localActivity;
  const setActivity = (next: LearnActivityTarget | null) => {
    if (onActivityTargetChange) onActivityTargetChange(next);
    else setLocalActivity(next);
  };
  const listedAuthoringIds =
    writing !== null && writing !== undefined && !authoringThreadIds?.includes(writing.threadId)
      ? [...(authoringThreadIds ?? []), writing.threadId]
      : (authoringThreadIds ?? []);
  const activeDraftId = useLearnStudioStore((state) => state.activeDraftId);
  const storedTabs = useLearnStudioStore((state) => state.threadTabs);
  const draftSession = useComposerDraftStore((store) =>
    activeDraftId === null ? null : store.getDraftSession(activeDraftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    activeDraftId === null ? null : store.getPromotedDraftRedirect(activeDraftId),
  );
  const threadRef =
    tutor.activeTutorThreadId === null
      ? null
      : scopeThreadRef(environmentId, tutor.activeTutorThreadId);
  useLearnTutorTurnSettled(activeDraftId === null ? threadRef : draftRedirect, onTutorTurnSettled);

  // A sent draft shows its thread from the moment it finalizes, before the tabs catch up.
  const chat: LearnShownChat | null =
    view !== "chat"
      ? null
      : activeDraftId !== null
        ? draftSession !== null
          ? {
              tab: { kind: "draft", draftId: activeDraftId },
              threadRef: scopeThreadRef(draftSession.environmentId, draftSession.threadId),
              draftId: activeDraftId,
            }
          : draftRedirect !== null
            ? {
                tab: { kind: "thread", threadId: draftRedirect.threadId },
                threadRef: draftRedirect,
                draftId: null,
              }
            : null
        : threadRef !== null
          ? { tab: { kind: "thread", threadId: threadRef.threadId }, threadRef, draftId: null }
          : null;
  const chatDraftHasUserContent = useComposerDraftStore((store) =>
    chat?.draftId == null
      ? false
      : composerDraftHasUserContent(store.draftsByThreadKey[chat.draftId]),
  );
  const onEmptyNewThread =
    chat !== null &&
    chat.draftId !== null &&
    draftSession?.promotedTo == null &&
    !chatDraftHasUserContent;
  const draftTabIds = [
    ...new Set([
      ...storedTabs.flatMap((tab) => (tab.kind === "draft" ? [tab.draftId] : [])),
      ...(activeDraftId === null ? [] : [activeDraftId]),
    ]),
  ];
  const draftTerminalLabels = useDraftTerminalLabels();
  const liveDraftTabs = useComposerDraftStore(
    useShallow((store) =>
      draftTabIds.map((draftId) => {
        const session = store.getDraftSession(draftId);
        return isLiveLearnDraftTab({
          session,
          hasUserContent: composerDraftHasUserContent(store.draftsByThreadKey[draftId]),
          hasTerminal:
            session !== null && draftTerminalLabel(session, draftTerminalLabels) !== null,
          active: false,
        });
      }),
    ),
  );
  const promotedThreadIds = useComposerDraftStore(
    useShallow((store) =>
      draftTabIds.map((draftId) => store.getPromotedDraftRedirect(draftId)?.threadId ?? null),
    ),
  );
  const promoteTabs = (current: ReadonlyArray<LearnThreadTab>) =>
    draftTabIds.reduce((next, draftId, index) => {
      const threadId = promotedThreadIds[index];
      return threadId == null ? next : promoteLearnThreadTabs(next, draftId, threadId);
    }, current);
  const isKeptTab = (tab: LearnThreadTab) =>
    tab.kind === "thread"
      ? tutor.isLiveThread(tab.threadId)
      : liveDraftTabs[draftTabIds.indexOf(tab.draftId)] === true;
  const tabs = resolveLearnThreadTabs(
    promoteTabs(storedTabs),
    chat?.tab ?? null,
    (tab) => isKeptTab(tab) || sameLearnThreadTab(tab, chat?.tab ?? null),
  );
  // An empty draft is a tab only while it is on screen.
  const keptTabs = tabs.filter(isKeptTab);

  const promotionKey = draftTabIds
    .flatMap((draftId, index) => {
      const threadId = promotedThreadIds[index];
      return threadId == null ? [] : [`${draftId}:${threadId}`];
    })
    .join("\n");
  const activeRedirectThreadId =
    activeDraftId !== null && draftSession === null ? (draftRedirect?.threadId ?? null) : null;
  const syncPromotedDrafts = useEffectEvent(() => {
    const studio = useLearnStudioStore.getState();
    studio.setThreadTabs(promoteTabs(studio.threadTabs));
    if (activeRedirectThreadId === null) return;
    tutor.selectTutorThread(activeRedirectThreadId);
    studio.setActiveDraftId(null);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- promotes finalized embedded draft tabs into server thread tabs and updates the active tutor thread once composerDraftStore records the redirect
  useEffect(() => {
    if (promotionKey === "") return;
    syncPromotedDrafts();
  }, [promotionKey]);

  // The ChatView that carried a draft keeps its key through the swap to its thread, as on the
  // draft route, and only until the chat leaves that thread.
  const [handoffKey, setHandoffKey] = useState<{
    readonly threadId: ThreadId;
    readonly key: DraftId;
  } | null>(null);
  const nextHandoffKey =
    activeDraftId !== null && draftSession === null && draftRedirect !== null
      ? handoffKey?.key === activeDraftId
        ? handoffKey
        : { threadId: draftRedirect.threadId, key: activeDraftId }
      : activeDraftId === null && chat !== null && handoffKey?.threadId === chat.threadRef.threadId
        ? handoffKey
        : null;
  if (nextHandoffKey !== handoffKey) {
    setHandoffKey(nextHandoffKey);
  }
  const chatKey = chat?.draftId ?? nextHandoffKey?.key ?? chat?.threadRef.threadId ?? null;

  const ownsDesktopTitleBar = isElectron && mode === "inline";
  const { attachTabList, tabScrollState, scrollTabs } = useRightPanelTabScroll(
    file ? file.key : chat ? learnThreadTabKey(chat.tab) : view,
  );
  const openFile = useLearnStudioStore((state) => state.openFile);
  const showFile = useLearnStudioStore((state) => state.showFile);
  const closeFile = useLearnStudioStore((state) => state.closeFile);
  // Outlives the list while the chat room replaces it, as the app sidebar's outlives its remounts.
  const [listReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));

  // The chat on screen is a tab only by implication, so whatever replaces it stores the tabs first.
  const keepTabs = (next: ReadonlyArray<LearnThreadTab>) =>
    useLearnStudioStore.getState().setThreadTabs(next);
  const keepTabsWith = (tab: LearnThreadTab) =>
    keepTabs(
      keptTabs.some((kept) => sameLearnThreadTab(kept, tab)) ? keptTabs : [...keptTabs, tab],
    );

  const openThread = (threadId: ThreadId) => {
    showFile(null);
    if (threadId === planningThreadId) {
      setActivity(null);
      onViewChange("planning");
      return;
    }
    if (listedAuthoringIds.includes(threadId)) {
      onViewChange("activity");
      setActivity({ threadId });
      return;
    }

    setActivity(null);
    keepTabsWith({ kind: "thread", threadId });
    useLearnStudioStore.getState().setActiveDraftId(null);
    tutor.selectTutorThread(threadId);
    onViewChange("chat");
  };

  const openDraft = (draftId: DraftId) => {
    showFile(null);

    setActivity(null);
    keepTabsWith({ kind: "draft", draftId });
    useLearnStudioStore.getState().setActiveDraftId(draftId);
    onViewChange("chat");
  };

  const activateTab = (tab: LearnThreadTab) => {
    if (tab.kind === "thread") openThread(tab.threadId);
    else openDraft(tab.draftId);
  };

  // Closing a draft's tab keeps the draft: it stays listed until sent or discarded.
  const closeTab = (tab: LearnThreadTab) => {
    const closed = closeLearnThreadTab(tabs, tab);
    keepTabs(closed.tabs.filter(isKeptTab));
    if (!sameLearnThreadTab(tab, chat?.tab ?? null)) return;
    const studio = useLearnStudioStore.getState();
    if (closed.neighbor === null) {
      studio.setActiveDraftId(null);
      onViewChange(opened.at(-1) ?? "home");
      if (file) showFile(file.key);
      else if (!opened.length && files.length) showFile(files[0]!.key);
      return;
    }
    if (closed.neighbor.kind === "draft") {
      studio.setActiveDraftId(closed.neighbor.draftId);
      return;
    }
    studio.setActiveDraftId(null);
    tutor.selectTutorThread(closed.neighbor.threadId);
  };

  const showSurface = (surface: LearnSurface) => {
    setActivity(null);
    keepTabs(keptTabs);
    onViewChange(surface);
  };

  const startThread = () => {
    if (projectId === null) return;
    const currentTarget: ThreadRouteTarget | null =
      chat === null
        ? null
        : chat.draftId !== null
          ? { kind: "draft", draftId: chat.draftId }
          : { kind: "server", threadRef: chat.threadRef };
    void handleNewThread(scopeProjectRef(environmentId, projectId), {
      currentTarget,
      onOpenDraft: ({ draftId }) => openDraft(draftId),
    });
  };

  const actions = (Object.keys(surfaces) as LearnAction[])
    .filter(
      (id) =>
        (id !== "planning" || planningThreadId) && (id !== "activity" || listedAuthoringIds.length),
    )
    .map((id) => ({
      ...surfaces[id],
      id,
      disabled:
        id === "tutor"
          ? !projectId || !tutor.canUseTutor || tutor.busy || onEmptyNewThread
          : id === "list"
            ? !projectId
            : id === "files"
              ? !cwd
              : id === "browser"
                ? !canBrowse
                : id === "terminal"
                  ? !toggleTerminal
                  : false,
    }));
  const choose = (id: LearnAction) => {
    if (id === "tutor") startThread();
    else if (id === "terminal") toggleTerminal?.();
    else showSurface(id);
  };
  const closeSurface = (surface: LearnSurface) => {
    const studio = useLearnStudioStore.getState();
    studio.closeSurface(surface);
    if (surface === "browser") studio.setAddress("");
    if (view !== surface) return;
    const index = opened.indexOf(surface);
    const neighbor = opened[index + 1] ?? opened[index - 1];
    const last = tabs.at(-1);
    if (neighbor) showSurface(neighbor);
    else if (last) activateTab(last);
    else {
      setActivity(null);
      onViewChange("home");
      if (files.length) showFile(files[0]!.key);
    }
    if (file) showFile(file.key);
  };
  const showList = () => showSurface("list");
  const openWorkspaceFile = (path: string) => {
    if (!cwd) return;
    openFile({
      key: JSON.stringify([environmentId, cwd, path]),
      environmentId,
      name: path.split("/").at(-1) ?? path,
      mimeType: "application/octet-stream",
      sizeBytes: 0,
      source: { kind: "workspace", path, cwd },
      reveal: { page: null },
    });
  };
  const openDraftFromChat = useStableCallback(openDraft);
  const openThreadFromChat = useStableCallback(openThread);
  // Heurel keeps its chats here: diffs and shell runs, which need the full thread view, are not
  // offered, while drafts and threads a chat starts open as tabs beside it.
  const embeddedHost: SideChatParentPanel = {
    hostRef: null,
    onOpenDraft: ({ draftId }) => openDraftFromChat(draftId),
    onOpenThread: (ref) => {
      if (ref.environmentId !== environmentId) return false;
      openThreadFromChat(ref.threadId);
      return true;
    },
    onOpenAttachment: (id, attachment) => openFile(learnChatFile(id, attachment)),
  };

  return (
    <aside
      aria-label={gt`Right sidebar`}
      data-side-chat-pane={chat?.threadRef.threadId ?? "learn-threads"}
      data-testid="learn-threads-sidebar"
      className="@container/learn-side flex h-full min-h-0 flex-col bg-background"
    >
      <div
        className={cn(
          "flex h-10 min-h-10 wco:h-(--workspace-topbar-height) shrink-0 items-center gap-1 pl-2",
          "pr-36 @max-[21rem]/learn-side:mt-10 @max-[21rem]/learn-side:pr-2",
          ownsDesktopTitleBar && "drag-region",
          ownsDesktopTitleBar && "wco:pr-(--learn-corner-inset)",
          mode === "inline" && maximized && "pl-(--workspace-controls-left)",
        )}
        data-right-panel-tabbar
      >
        <ScrollArea
          radius="none"
          ref={attachTabList}
          hideScrollbars
          scrollFade
          className={cn(
            "w-auto min-w-0 flex-initial",
            ownsDesktopTitleBar && tabScrollState.hasOverflow && "[-webkit-app-region:no-drag]",
          )}
          data-right-panel-tab-list
        >
          <div
            role="group"
            aria-label={gt`Conversation tabs`}
            className="flex h-full w-max min-w-full items-center gap-1"
          >
            {tabs.map((tab) => (
              <LearnThreadTabButton
                key={learnThreadTabKey(tab)}
                environmentId={environmentId}
                tab={tab}
                active={file === null && sameLearnThreadTab(tab, chat?.tab ?? null)}
                ownsDesktopTitleBar={ownsDesktopTitleBar}
                onActivate={activateTab}
                onClose={closeTab}
              />
            ))}
            {opened.map((id) => {
              const { title, icon: Icon } = surfaces[id];
              return (
                <SidebarTab
                  key={id}
                  tabKey={id}
                  title={title}
                  dir="auto"
                  icon={<Icon className="size-3" />}
                  active={!file && view === id}
                  ownsDesktopTitleBar={ownsDesktopTitleBar}
                  onActivate={() => showSurface(id)}
                  onClose={() => closeSurface(id)}
                />
              );
            })}
            {files.map((open) => (
              <SidebarTab
                key={open.key}
                tabKey={open.key}
                title={open.name}
                dir="auto"
                icon={<MaterialIcon file={open.name} page={open.page} />}
                active={open.key === file?.key}
                ownsDesktopTitleBar={ownsDesktopTitleBar}
                onActivate={() => showFile(open.key)}
                onClose={() => closeFile(open.key)}
              />
            ))}
          </div>
        </ScrollArea>
        <LearnSurfacePicker menu actions={actions} choose={choose} />
        <RightPanelTabScrollButtons state={tabScrollState} onScroll={scrollTabs} />
        <div className="flex-1" />
        {tutor.busy ? <Spinner size="xs" /> : null}
        {ownsDesktopTitleBar ? (
          <span
            aria-hidden
            className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] w-16 [-webkit-app-region:no-drag]"
          />
        ) : null}
      </div>

      {!ready ? null : file !== null ? (
        <LearnFileView key={file.key} file={file} />
      ) : view === "material" ? (
        material
      ) : view === "cards" ? (
        cards
      ) : view === "files" && cwd ? (
        <FileBrowserPanel
          environmentId={environmentId}
          cwd={cwd}
          projectName={cwd.split(/[\\/]/).at(-1) ?? cwd}
          selectedPath={null}
          selectedPathRevealId={0}
          workspaceMutationId={null}
          onOpenFile={openWorkspaceFile}
        />
      ) : view === "browser" && canBrowse && courseId ? (
        <LearnPracticeTab
          environmentId={environmentId}
          courseId={courseId + "-sidebar"}
          url={address}
          savedAddress={browserDraft}
          onEditAddress={(value) => useLearnStudioStore.getState().setBrowserDraft(value)}
          onAddressChange={(value) => useLearnStudioStore.getState().setAddress(value)}
          embedded
          visible
          onClose={() => closeSurface("browser")}
        />
      ) : view === "activity" && activeActivity !== null ? (
        <LearnCreationActivity
          key={
            activeActivity.initialThreadRef
              ? `${activeActivity.threadId}:${scopedThreadKey(activeActivity.initialThreadRef)}`
              : activeActivity.threadId
          }
          environmentId={environmentId}
          threadId={activeActivity.threadId}
          initialThreadRef={activeActivity.initialThreadRef}
          focusRequest={activeActivity.focusRequest}
          onClose={() => setActivity(null)}
        />
      ) : view === "planning" && planningThreadId ? (
        <>
          <div className="flex items-center justify-between border-b px-3 py-2 text-sm">
            <T>Course planning</T>
            <Button variant="ghost" size="xs" onClick={showList}>
              <T>Back to tutor</T>
            </Button>
          </div>
          <BoundLearnPlanningChat
            key={planningThreadId}
            environmentId={environmentId}
            threadId={planningThreadId}
            history
          >
            <LearnTutorThread
              readOnly
              threadRef={scopeThreadRef(environmentId, planningThreadId)}
              embeddedHost={{ hostRef: null }}
              onOpenWorkspaceFile={openWorkspaceFile}
              onPickAnother={showList}
            />
          </BoundLearnPlanningChat>
        </>
      ) : (
        <>
          {tutor.error ? (
            <div className="shrink-0 px-3 pt-2">
              <Alert variant="error">
                <AlertCircleIcon />
                <AlertDescription>{tutor.error}</AlertDescription>
                <AlertAction>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Dismiss tutor error`}
                    onClick={tutor.clearError}
                  >
                    <XIcon />
                  </Button>
                </AlertAction>
              </Alert>
            </div>
          ) : null}

          {chat !== null ? (
            <LearnLookBeaconActions autoFire={false}>
              <LearnTutorThread
                key={chatKey}
                threadRef={chat.threadRef}
                draftId={chat.draftId}
                embeddedHost={embeddedHost}
                onOpenWorkspaceFile={openWorkspaceFile}
                onPickAnother={showList}
                readLearnContext={readLearnContext}
                freshTutorChat={{
                  busy: tutor.busy,
                  start: () =>
                    void tutor.startFreshTutorThread({
                      handoff: readSessionHandoff(),
                      learnContext: readLearnContext?.() ?? null,
                    }),
                }}
              />
            </LearnLookBeaconActions>
          ) : view === "activity" || (view === "list" && projectId) ? (
            // The list is the app sidebar's own, so it sits on the sidebar's surface.
            <div
              data-app-sidebar=""
              className="flex min-h-0 flex-1 flex-col bg-sidebar surface-grain text-sidebar-foreground"
            >
              {planningThreadId || listedAuthoringIds.length > 0 ? (
                <div className="grid gap-1 border-b p-2">
                  {planningThreadId && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setActivity(null);
                        onViewChange("planning");
                      }}
                    >
                      <T>Course planning</T>
                    </Button>
                  )}
                  {listedAuthoringIds.length > 0 ? (
                    <details
                      open={view === "activity"}
                      className="px-2 py-1 text-xs text-muted-foreground"
                    >
                      <summary className="cursor-pointer">
                        <T>Creation activity</T>
                      </summary>
                      <div className="mt-1 flex flex-col gap-0.5">
                        {listedAuthoringIds.map((id, index) => (
                          <AuthoringActivityButton
                            key={id}
                            environmentId={environmentId}
                            threadId={id}
                            index={index}
                            writing={writing}
                            onOpen={(threadId) => {
                              onViewChange("activity");
                              setActivity({ threadId });
                            }}
                          />
                        ))}
                      </div>
                    </details>
                  ) : null}
                </div>
              ) : null}
              {view === "list" && projectId && (
                <Sidebar
                  routeReveal={listReveal}
                  embedded={{
                    projectRef: scopeProjectRef(environmentId, projectId),
                    excludedThreadIds: planningThreadId
                      ? [...listedAuthoringIds, planningThreadId]
                      : listedAuthoringIds,
                    activeThreadRef: activeDraftId === null ? threadRef : null,
                    activeDraftId,
                    onSelectThread: (selected) => openThread(selected.threadId),
                    onSelectDraft: openDraft,
                    onNewThread: startThread,
                    newThreadDisabled: !tutor.canUseTutor || tutor.busy,
                  }}
                />
              )}
            </div>
          ) : (
            <LearnSurfacePicker actions={actions} choose={choose} />
          )}
        </>
      )}
    </aside>
  );
}
