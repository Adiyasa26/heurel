import { useAtomValue } from "@effect/atom-react";
import type { ScopedProjectRef } from "@heurel/contracts/environment";
import { resolveEnvironmentMachineKind } from "@heurel/contracts/server";
import { scopedProjectKey, scopeProjectRef } from "@heurel/client-runtime/environment";
import { pickableProjectGroups } from "@heurel/client-runtime/state/project-grouping";
import { T, useGT } from "gt-react";
import { FolderPlusIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { shortcutLabelForCommand } from "~/keybindings";
import {
  buildSidebarProjectPickerEntries,
  projectGroupsSpanEnvironments,
  type SidebarProjectGroupMember,
  type SidebarProjectPickerEntry,
  type SidebarProjectSnapshot,
} from "~/sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { DraftProjectName } from "./chat/DraftProjectName";
import { useSortedProjectGroups } from "./CommandPaletteLookups";
import { ProjectRowActions } from "./ProjectComboboxRow";
import { ProjectEnvironmentBadge } from "./ProjectEnvironmentBadge";
import { ProjectFavicon } from "./ProjectFavicon";
import { isProjectPinShortcut, ProjectPinButton } from "./ProjectPinButton";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  useComboboxFilter,
} from "./ui/combobox";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { TooltipScrollDismissArea } from "./ui/tooltip";

const ADD_PROJECT_VALUE = "add-project";

interface PickerItem {
  readonly value: string;
  readonly label: string;
}

/** The pickable projects, ordered like the sidebar, with the active project leading. */
export function useProjectPickerEntries(activeProjectRef: ScopedProjectRef | null) {
  const { environments } = useEnvironments();
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectGroups = useSortedProjectGroups(environmentLabelById);
  const entries = buildSidebarProjectPickerEntries({
    groups: pickableProjectGroups(projectGroups),
    preferredProjectRef: activeProjectRef,
  });
  const activeKey = activeProjectRef === null ? null : scopedProjectKey(activeProjectRef);
  const activeEntry =
    activeKey === null
      ? null
      : (entries.find((entry) =>
          entry.group.memberProjectRefs.some(
            (projectRef) => scopedProjectKey(projectRef) === activeKey,
          ),
        ) ?? null);
  return {
    entries,
    activeEntry,
    showEnvironments: projectGroupsSpanEnvironments(projectGroups),
    environmentMachineById: new Map(
      environments.map(
        (environment) =>
          [
            environment.environmentId,
            resolveEnvironmentMachineKind(environment.serverConfig),
          ] as const,
      ),
    ),
  };
}

export type ProjectPickerEntries = ReturnType<typeof useProjectPickerEntries>;

export interface ProjectPickerComboboxProps {
  readonly picker: ProjectPickerEntries;
  readonly onSelectProject: (project: SidebarProjectGroupMember) => void;
  readonly onAddProject: () => void;
  readonly addLabel?: string;
  readonly searchLabel?: string;
  readonly onOpenProjectSettings?: (
    group: SidebarProjectSnapshot,
    projectRef?: ScopedProjectRef,
  ) => void;
  readonly includeEntry?: (entry: SidebarProjectPickerEntry) => boolean;
  readonly align?: "start" | "center" | "end";
  /** The trigger, rendered inside the combobox so it can hold a `ComboboxTrigger`. */
  readonly children: ReactNode;
}

