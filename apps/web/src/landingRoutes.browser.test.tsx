import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createRootRoute, createRoute, Outlet } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../test/render";
import type { Project } from "./types";
import { Route as ChatIndexRoute } from "./routes/_chat.index";
import { Route as ChatT3codeRoute } from "./routes/_chat.t3code";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  handleNewThread: vi.fn(async () => null as unknown),
}));
vi.mock("./state/entities", async (original) => ({
  ...(await original<typeof import("./state/entities")>()),
  useProjects: () => entities.projects,
  useVisibleThreadShells: () => [],
  useAllEnvironmentShellsBootstrapped: () => true,
  readProject: () => entities.projects[0] ?? null,
}));
vi.mock("./hooks/useHandleNewThread", async (original) => ({
  ...(await original<typeof import("./hooks/useHandleNewThread")>()),
  useNewThreadHandler: () => entities.handleNewThread,
}));
vi.mock("./components/NoProjectsHero", () => ({
  NoProjectsHero: () => <p>No projects yet</p>,
}));

const project: Project = {
  id: ProjectId.make("acme"),
  environmentId: EnvironmentId.make("local"),
  title: "acme",
  workspaceRoot: "/work/acme",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  scripts: [],
};

// The landing routes under the real `_chat` ids, without the app shell around them.
async function renderLanding(path: string) {
  const screen = await render(null, { router: path });
  const router = screen.router!;
  const rootRoute = createRootRoute({
    beforeLoad: () => ({ authGateState: { status: "authenticated" as const } }),
    component: Outlet,
  });
  const chatRoute = createRoute({ getParentRoute: () => rootRoute, id: "_chat" });
  const learnRoute = createRoute({
    getParentRoute: () => chatRoute,
    path: "learn",
    component: () => <p>Learn page</p>,
  });
  router.update({
    ...router.options,
    routeTree: rootRoute.addChildren([
      chatRoute.addChildren([
        ChatIndexRoute.update({ id: "/", path: "/", getParentRoute: () => chatRoute } as never),
        ChatT3codeRoute.update({
          id: "/t3code",
          path: "/t3code",
          getParentRoute: () => chatRoute,
        } as never),
        learnRoute,
      ]),
    ]),
  });
  await router.load();
  return screen;
}

describe("landing routes", () => {
  it("sends the app root to T3 Learn", async () => {
    entities.projects = [];
    await using screen = await renderLanding("/");

    await expect.element(page.getByText("Learn page")).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe("/learn");
  });

  it("keeps the T3 Code landing page at /t3code", async () => {
    entities.projects = [];
    await using screen = await renderLanding("/t3code");

    await expect.element(page.getByText("No projects yet")).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe("/t3code");
  });

  it("starts a draft in the most recent project from /t3code", async () => {
    entities.projects = [project];
    entities.handleNewThread.mockClear();
    await using _screen = await renderLanding("/t3code");

    await vi.waitFor(() =>
      expect(entities.handleNewThread).toHaveBeenCalledWith(
        scopeProjectRef(project.environmentId, project.id),
        { replace: true },
      ),
    );
  });
});
