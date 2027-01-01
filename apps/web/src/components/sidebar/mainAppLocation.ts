import { useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../../guestPage";
import { useLearnStudioStore } from "../../learnStudioStore";
import { withoutAssistantCitationHash } from "../../lib/assistantCitationNavigation";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../../threadRoutes";
import {
  isLearnLibraryHome,
  parseLearnStudioSearch,
  type LearnStudioSearch,
} from "../learn/learnRouteSearch";

/** Settings and Usage open as modals over the last main-app view. */
export function isAppModalPage(pathname: string) {
  return (
    pathname === "/settings" ||
    pathname.startsWith("/settings/") ||
    pathname === "/usage" ||
    pathname === "/usage/"
  );
}

export function isSidebarUtilityPage(pathname: string) {
  return (
    pathname.startsWith("/projects/") ||
    /^\/(pull-requests|issues|workflows|wrapped)\/?$/.test(pathname)
  );
}

// Pages the root route always renders without the app shell, so they are never
// a page to return to. Other paths seen before auth or on a prompt-link landing
// are still recorded; they are real app URLs, so returning to one is harmless.
const SHELL_LESS_PATHS = new Set([
  "/pair",
  "/connect",
  "/connect-agent",
  "/approve-agent",
  "/learn-pane",
  GUEST_PAGE_PATH,
]);

export function isShellLessPage(pathname: string) {
  return SHELL_LESS_PATHS.has(pathname);
}

const isImporterPage = (pathname: string) => /^\/welcome\/?$/.test(pathname);

let lastLearnHref: string | null = null;
let lastLearnSearch: LearnWorkspaceSearch | null = null;
interface AppModalReturnLocation {
  readonly href: string;
  readonly pathname: string;
  readonly historyIndex: number;
  /** Whether the history entry is exactly `href`, so it can be stepped back to. */
  readonly isHistoryEntry: boolean;
  readonly threadTarget: ThreadRouteTarget | null;
  readonly learnSearch: LearnStudioSearch | null;
  /** The project importer opened from Settings, directly over its entries. */
  readonly isImporterOverAppModal: boolean;
}
// Pages a modal can return to, in history order; the last one is under the current entry. A
// stack, because a page opened from a modal (the project importer) can be left back to that modal.
let appModalReturnLocations: AppModalReturnLocation[] = [];
let initialHistoryIndex = 0;
let appModalEntryKeys: string[] = [];
// Modal entries left as forward history when a modal closed on the document's first entry. Kept
// in session storage because going Back past that entry and Forward again reloads the document.
const DISMISSED_APP_MODAL_ENTRIES_KEY = "heurel:dismissed-app-modal-entries";

function readDismissedAppModalEntryKeys(): string[] {
  try {
    const keys: unknown = JSON.parse(
      sessionStorage.getItem(DISMISSED_APP_MODAL_ENTRIES_KEY) ?? "[]",
    );
    return Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function dismissAppModalEntries(keys: readonly string[]) {
  const dismissed = [...readDismissedAppModalEntryKeys(), ...keys].slice(-50);
  try {
    sessionStorage.setItem(DISMISSED_APP_MODAL_ENTRIES_KEY, JSON.stringify(dismissed));
  } catch {}
}

const LEARN_PATH = "/learn";
const isStudio = (pathname: string) => pathname === LEARN_PATH || pathname === "/learn/new";

export function useNavigateToLibrary() {
  const navigate = useNavigate();
  return (env?: string) => navigate({ to: LEARN_PATH, search: env ? { env } : {} });
}

export interface LearnWorkspaceSearch {
  readonly env?: string;
  readonly workspace?: string;
}

function readLearnWorkspaceSearch(search: unknown): LearnWorkspaceSearch {
  const record = search && typeof search === "object" ? (search as Record<string, unknown>) : {};
  return {
    ...(typeof record.env === "string" ? { env: record.env } : {}),
    ...(typeof record.workspace === "string" ? { workspace: record.workspace } : {}),
  };
}

/** Remembers where Settings, Usage, and Heurel lead back to. */
export function startMainAppLocationTracking(router: AnyRouter): () => void {
  initialHistoryIndex = router.state.location.state.__TSR_index;
  lastLearnHref = null;
  lastLearnSearch = null;
  appModalReturnLocations = [];
  const record = () => {
    const { pathname } = router.state.location;
    if (isShellLessPage(pathname)) return;
    const historyIndex = router.state.location.state.__TSR_index;
    // A page at or after this entry was replaced or left by going back, so it is no longer
    // under the current entry.
    let replacedImporterOverAppModal = false;
    while ((appModalReturnLocations.at(-1)?.historyIndex ?? Number.NaN) >= historyIndex) {
      const left = appModalReturnLocations.pop();
      if (left?.historyIndex === historyIndex && left.isImporterOverAppModal) {
        replacedImporterOverAppModal = true;
      }
    }
    if (isAppModalPage(pathname)) {
      const key = router.state.location.state.__TSR_key;
      if (key) appModalEntryKeys.push(key);
      return;
    }
    const isOverAppModal = appModalEntryKeys.length > 0;
    appModalEntryKeys = [];
    const returnLocation = appModalReturnLocations.at(-1);
    // Leaving the importer forward closes Settings too: step back to the page Settings opened
    // over and push again, so the modal's entries are dropped as when Settings closes.
    if (
      replacedImporterOverAppModal &&
      !isImporterPage(pathname) &&
      returnLocation?.isHistoryEntry &&
      returnLocation.historyIndex >= initialHistoryIndex
    ) {
      const { href } = router.state.location;
      const unsubscribe = router.history.subscribe(() => {
        unsubscribe();
        void router.navigate({ href });
      });
      router.history.go(returnLocation.historyIndex - historyIndex);
      return;
    }
    const href = withoutAssistantCitationHash(router.state.location.href);
    appModalReturnLocations.push({
      href,
      pathname,
      historyIndex,
      isHistoryEntry: href === router.state.location.href,
      threadTarget: resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {}),
      learnSearch: isStudio(pathname)
        ? {
            ...parseLearnStudioSearch(router.state.location.search),
            ...(pathname === "/learn/new" ? { planning: true } : {}),
          }
        : null,
      isImporterOverAppModal: isOverAppModal && isImporterPage(pathname),
    });
    if (isStudio(pathname)) {
      lastLearnHref = href;
      lastLearnSearch = readLearnWorkspaceSearch(router.state.location.search);
    }
  };
  record();
  // Forward onto a dismissed modal returns to the page it closed to instead of reopening it.
  const unsubscribeLoad = router.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
    const key = toLocation.state.__TSR_key;
    if (fromLocation && key && readDismissedAppModalEntryKeys().includes(key)) {
      router.history.go(fromLocation.state.__TSR_index - toLocation.state.__TSR_index);
    }
  });
  const unsubscribeResolved = router.subscribe("onResolved", record);
  return () => {
    unsubscribeLoad();
    unsubscribeResolved();
  };
}

