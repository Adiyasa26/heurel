import { useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../../guestPage";
import { withoutAssistantCitationHash } from "../../lib/assistantCitationNavigation";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../../threadRoutes";
import { parseLearnStudioSearch, type LearnStudioSearch } from "../learn/learnRouteSearch";

/** Settings and Usage open as modals over the last main-app view. */
export function isAppModalPage(pathname: string) {
  return pathname === "/settings" || pathname.startsWith("/settings/") || pathname === "/usage";
}

export function isSidebarUtilityPage(pathname: string) {
  return (
    pathname.startsWith("/projects/") ||
    pathname === "/pull-requests" ||
    pathname === "/issues" ||
    pathname === "/workflows"
  );
}

// Pages the root route always renders without the app shell, so they are never
// a page to return to. Other paths seen before auth or on a prompt-link landing
// are still recorded; they are real app URLs, so returning to one is harmless.
const SHELL_LESS_PATHS = new Set([
  "/pair",
  "/connect",
  "/connect-agent",
  "/learn-pane",
  GUEST_PAGE_PATH,
]);

let mainAppHref: string | null = null;
let lastLearnHref: string | null = null;
let lastLearnSearch: LearnWorkspaceSearch | null = null;
let appModalReturnHref: string | null = null;
let appModalReturnPathname: string | null = null;
let appModalReturnHistoryIndex: number | null = null;
let appModalReturnThreadTarget: ThreadRouteTarget | null = null;
let appModalReturnLearnSearch: LearnStudioSearch | null = null;
let initialHistoryIndex = 0;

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

/** Remembers where Settings, Usage, the utility pages, and T3 Chat / T3 Learn lead back to. */
export function startMainAppLocationTracking(router: AnyRouter): () => void {
  initialHistoryIndex = router.state.location.state.__TSR_index;
  const record = () => {
    const { pathname } = router.state.location;
    if (isAppModalPage(pathname) || SHELL_LESS_PATHS.has(pathname)) return;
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
    // "/" only redirects to T3 Learn, so it is never a T3 Code page to return to.
    if (pathname === LEARN_PATH) {
      lastLearnHref = href;
      lastLearnSearch = readLearnWorkspaceSearch(router.state.location.search);
    } else if (pathname !== "/" && !isSidebarUtilityPage(pathname)) {
      mainAppHref = href;
    }
  };
  record();
  return router.subscribe("onResolved", record);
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

/**
 * T3 Learn owns the landing page and the modals opened over it. Takes the pathname so a
 * memoized caller re-reads the return page on every navigation.
 */
export function isLearnSidebarPage(pathname: string) {
  if (pathname === "/" || pathname === LEARN_PATH) return true;
  if (!isAppModalPage(pathname)) return false;
  return (
    appModalReturnPathname === null ||
    appModalReturnPathname === "/" ||
    appModalReturnPathname === LEARN_PATH
  );
}

/** Returns to T3 Chat at the last thread or page the user had open there. */
export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return () => navigate({ href: mainAppHref ?? "/" });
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
    return navigate({ to: LEARN_PATH, search: fallbackSearch });
  };
}

/** Leaves Settings or Usage for the page that opened it. */
export function useCloseAppModal() {
  const navigate = useNavigate();
  const router = useRouter();
  return () => {
    const href = appModalReturnHref ?? mainAppHref ?? "/";
    const returnIndex = appModalReturnHistoryIndex ?? 0;
    const steps = router.state.location.state.__TSR_index - returnIndex;
    // Stepping back past this document's first entry reloads the page. Written as a negated
    // comparison so a missing (NaN) history index also falls back to client navigation.
    if (!(returnIndex > initialHistoryIndex && steps > 0)) return navigate({ href, replace: true });
    // Go back to the entry before the return page and push it again: only a push drops the
    // modal's entries from forward history, and reusing the old entry avoids a duplicate stop.
    const unsubscribe = router.history.subscribe(() => {
      unsubscribe();
      void navigate({ href });
    });
    router.history.go(-(steps + 1));
  };
}
