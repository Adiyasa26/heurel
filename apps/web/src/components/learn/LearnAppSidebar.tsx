import type { LearnTreeNodeSummary } from "@t3tools/contracts/learn";
import { buildLearnRouteSlugs, resolveLearnNodeRole } from "@t3tools/shared/learnTree";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  FlagIcon,
  LockIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  SidebarContent,
  SidebarGroup,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { useLearnStudioStore } from "~/learnStudioStore";
import { cn } from "~/lib/utils";

import { SidebarChromeFooter, SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { LearnProjectPicker, useLearnWorkspace } from "./LearnProjectSelect";
import { buildLearnTreeDisplayRows } from "./learnPane.logic";
import {
  isLearnNodeDue,
  learnDueSlugSet,
  learnNodeVisual,
  learnRetrievabilityPercent,
  summarizeLearnSkillTree,
} from "./learnSkillTree.logic";

/** The app sidebar in T3 Learn: workspace and course modules; threads live in the right sidebar. */
export function LearnAppSidebar() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const { selectedProject } = useLearnWorkspace();
  const tree = useLearnStudioStore((state) => state.tree);
  const activeSlug = useLearnStudioStore((state) => state.activeSlug);
  const loadingTree = useLearnStudioStore((state) => state.loadingTree);
  const courseMissing = useLearnStudioStore((state) => state.courseMissing);
  const routeGoalSlug = useLearnStudioStore((state) => state.activeRouteGoalSlug);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const summary = tree ? summarizeLearnSkillTree(tree) : null;
  const dueSlugs = tree ? learnDueSlugSet(tree) : new Set<string>();
  const needle = query.trim().toLowerCase();
  const routeSlugs =
    tree && routeGoalSlug !== null ? buildLearnRouteSlugs(tree.nodes, routeGoalSlug) : [];
  const routeGoalTitle =
    routeSlugs.length > 0
      ? (tree?.nodes.find((node) => node.slug === routeGoalSlug)?.title ?? null)
      : null;
  const modules = tree
    ? buildLearnTreeDisplayRows(tree.nodes, null, { routeSlugs }).filter(
        ({ node }) => needle === "" || node.title.toLowerCase().includes(needle),
      )
    : [];
  const share = (count: number) =>
    summary === null || summary.total === 0 ? 0 : (count / summary.total) * 100;

  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };

  const showNode = (slug: string) => {
    useLearnStudioStore.getState().setActiveSlug(slug);
    void navigate({ to: "/learn", search: (prev) => ({ ...prev, node: slug }), replace: true });
    closeMobileSidebar();
  };

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        fixedHeader={
          <SidebarGroup>
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-1">
                <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
                  <SearchIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-(--sidebar-icon-color)"
                  />
                  <SidebarInput
                    ref={searchInputRef}
                    nativeInput
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder={gt("Search", { $context: "search field placeholder" })}
                    aria-label={gt("Search modules")}
                    className="min-w-0 flex-1"
                  />
                  {query.trim().length > 0 ? (
                    <Button
                      type="button"
                      size="icon-micro"
                      variant="ghost-muted"
                      className="shrink-0"
                      aria-label={gt("Clear module search")}
                      onClick={() => {
                        setQuery("");
                        searchInputRef.current?.focus();
                      }}
                    >
                      <XIcon className="size-3" />
                    </Button>
                  ) : null}
                </div>
                <LearnProjectPicker variant="icon" />
              </div>
              {tree && summary ? (
                <div className="flex flex-col gap-2 px-2">
                  <div className="text-sm font-medium text-sidebar-foreground">{tree.title}</div>
                  <div
                    role="progressbar"
                    aria-label={gt("Course mastery")}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={summary.progressPercent}
                    className="flex h-1 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full bg-success"
                      style={{ width: `${share(summary.owned)}%` }}
                    />
                    <div
                      className="h-full bg-warning"
                      style={{ width: `${share(summary.assisted)}%` }}
                    />
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {summary.sideTotal > 0
                      ? gt(
                          "{owned} / {total} Owned · {assisted} Assisted · {percent}% · {sideOwned}/{sideTotal} Side",
                          {
                            owned: summary.coreOwned,
                            total: summary.coreTotal,
                            assisted: summary.assisted,
                            percent: summary.progressPercent,
                            sideOwned: summary.sideOwned,
                            sideTotal: summary.sideTotal,
                          },
                        )
                      : gt("{owned} / {total} Owned · {assisted} Assisted · {percent}%", {
                          owned: summary.owned,
                          total: summary.total,
                          assisted: summary.assisted,
                          percent: summary.progressPercent,
                        })}
                  </div>
                </div>
              ) : null}
              {selectedProject ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    closeMobileSidebar();
                    useLearnStudioStore.getState().setGenerateCourseDialogOpen(true);
                  }}
                >
                  <BotIcon />
                  <T>Generate Course</T>
                </Button>
              ) : null}
            </div>
          </SidebarGroup>
        }
      >
        {tree ? (
          <SidebarGroup>
            <div className="truncate px-2 pb-1 text-xs font-medium text-muted-foreground">
              {routeGoalTitle !== null ? (
                gt("Route to {title}", { title: routeGoalTitle })
              ) : (
                <T>Modules</T>
              )}
            </div>
            <SidebarMenu>
              {modules.map(({ node, depth: level, routeStep }) => (
                <SidebarMenuItem key={node.slug}>
                  <SidebarMenuButton
                    data-role={resolveLearnNodeRole(node)}
                    isActive={node.slug === activeSlug}
                    onClick={() => showNode(node.slug)}
                    style={
                      needle === "" && level > 0
                        ? { paddingLeft: `${8 + Math.min(level, 5) * 14}px` }
                        : undefined
                    }
                  >
                    {routeStep !== undefined ? (
                      <span
                        data-testid="learn-sidebar-route-step"
                        className="w-4 shrink-0 text-center text-xs text-muted-foreground tabular-nums"
                      >
                        {routeStep}
                      </span>
                    ) : null}
                    <ModuleStatusIcon node={node} active={node.slug === activeSlug} />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        routeStep === undefined &&
                          resolveLearnNodeRole(node) === "side" &&
                          node.slug !== activeSlug &&
                          "text-muted-foreground",
                      )}
                    >
                      {node.title}
                    </span>
                    <ModuleTrailing node={node} due={isLearnNodeDue(node, dueSlugs)} />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              {modules.length === 0 ? (
                <li className="px-2 py-1.5 text-xs text-muted-foreground">
                  <T>No modules match</T>
                </li>
              ) : null}
            </SidebarMenu>
          </SidebarGroup>
        ) : (
          <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground">
            {loadingTree ? (
              <>
                <Spinner size="xs" />
                <T>Loading course…</T>
              </>
            ) : courseMissing ? (
              <T>No course in this workspace yet</T>
            ) : selectedProject === null ? (
              <T>Select a workspace</T>
            ) : null}
          </div>
        )}
      </SidebarContent>
      <SidebarChromeFooter />
    </>
  );
}

