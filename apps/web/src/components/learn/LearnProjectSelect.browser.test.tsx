import { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { useLearnStudioStore } from "../../learnStudioStore";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import type { ProjectPickerEntries } from "../ProjectPickerCombobox";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

vi.mock(import("../ProjectPickerCombobox"), async (original) => ({
  ...(await original()),
  useProjectPickerEntries: () => PICKER,
}));

import { LearnProjectPicker } from "./LearnProjectSelect";

const ENVIRONMENT = EnvironmentId.make("learn-env");

const MEMBER: SidebarProjectGroupMember = {
  id: ProjectId.make("blender"),
  environmentId: ENVIRONMENT,
  title: "blender",
  workspaceRoot: "/workspace/blender",
  physicalProjectKey: `${ENVIRONMENT}:/workspace/blender`,
  environmentLabel: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-11-28T00:00:00.000Z",
  updatedAt: "2026-11-28T00:00:00.000Z",
};

const GROUP: SidebarProjectSnapshot = {
  ...MEMBER,
  projectKey: "blender-key",
  displayName: "blender",
  memberProjects: [MEMBER],
  memberProjectRefs: [{ environmentId: ENVIRONMENT, projectId: MEMBER.id }],
  groupedProjectCount: 1,
  environmentPresence: "local-only",
  allRemoteMembersAreDesktopLocal: false,
  allRemoteMembersAreWsl: false,
  remoteEnvironmentLabels: [],
  pinned: false,
  archived: false,
};

const PICKER: ProjectPickerEntries = {
  entries: [{ group: GROUP, targetProject: MEMBER, isPreferred: false }],
  activeEntry: null,
  showEnvironments: false,
  environmentMachineById: new Map(),
};

describe("LearnProjectPicker", () => {
  it("opens a project's settings from its gear without switching the Learn workspace", async () => {
    useLearnStudioStore.getState().reset();
    using resetSpy = vi.spyOn(useLearnStudioStore.getState(), "reset");
    await using screen = await render(
      <SharedTooltipProvider>
        <LearnProjectPicker variant="button" />
      </SharedTooltipProvider>,
      { router: "/learn" },
    );
    const history = screen.router!.history;
    const visited: string[] = [];
    const unsubscribe = history.subscribe(() => {
      visited.push(history.location.pathname);
    });

    await userEvent.click(page.getByRole("combobox", { name: "Select course" }));
    const row = page.getByRole("option", { name: /blender/ });
    await expect.element(row).toBeVisible();
    await userEvent.hover(row);
    const gear = row.element().querySelector<HTMLElement>('[title="Project settings for blender"]');
    expect(gear).not.toBeNull();
    await userEvent.click(page.elementLocator(gear!));

    await expect.poll(() => screen.router!.state.location.pathname).toBe("/projects/blender-key");
    unsubscribe();
    expect(visited).toEqual(["/projects/blender-key"]);
    expect(resetSpy).not.toHaveBeenCalled();
    await expect.element(page.getByRole("option", { name: /blender/ })).not.toBeInTheDocument();
  });
});