/** The thread Settings or Usage opened over, for views mounted while the modal is open. */
export function getAppModalReturnThreadTarget() {
  return appModalReturnLocations.at(-1)?.threadTarget ?? null;
}

/** The Heurel page Settings or Usage opened over, for views mounted while the modal is open. */
export function getAppModalReturnLearnSearch() {
  return appModalReturnLocations.at(-1)?.learnSearch ?? null;
}

/** The page Settings or Usage opened over, or null before any page was recorded. */
export function getAppModalReturnPathname() {
  return appModalReturnLocations.at(-1)?.pathname ?? null;
}

// The index route redirects straight to Learn, so it never flashes the thread sidebar.
const isLearnRoute = (pathname: string) => pathname === "/" || isStudio(pathname);

export function isLearnSidebarPage(pathname: string) {
  if (isLearnRoute(pathname)) return true;
  if (isAppModalPage(pathname)) {
    const returnPath = getAppModalReturnPathname();
    return returnPath === null || isLearnRoute(returnPath);
  }
  return false;
}

/** Heurel pages that carry Learn's own left sidebar: the course and lesson screens. */
export function isLearnStudioSidebarPage(pathname: string, search: unknown) {
  if (!isLearnSidebarPage(pathname)) return false;
  if (isAppModalPage(pathname)) {
    const shown = getAppModalReturnLearnSearch();
    return shown !== null && !shown.planning && !isLearnLibraryHome(shown);
  }
  return pathname === LEARN_PATH && !isLearnLibraryHome(parseLearnStudioSearch(search));
}

/** Returns to Heurel at the last workspace the user had open. */
export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return () => navigate({ href: lastLearnHref ?? LEARN_PATH });
}

/**
 * Returns to Heurel where the user left it. A workspace from the current thread wins unless the
 * last Learn page was already on that workspace.
 */
export function useNavigateToLearn() {
  const navigate = useNavigate();
  return (fallbackSearch?: LearnWorkspaceSearch) => {
    const resumesWorkspace =
      fallbackSearch === undefined ||
      (lastLearnSearch !== null &&
        lastLearnSearch.env === fallbackSearch.env &&
        lastLearnSearch.workspace === fallbackSearch.workspace);
    if (resumesWorkspace) return navigate({ href: lastLearnHref ?? LEARN_PATH });
    useLearnStudioStore.getState().reset();
    return navigate({ to: LEARN_PATH, search: fallbackSearch });
  };
}

/** Leaves Settings or Usage for the page that opened it. */
export function useCloseAppModal() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const returnLocation = appModalReturnLocations.at(-1);
    const directReturnLocation = returnLocation ?? null;
    const href = directReturnLocation?.href ?? lastLearnHref ?? LEARN_PATH;
    // Only a Heurel page (or the project importer opened over Settings) can be stepped back to;
    // anything else navigates to Learn directly.
    const returnIndex = directReturnLocation?.isHistoryEntry
      ? directReturnLocation.historyIndex
      : Number.NaN;
    const steps = router.state.location.state.__TSR_index - returnIndex;
    // Written as a negated comparison so a missing (NaN) history index also falls back to
    // client navigation.
    if (!(returnIndex >= initialHistoryIndex && steps > 0))
      return navigate({ href, replace: true });
    // Stepping back past this document's first entry reloads the page, so return to that entry
    // itself: the modal stays a forward stop rather than becoming a duplicate back stop.
    if (returnIndex === initialHistoryIndex) {
      dismissAppModalEntries(appModalEntryKeys);
      return router.history.go(-steps);
    }
    // Go back to the entry before the return page and push it again: only a push drops the
    // modal's entries from forward history, and reusing the old entry avoids a duplicate stop.
    const unsubscribe = router.history.subscribe(() => {
      unsubscribe();
      void navigate({ href });
    });
    router.history.go(-(steps + 1));
  };
}

export function hasLearnPanel(pathname: string, search: unknown) {
  return isStudio(pathname) && !isLearnStudioSidebarPage(pathname, search);
}
export function toggleLearnPanel() {
  window.dispatchEvent(new Event("heurel:toggle-learn-panel"));
}
