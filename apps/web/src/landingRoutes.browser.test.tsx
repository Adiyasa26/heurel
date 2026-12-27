import { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import { createRootRoute, createRoute, Outlet } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../test/render";
import { DraftId, useComposerDraftStore } from "./composerDraftStore";
import {
  learnTutorWorkspaceKey,
  readLearnTutorThreadId,
} from "./components/learn/learnTutor.logic";
import { useLearnStudioStore } from "./learnStudioStore";
import { Route as ChatRoute } from "./routes/_chat";
import { Route as ChatThreadRoute } from "./routes/_chat.$environmentId.$threadId";
import { Route as ChatDraftRoute } from "./routes/_chat.draft.$draftId";
import { Route as ChatIndexRoute } from "./routes/_chat.index";
import { Route as ChatIssuesRoute } from "./routes/_chat.issues";
import { Route as ChatLearnNewRoute } from "./routes/_chat.learn.new";
import { Route as ChatLearnRoute } from "./routes/_chat.learn";
import { Route as ChatLinkedRoute } from "./routes/_chat.linked.$viaEnvironmentId.$linkedEnvironmentId.$linkedThreadId";
import { Route as ChatNewRoute } from "./routes/_chat.new";
import { Route as ChatPullRequestsRoute } from "./routes/_chat.pull-requests";
import { Route as ChatHeurelRoute } from "./routes/_chat.heurel";
import { Route as ChatWorkflowsRoute } from "./routes/_chat.workflows";
import { Route as LegacyThreadRoute } from "./routes/threads.$environmentId.$threadId";
import { makeThreadFixture } from "./test-fixtures";
import type { Project, Thread } from "./types";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  environmentBootstrapped: true,
}));
vi.mock(import("./state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    environments: [],
    isReady: true,
    networkStatus: "online" as const,
    presentationById: new Map(),
  }),
}));
vi.mock("./rpc/learn", () => ({
  useLearnLibraryRpcClient: () => ({
    getDraft: async ({ planningThreadId }: { planningThreadId: string }) => ({
      ok: true,
      data: planningThreadId === "planning" ? { id: "plan-1" } : null,
    }),
    listLibrary: async () => ({
      ok: true,
      data: {
        courses: [{ courseUid: "music", workspaceRoot: "/music", authoringThreadIds: ["writer"] }],
      },
    }),
  }),
}));
vi.mock("./state/entities", async (original) => ({
  ...(await original<typeof import("./state/entities")>()),
  useProjects: () => entities.projects,
  useVisibleThreadShells: () => entities.threads,
  useAllEnvironmentShellsBootstrapped: () => true,
  useEnvironmentShellBootstrapped: () => entities.environmentBootstrapped,
  useThreadShell: (ref: { threadId: ThreadId }) =>
    entities.threads.find((t) => t.id === ref.threadId) ?? null,
  useProject: (ref: { projectId: ProjectId } | null) =>
    entities.projects.find((p) => p.id === ref?.projectId) ?? null,
  readProject: (ref: { environmentId: EnvironmentId; projectId: ProjectId }) =>
    entities.projects.find(
      (candidate) =>
        candidate.environmentId === ref.environmentId && candidate.id === ref.projectId,
    ) ?? null,
  readThreadShell: (ref: { environmentId: EnvironmentId; threadId: ThreadId }) =>
    entities.threads.find(
      (candidate) => candidate.environmentId === ref.environmentId && candidate.id === ref.threadId,
    ) ?? null,
}));
vi.mock("./components/ThreadRouteView", () => ({
  ThreadRouteView: ({ target }: { target: { kind: string } }) => (
    <div data-testid="thread-route">{target.kind}</div>
  ),
}));
vi.mock("./components/promptLinks/ThreadLinkPrompt", () => ({ ThreadLinkPrompt: () => null }));
vi.mock("./components/learn/LearnRouteView", () => ({
  LearnRouteView: ({
    search,
    background,
  }: {
    search: Record<string, unknown>;
    background?: boolean;
  }) => (
    <div
      data-testid="learn-route-view"
      data-planning={search.planning ? "true" : "false"}
      data-draft={search.draft}
      data-view={search.view}
      data-background={background ? "true" : "false"}
      data-workspace={typeof search.workspace === "string" ? search.workspace : ""}
    >
      Learn page
    </div>
  ),
}));
vi.mock("./components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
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

// Mounts the real `_chat` layout and redirected routes without the outer app shell.
async function renderLanding(path: string) {
  const screen = await render(null, { router: path });
  const router = screen.router!;
  const rootRoute = createRootRoute({
    beforeLoad: () => ({ authGateState: { status: "authenticated" as const } }),
    component: Outlet,
  });
  const chatRoute = ChatRoute.update({
    id: "/_chat",
    getParentRoute: () => rootRoute,
  } as never);
  const settingsRoute = createRoute({
    getParentRoute: () => chatRoute,
    path: "settings/general",
    component: () => <div data-testid="settings-modal">Settings page</div>,
  });
  const usageRoute = createRoute({
    getParentRoute: () => chatRoute,
    path: "usage",
    component: () => <div data-testid="usage-modal">Usage page</div>,
  });
  const learnRoute = ChatLearnRoute.update({
    id: "/_chat/learn",
    path: "learn",
    getParentRoute: () => chatRoute,
  } as never);
  router.update({
    ...router.options,
    routeTree: rootRoute.addChildren([
      LegacyThreadRoute.update({
        id: "/threads/$environmentId/$threadId",
        path: "threads/$environmentId/$threadId",
        getParentRoute: () => rootRoute,
      } as never),
      chatRoute.addChildren([
        ChatIndexRoute.update({
          id: "/_chat/",
          path: "/",
          getParentRoute: () => chatRoute,
        } as never),
        learnRoute.addChildren([
          ChatLearnNewRoute.update({
            id: "/_chat/learn/new",
            path: "new",
            getParentRoute: () => learnRoute,
          } as never),
        ]),
        ChatHeurelRoute.update({
          id: "/_chat/heurel",
          path: "heurel",
          getParentRoute: () => chatRoute,
        } as never),
        ChatDraftRoute.update({
          id: "/_chat/draft/$draftId",
          path: "draft/$draftId",
          getParentRoute: () => chatRoute,
        } as never),
        ChatThreadRoute.update({
          id: "/_chat/$environmentId/$threadId",
          path: "$environmentId/$threadId",
          getParentRoute: () => chatRoute,
        } as never),
        ChatPullRequestsRoute.update({
          id: "/_chat/pull-requests",
          path: "pull-requests",
          getParentRoute: () => chatRoute,
        } as never),
        ChatIssuesRoute.update({
          id: "/_chat/issues",
          path: "issues",
          getParentRoute: () => chatRoute,
        } as never),
        ChatWorkflowsRoute.update({
          id: "/_chat/workflows",
          path: "workflows",
          getParentRoute: () => chatRoute,
        } as never),
        ChatNewRoute.update({
          id: "/_chat/new",
          path: "new",
          getParentRoute: () => chatRoute,
        } as never),
        ChatLinkedRoute.update({
          id: "/_chat/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          path: "linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          getParentRoute: () => chatRoute,
        } as never),
        settingsRoute,
        usageRoute,
      ]),
    ]),
  });
  await router.load();
  return screen;
}

describe("landing routes", () => {
  it.each([
    "/",
    "/heurel",
    "/pull-requests",
    "/issues",
    "/workflows",
    "/threads/local/missing-thread",
    "/linked/via-env/remote-env/thread-1",
  ])("redirects %s to Heurel", async (path) => {
    entities.projects = [];
    entities.threads = [];
    useLearnStudioStore.getState().reset();
    await using screen = await renderLanding(path);

    await expect.element(page.getByText("Learn page")).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe("/learn");
  });

  it.each(["/threads/local/unsynced-thread"])(
    "holds a cold-loaded %s link on a spinner until its environment's shell syncs",
    async (path) => {
      entities.projects = [];
      entities.threads = [];
      entities.environmentBootstrapped = false;
      using _cleanup = {
        [Symbol.dispose]: () => {
          entities.environmentBootstrapped = true;
        },
      };
      useLearnStudioStore.getState().reset();
      await using screen = await renderLanding(path);

      await expect.element(page.getByRole("status", { name: "Loading" })).toBeVisible();
      expect(page.getByText("Learn page").elements()).toHaveLength(0);
      expect(screen.router!.state.location.pathname).toBe(path);
    },
  );

  it("keeps ordinary chat drafts on their own route", async () => {
    const draftId = DraftId.make("draft-acme");
    entities.projects = [project];
    entities.threads = [];
    useLearnStudioStore.getState().reset();
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(
        { environmentId: project.environmentId, projectId: project.id },
        draftId,
      );
    using _cleanup = {
      [Symbol.dispose]: () => useComposerDraftStore.getState().clearDraftThread(draftId),
    };

    await using screen = await renderLanding(`/draft/${draftId}`);
    await expect.element(screen.getByTestId("thread-route")).toHaveTextContent("draft");
  });

  it("keeps regular server conversations outside course planning", async () => {
    entities.projects = [project];
    entities.threads = [];
    await using screen = await renderLanding("/local/regular");
    await expect.element(screen.getByTestId("thread-route")).toHaveTextContent("server");
  });

  it("opens the empty planner from /new", async () => {
    await using screen = await renderLanding("/new");
    await expect
      .element(screen.getByTestId("learn-route-view"))
      .toHaveAttribute("data-planning", "true");
    expect(screen.router!.state.location.pathname).toBe("/learn/new");
  });

  it("preserves the exact planning draft while settings are open", async () => {
    await using screen = await renderLanding("/learn/new?env=remote&draft=first");
    const planner = screen.getByTestId("learn-route-view");
    await expect.element(planner).toHaveAttribute("data-planning", "true");
    await screen.router!.navigate({ href: "/settings/general" });
    await expect.element(planner).toHaveAttribute("data-background", "true");
    await expect.element(planner).toHaveAttribute("data-draft", "first");
  });

  it.each([
    ["planning", "/learn/new", { env: "local", draft: "plan-1" }],
    ["writer", "/learn", { env: "local", course: "music", workspace: "/music" }],
  ] as const)("routes a %s link without opening it as a tutor", async (id, path, search) => {
    entities.environmentBootstrapped = true;
    entities.projects = [project];
    entities.threads = [
      makeThreadFixture({
        id: ThreadId.make(id),
        environmentId: project.environmentId,
        projectId: project.id,
      }),
    ];
    useLearnStudioStore.getState().reset();
    await using screen = await renderLanding("/threads/local/" + id);
    await expect.element(page.getByText("Learn page")).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe(path);
    expect(screen.router!.state.location.search).toMatchObject(search);
    expect(useLearnStudioStore.getState().tutorOpen).toBe(false);
  });

  it("redirects /threads/$environmentId/$threadId to Heurel and opens the thread in the docked sidebar", async () => {
    const threadId = ThreadId.make("thread-acme");
    entities.projects = [project];
    entities.threads = [
      makeThreadFixture({
        id: threadId,
        environmentId: project.environmentId,
        projectId: project.id,
      }),
    ];
    useLearnStudioStore.getState().reset();

    await using screen = await renderLanding(`/threads/${project.environmentId}/${threadId}`);

    await expect.element(page.getByText("Learn page")).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe("/learn");
    expect(screen.router!.state.location.search).toEqual({
      env: project.environmentId,
      workspace: project.workspaceRoot,
    });
    expect(useLearnStudioStore.getState()).toMatchObject({
      tutorOpen: true,
      threadsView: "chat",
      activeDraftId: null,
    });
    expect(
      readLearnTutorThreadId(learnTutorWorkspaceKey(project.environmentId, project.workspaceRoot)),
    ).toBe(threadId);
  });

  it.each([
    { path: "/settings/general", modalTestId: "settings-modal" },
    { path: "/usage", modalTestId: "usage-modal" },
  ])("keeps Heurel mounted behind $path", async ({ path, modalTestId }) => {
    entities.projects = [project];
    entities.threads = [];
    await using screen = await renderLanding("/learn?env=local&workspace=%2Fwork%2Facme");
    await expect
      .element(page.getByTestId("learn-route-view"))
      .toHaveAttribute("data-background", "false");

    await screen.router!.navigate({ href: path });

    await expect.element(page.getByTestId(modalTestId)).toBeInTheDocument();
    await expect
      .element(page.getByTestId("learn-route-view"))
      .toHaveAttribute("data-background", "true");
    await expect
      .element(page.getByTestId("learn-route-view"))
      .toHaveAttribute("data-workspace", "/work/acme");
  });
});