function ModuleStatusIcon({
  node,
  active,
}: {
  readonly node: LearnTreeNodeSummary;
  readonly active: boolean;
}) {
  const visual = learnNodeVisual(node.status);
  if (resolveLearnNodeRole(node) === "capstone" && (visual === "active" || visual === "locked")) {
    return (
      <FlagIcon
        aria-hidden="true"
        className={cn(active ? "text-primary" : "text-muted-foreground")}
      />
    );
  }
  switch (visual) {
    case "owned":
      return <CheckCircle2Icon aria-hidden="true" className="text-success" />;
    case "assisted":
      return <CircleDotIcon aria-hidden="true" className="text-warning" />;
    case "active":
      return (
        <CircleDotIcon
          aria-hidden="true"
          className={cn(active ? "text-primary" : "text-muted-foreground")}
        />
      );
    case "locked":
      return <LockIcon aria-hidden="true" className="text-muted-foreground" />;
  }
}

function ModuleTrailing({
  node,
  due,
}: {
  readonly node: LearnTreeNodeSummary;
  readonly due: boolean;
}) {
  const gt = useGT();
  const retrievability = learnRetrievabilityPercent(node);
  if (learnNodeVisual(node.status) === "assisted" && node.hasPendingTwinRep) {
    return <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{"1/2"}</span>;
  }
  if (retrievability === null) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
      {due ? (
        <span
          role="img"
          aria-label={gt("Due for review")}
          className="size-1.5 rounded-full bg-warning"
        />
      ) : null}
      {gt("R {percent}%", { percent: retrievability })}
    </span>
  );
}
