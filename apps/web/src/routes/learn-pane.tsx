import type { LearnZoomLevel } from "@heurel/contracts/learn";
import { createFileRoute, Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { LockIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useAtomValue } from "@effect/atom-react";

import { LearnPaneView } from "../components/learn/LearnPaneView";
import { isSameLearnWorkspaceRoot } from "../components/learn/learnPane.logic";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Spinner } from "../components/ui/spinner";
import { submitServerAuthCredential } from "../environments/primary";
import { useLearnHostBridge } from "../lib/learnHostBridge";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerConfigAtom } from "../state/server";

export interface LearnPaneSearch {
  readonly workspace?: string;
  readonly course?: string;
  readonly node?: string;
  readonly zoom?: LearnZoomLevel;
}

const VALID_ZOOM_LEVELS = new Set<LearnZoomLevel>(["material", "sheet", "cue"]);

function parseLearnZoom(value: unknown): LearnZoomLevel | undefined {
  return typeof value === "string" && VALID_ZOOM_LEVELS.has(value as LearnZoomLevel)
    ? (value as LearnZoomLevel)
    : undefined;
}

export const Route = createFileRoute("/learn-pane")({
  validateSearch: (raw: Record<string, unknown>): LearnPaneSearch => {
    const zoom = parseLearnZoom(raw.zoom);
    return {
      ...(typeof raw.workspace === "string" && raw.workspace.trim()
        ? { workspace: raw.workspace.trim() }
        : {}),
      ...(typeof raw.course === "string" && raw.course.trim() ? { course: raw.course.trim() } : {}),
      ...(typeof raw.node === "string" && raw.node.trim() ? { node: raw.node.trim() } : {}),
      ...(zoom ? { zoom } : {}),
    };
  },
  component: LearnPaneRouteView,
});

function LearnPaneRouteView() {
  const gt = useGT();
  const router = useRouter();
  const navigate = useNavigate();
  const search = useSearch({ from: "/learn-pane" });
  const { authGateState } = Route.useRouteContext();
  const { bridge, state: bridgeState } = useLearnHostBridge(true);

  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryServerConfig = useAtomValue(primaryServerConfigAtom);
  const projects = useProjects();

  const [bootstrappingAuth, setBootstrappingAuth] = useState(false);
  const [authBootstrapError, setAuthBootstrapError] = useState<string | null>(null);
  const [bootstrappedSession, setBootstrappedSession] = useState(false);

  const isAuthenticated =
    authGateState.status === "authenticated" ||
    authGateState.status === "hosted-static" ||
    bootstrappedSession;

  const handleAuthToken = useEffectEvent((token: string) => {
    if (isAuthenticated || bootstrappingAuth) return;
    setBootstrappingAuth(true);
    setAuthBootstrapError(null);
    void submitServerAuthCredential(token).then(
      () => {
        setBootstrappingAuth(false);
        setBootstrappedSession(true);
        void router.invalidate();
      },
      (error: unknown) => {
        setBootstrappingAuth(false);
        setAuthBootstrapError(
          error instanceof Error && error.message
            ? error.message
            : gt`Host authentication bootstrap failed.`,
        );
      },
    );
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- consumes in-memory host:authBootstrap credential from the embedding editor
  useEffect(() => {
    if (!bridge || isAuthenticated) return;
    return bridge.onAuthBootstrap(handleAuthToken);
  }, [bridge, isAuthenticated]);

  if (!isAuthenticated) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-background p-4 text-foreground">
        <Empty size="compact">
          <EmptyMedia variant="icon">
            {bootstrappingAuth ? <Spinner size="sm" /> : <LockIcon />}
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              {bootstrappingAuth ? <T>Connecting to Heurel…</T> : <T>Authentication required</T>}
            </EmptyTitle>
            <EmptyDescription>
              {authBootstrapError ? (
                authBootstrapError
              ) : bridgeState.embedded ? (
                <T>Waiting for host authentication bootstrap…</T>
              ) : (
                <T>Pair this browser with your Heurel server to open Heurel.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
          {!bridgeState.embedded && !bootstrappingAuth ? (
            <EmptyContent>
              <Button render={<Link to="/pair" />}>
                <T>Pair server</T>
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      </div>
    );
  }

  const resolvedWorkspace =
    bridgeState.workspaceRoot ??
    search.workspace ??
    primaryServerConfig?.cwd ??
    projects[0]?.workspaceRoot ??
    null;
  const resolvedProject =
    resolvedWorkspace !== null && primaryEnvironmentId !== null
      ? projects.find(
          (project) =>
            project.environmentId === primaryEnvironmentId &&
            isSameLearnWorkspaceRoot(project.workspaceRoot, resolvedWorkspace),
        )
      : undefined;

  return (
    <div className="h-dvh w-screen overflow-hidden bg-background">
      <LearnPaneView
        workspaceRoot={resolvedWorkspace}
        projectId={resolvedProject?.id ?? null}
        courseId={search.course}
        initialNodeSlug={search.node}
        initialZoomLevel={search.zoom ?? "material"}
        environmentId={primaryEnvironmentId}
        hostBridge={bridge}
        hostBridgeState={bridgeState}
        onNodeChange={(slug) =>
          void navigate({
            to: "/learn-pane",
            search: { ...search, node: slug },
            replace: true,
          })
        }
        onZoomChange={(zoom) =>
          void navigate({
            to: "/learn-pane",
            search: { ...search, zoom },
            replace: true,
          })
        }
      />
    </div>
  );
}