/** A searchable single-project picker with pinning and an "Add project" row. */
export function ProjectPickerCombobox({
  picker,
  onSelectProject,
  onAddProject,
  addLabel,
  searchLabel,
  onOpenProjectSettings,
  includeEntry,
  align = "center",
  children,
}: ProjectPickerComboboxProps) {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filter = useComboboxFilter();
  const highlightedValueRef = useRef<string | null>(null);

  const entries = includeEntry ? picker.entries.filter(includeEntry) : picker.entries;
  const entryByKey = new Map(entries.map((entry) => [entry.group.projectKey, entry] as const));
  const activeKey = picker.activeEntry?.group.projectKey ?? "";

  // Pinning from a row keeps rows in place while the picker is open.
  const items: readonly PickerItem[] = useOrderWhileOpen(
    [
      ...entries.map(({ group }) => ({ value: group.projectKey, label: group.displayName })),
      { value: ADD_PROJECT_VALUE, label: addLabel ?? gt`Add project` },
    ],
    (item) => item.value,
    open,
  );
  const search = query.trim();
  const filteredItems =
    search.length === 0
      ? items
      : items.filter(
          (item) =>
            item.value !== ADD_PROJECT_VALUE &&
            filter.contains(item, search, (candidate) => candidate.label),
        );
  const selectedItem = items.find((item) => item.value === activeKey) ?? null;
  const openSettings = onOpenProjectSettings
    ? (entry: SidebarProjectPickerEntry) => {
        setOpen(false);
        onOpenProjectSettings(
          entry.group,
          scopeProjectRef(entry.targetProject.environmentId, entry.targetProject.id),
        );
      }
    : null;

  return (
    <Combobox
      items={items}
      filteredItems={filteredItems}
      autoHighlight
      itemToStringLabel={(item) => item.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      open={open}
      onItemHighlighted={(item) => {
        highlightedValueRef.current = item?.value ?? null;
      }}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
      value={selectedItem}
      onValueChange={(item) => {
        if (!item) return;
        setOpen(false);
        if (item.value === ADD_PROJECT_VALUE) {
          onAddProject();
          return;
        }
        const entry = entryByKey.get(item.value);
        if (!entry || item.value === activeKey) return;
        onSelectProject(entry.targetProject);
      }}
    >
      {children}
      <ComboboxPopup
        align={align}
        collisionAvoidance={{ side: "flip", align: "shift" }}
        className="w-[min(18rem,var(--available-width))] overflow-hidden"
        render={<TooltipScrollDismissArea holdPositionOnExit />}
      >
        <ComboboxSearchInput
          aria-label={searchLabel ?? gt`Search projects`}
          placeholder={searchLabel ?? gt`Search projects...`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const highlighted = highlightedValueRef.current;
            const entry = highlighted ? entryByKey.get(highlighted) : undefined;
            if (!entry) return;
            if (
              openSettings &&
              (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
            ) {
              event.preventDefault();
              event.stopPropagation();
              openSettings(entry);
              return;
            }
            if (!canPinProjectGroup(entry.group) || !isProjectPinShortcut(event, keybindings)) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            toggleProjectGroupPin(entry.group);
          }}
        />
        <ComboboxEmpty>
          <T>No matching projects.</T>
        </ComboboxEmpty>
        <ComboboxList>
          {(item: PickerItem) => {
            const entry = entryByKey.get(item.value);
            const canPin = entry !== undefined && canPinProjectGroup(entry.group);
            return (
              <ComboboxItem
                key={item.value}
                hideIndicator
                value={item}
                onContextMenu={
                  entry && openSettings
                    ? (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        openSettings(entry);
                      }
                    : undefined
                }
              >
                {item.value === ADD_PROJECT_VALUE ? (
                  addLabel ? (
                    <PlusIcon className="size-4 shrink-0" />
                  ) : (
                    <FolderPlusIcon className="size-4 shrink-0" />
                  )
                ) : entry ? (
                  <ProjectFavicon project={entry.group} className="size-4 shrink-0" />
                ) : null}
                <SharedTooltipTrigger
                  render={<span className="min-w-0 flex-1 text-sm" />}
                  label={item.label}
                >
                  <DraftProjectName value={item.label} />
                </SharedTooltipTrigger>
                {entry && picker.showEnvironments ? (
                  <ProjectEnvironmentBadge
                    group={entry.group}
                    primaryEnvironmentId={primaryEnvironmentId}
                    machineByEnvironmentId={picker.environmentMachineById}
                  />
                ) : null}
                {entry && (canPin || openSettings) ? (
                  <ProjectRowActions
                    pin={
                      canPin ? (
                        <ProjectPinButton
                          name={entry.group.displayName}
                          pinned={entry.group.pinned}
                          shortcutLabel={shortcutLabelForCommand(keybindings, "thread.pin")}
                          onToggle={() => toggleProjectGroupPin(entry.group)}
                        />
                      ) : null
                    }
                    settings={
                      openSettings ? (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          tabIndex={-1}
                          aria-hidden="true"
                          title={gt`Project settings for ${{ project: entry.group.displayName }}`}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openSettings(entry);
                          }}
                        >
                          <SettingsIcon className="size-3.5" />
                        </Button>
                      ) : null
                    }
                  />
                ) : item.value === ADD_PROJECT_VALUE && openSettings ? (
                  // Keeps "Add project" as tall as the project rows.
                  <span className="ml-auto size-7 shrink-0 sm:size-6" />
                ) : null}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
