import { useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../../guestPage";
import { useLearnStudioStore } from "../../learnStudioStore";
import { withoutAssistantCitationHash } from "../../lib/assistantCitationNavigation";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../../threadRoutes";
import { parseLearnStudioSearch, type LearnStudioSearch } from "../learn/learnRouteSearch";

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
    pathname.startsWith("/projects/") || /^\/(pull-requests|issues|workflows)\/?$/.test(pathname)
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

let lastLearnHref: string | null = null;
let lastLearnSearch: LearnWorkspaceSearch | null = null;
let appModalReturnHref: string | null = null;
let appModalReturnPathname: string | null = null;
let appModalReturnHistoryIndex: number | null = null;
let appModalReturnThreadTarget: ThreadRouteTarget | null = null;
let appModalReturnLearnSearch: LearnStudioSearch | null = null;
let initialHistoryIndex = 0;
let appModalEntryKeys: string[] = [];
// Modal entries left as forward history when a modal closed on the document's first entry. Kept
// in session storage because going Back past that entry and Forward again reloads the document.
const DISMISSED_APP_MODAL_ENTRIES_KEY = "t3code:dismissed-app-modal-entries";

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

/** Remembers where Settings, Usage, and T3 Learn lead back to. */
export function startMainAppLocationTracking(router: AnyRouter): () => void {
  initialHistoryIndex = router.state.location.state.__TSR_index;
  lastLearnHref = null;
  lastLearnSearch = null;
  appModalReturnHref = null;
  appModalReturnPathname = null;
  appModalReturnHistoryIndex = null;
  appModalReturnThreadTarget = null;
  appModalReturnLearnSearch = null;
  const record = () => {
    const { pathname } = router.state.location;
    if (isAppModalPage(pathname)) {
      const key = router.state.location.state.__TSR_key;
      if (key) appModalEntryKeys.push(key);
      return;
    }
    if (isShellLessPage(pathname)) return;
    appModalEntryKeys = [];
    const href = withoutAssistantCitationHash(router.state.location.href);
    appModalReturnHref = href;
    appModalReturnPathname = pathname;
    // Only an entry that is exactly the return location can be stepped back to.
    appModalReturnHistoryIndex =
      href === router.state.location.href ? router.state.location.state.__TSR_index : null;
    appModalReturnThreadTarget = resolveThreadRouteTarget(
      router.state.matches.at(-1)?.params ?? {},
    );
    appModalReturnLearnSearch =
      pathname === LEARN_PATH ? parseLearnStudioSearch(router.state.location.search) : null;
    if (pathname === LEARN_PATH) {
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
  return appModalReturnThreadTarget;
}

/** The T3 Learn page Settings or Usage opened over, for views mounted while the modal is open. */
export function getAppModalReturnLearnSearch() {
  return appModalReturnLearnSearch;
}

/** The page Settings or Usage opened over, or null before any page was recorded. */
export function getAppModalReturnPathname() {
  return appModalReturnPathname;
}

/** T3 Learn is the sole workspace surface, so the app shell never renders T3 Code's left sidebar. */
export function isLearnSidebarPage(_pathname: string) {
  return true;
}

/** Returns to T3 Learn at the last workspace the user had open. */
export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return () => navigate({ href: lastLearnHref ?? LEARN_PATH });
}

/**
 * Returns to T3 Learn where the user left it. A workspace from the current thread wins unless the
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

/** Leaves Settings or Usage for the T3 Learn view that opened it. */
export function useCloseAppModal() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const learnReturnHref = appModalReturnPathname === LEARN_PATH ? appModalReturnHref : null;
    const href = learnReturnHref ?? lastLearnHref ?? LEARN_PATH;
    // Only a T3 Learn page can be stepped back to; anything else navigates to Learn directly.
    const returnIndex =
      learnReturnHref !== null ? (appModalReturnHistoryIndex ?? Number.NaN) : Number.NaN;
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
