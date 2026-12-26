import {
  createFileRoute,
  Navigate,
  redirect,
  useCanGoBack,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { WelcomePage } from "../components/onboarding/WelcomePage";
import { readProject } from "../state/entities";
import {
  useEnvironmentCatalogReady,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

export const Route = createFileRoute("/welcome")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  // `setup` names an agent to start setting up, as a chat banner's Set up button asks.
  validateSearch: (raw: Record<string, unknown>): { setup?: ProviderInstanceId | undefined } => ({
    setup: Option.getOrUndefined(decodeProviderInstanceId(raw.setup)),
  }),
  component: WelcomeRouteView,
});

function WelcomeRouteView() {
  const navigate = useNavigate();
  const router = useRouter();
  // False after a browser sign-in returns here: the entry before it is the sign-in site.
  const canGoBack = useCanGoBack();
  const hash = useLocation({ select: (location) => location.hash });
  const { setup: setupInstanceId } = Route.useSearch();
  const reviewProjects = hash.startsWith("projects:");
  const resumeAgents = hash.startsWith("agents:");
  // Sign-in and project import shortcuts carry the computer they were opened for.
  const resumeEnvironmentId =
    resumeAgents || reviewProjects
      ? Option.getOrUndefined(decodeEnvironmentId(hash.slice(hash.indexOf(":") + 1)))
      : undefined;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environments = useEnvironmentIdentities();
  const isReady = useEnvironmentCatalogReady();
  // Trust the id only once the catalog has it.
  const waitingForCatalog =
    !isReady && (resumeEnvironmentId !== undefined || primaryEnvironmentId === null);
  const resumeKnown =
    resumeEnvironmentId !== undefined &&
    environments.some((environment) => environment.environmentId === resumeEnvironmentId);
  // An import shortcut must never silently switch to a different computer.
  const environmentId =
    (resumeKnown ? resumeEnvironmentId : undefined) ??
    (reviewProjects ? null : primaryEnvironmentId);
  // A Set up asked for one computer never starts on another.
  const setupForEnvironment = resumeAgents && !resumeKnown ? undefined : setupInstanceId;
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: ({ pathname }) => /^\/welcome\/?$/.test(pathname) });
  const [dismissed, setDismissed] = useState(false);
  if (waitingForCatalog) return null;
  // Heurel is the app's only landing page, so setup with no computer to set up goes there.
  if (!isWelcomeRoute || dismissed) return null;
  if (environmentId === null) return <Navigate to="/learn" replace />;
  return (
    <WelcomePage
      key={JSON.stringify([environmentId, reviewProjects, resumeAgents, setupForEnvironment])}
      resumeAgents={resumeAgents}
      environmentId={environmentId}
      reviewProjects={reviewProjects}
      setupInstanceId={setupForEnvironment}
      onCancel={
        reviewProjects
          ? () => void navigate({ to: "/settings/projects", replace: true })
          : resumeAgents && canGoBack
            ? () => router.history.back()
            : undefined
      }
      onDone={async (projectRef) => {
        setDismissed(true);
        const project = projectRef ? readProject(projectRef) : null;
        await navigate(
          project
            ? {
                to: "/learn",
                search: { env: project.environmentId, workspace: project.workspaceRoot },
                replace: true,
              }
            : { to: "/learn", replace: true },
        );
      }}
    />
  );
}
