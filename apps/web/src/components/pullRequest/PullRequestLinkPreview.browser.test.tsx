import { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type { PullRequestSummary } from "@heurel/contracts/pullRequest";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const known = vi.hoisted(
  () =>
    ({
      provider: "github",
      projectId: "project",
      repository: "owner/repo",
      number: 1,
      title: "Known title",
      url: "https://github.com/owner/repo/pull/1",
      state: "open",
      headBranch: "feature",
      baseBranch: "main",
      updatedAt: "2026-09-01T00:00:00Z",
    }) as PullRequestSummary,
);
const state = vi.hoisted(() => ({ restoredPreview: null as unknown, activity: null as unknown }));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  // The host has not answered the preview read yet.
  useEnvironmentQuery: ((atom: unknown) => ({
    data:
      atom === null
        ? null
        : typeof atom === "object" && "activity" in atom
          ? state.activity
          : state.restoredPreview,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: atom !== null,
    isSuccess: false,
    refresh: () => undefined,
  })) as never,
}));
vi.mock(import("~/state/pullRequests"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useSharedPullRequestSummary: (() => known) as never,
    pullRequestEnvironment: {
      ...actual.pullRequestEnvironment,
      activity: ((target: unknown) => ({ activity: target })) as never,
    },
  };
});

import { render } from "../../../test/render";
import { NoSidePanelContext } from "../files/fileLinkOpener";
import { PullRequestLinkPreview } from "./PullRequestLinkPreview";

const target = {
  environmentId: EnvironmentId.make("environment"),
  input: { projectId: ProjectId.make("project"), repository: "owner/repo", number: 1 },
};

function setup(next: Partial<typeof state> = {}) {
  Object.assign(state, { restoredPreview: null, activity: null }, next);
}

function renderPreview() {
  return render(
    <PullRequestLinkPreview
      link={<a href={known.url}>#1</a>}
      originalUrl={known.url}
      target={target}
    />,
  );
}

it("keeps a refreshing preview's state and title over an older known summary", async () => {
  setup({
    restoredPreview: {
      projectId: "project",
      repository: "owner/repo",
      number: 1,
      title: "Renamed title",
      url: known.url,
      author: { login: "octocat" },
      state: "closed",
      isDraft: false,
      createdAt: "2026-08-01T00:00:00Z",
    },
  });
  await using screen = await renderPreview();

  await userEvent.hover(screen.getByRole("link"));

  await expect.element(page.getByText("Renamed title")).toBeVisible();
  await expect.element(page.getByText("Closed", { exact: true })).toBeVisible();
  expect(page.getByText("Known title").query()).toBeNull();
});

it("leaves a click to the browser in a chat without a side panel", async () => {
  setup();
  const onOpenPullRequest = vi.fn(() => true);
  await using screen = await render(
    <NoSidePanelContext value>
      <PullRequestLinkPreview
        link={<a href="#pull-request">#1</a>}
        originalUrl={known.url}
        target={target}
        confirmBeforeOpen
        onOpenPullRequest={onOpenPullRequest}
      />
    </NoSidePanelContext>,
  );
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });

  screen.getByRole("link").element().dispatchEvent(click);

  expect(click.defaultPrevented).toBe(false);
  expect(onOpenPullRequest).not.toHaveBeenCalled();
});
