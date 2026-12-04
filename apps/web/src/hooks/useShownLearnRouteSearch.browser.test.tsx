import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { act, render } from "../../test/render";
import { parseLearnStudioSearch } from "../components/learn/learnRouteSearch";
import { startMainAppLocationTracking } from "../components/sidebar/mainAppLocation";
import { useShownLearnRouteSearch } from "./useShownLearnRouteSearch";

const LEARN_HREF = "/learn?env=e1&workspace=%2Frepo&node=intro";

function ShownLearn() {
  const { shownLearnSearch } = useShownLearnRouteSearch();
  const label =
    shownLearnSearch === null
      ? "none"
      : `${shownLearnSearch.env}|${shownLearnSearch.workspace}|${shownLearnSearch.node}`;
  return (
    <>
      <output>{label}</output>
      <Outlet />
    </>
  );
}

function createAppRouter(initialPath: string) {
  const rootRoute = createRootRoute({ component: ShownLearn });
  const learnRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "learn",
    validateSearch: parseLearnStudioSearch,
  });
  const threadRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "$environmentId/$threadId",
  });
  const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "settings" });
  const settingsGeneralRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: "general",
  });
  const usageRoute = createRoute({ getParentRoute: () => rootRoute, path: "usage" });
  const newRoute = createRoute({ getParentRoute: () => rootRoute, path: "new" });
  return createRouter({
    routeTree: rootRoute.addChildren([
      learnRoute,
      threadRoute,
      settingsRoute.addChildren([settingsGeneralRoute]),
      usageRoute,
      newRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
}

describe("useShownLearnRouteSearch", () => {
  it("keeps the T3 Learn page that opened Settings or Usage shown until the user leaves it", async () => {
    const router = createAppRouter(LEARN_HREF);
    await router.load();
    // The hook reads the Learn search and modal paths from real routes, which the default router lacks.
    await using screen = await render(<RouterProvider router={router} />, { router: false });
    const shown = screen.getByRole("status");
    await expect.element(shown).toHaveTextContent("e1|/repo|intro");

    await act(() => router.navigate({ href: "/learn?env=e1&workspace=%2Frepo&node=loops" }));
    await expect.element(shown).toHaveTextContent("e1|/repo|loops");
    await act(() => router.navigate({ href: LEARN_HREF }));
    await expect.element(shown).toHaveTextContent("e1|/repo|intro");

    await act(() => router.navigate({ to: "/settings/general" }));
    await expect.element(shown).toHaveTextContent("e1|/repo|intro");

    await act(() => router.navigate({ to: "/usage" }));
    await expect.element(shown).toHaveTextContent("e1|/repo|intro");

    await act(() => router.navigate({ to: "/new" }));
    await expect.element(shown).toHaveTextContent("none");

    await act(() => router.navigate({ to: "/settings/general" }));
    await expect.element(shown).toHaveTextContent("none");

    await act(() => router.navigate({ href: LEARN_HREF }));
    await expect.element(shown).toHaveTextContent("e1|/repo|intro");

    await act(() => router.navigate({ href: "/env-1/thread-a" }));
    await expect.element(shown).toHaveTextContent("none");
  });

  it("shows the T3 Learn page behind Settings when it mounts while Settings is already open", async () => {
    const router = createAppRouter(LEARN_HREF);
    await router.load();
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    await router.navigate({ to: "/settings/general" });

    // The hook reads the Learn search and modal paths from real routes, which the default router lacks.
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByRole("status")).toHaveTextContent("e1|/repo|intro");
  });
});
