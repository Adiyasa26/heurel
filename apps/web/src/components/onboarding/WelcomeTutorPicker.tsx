import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { managedInstanceLocks } from "@heurel/client-runtime/provider-instance-settings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import { AuthProvidersManageScope, AuthTerminalOperateScope } from "@heurel/contracts/auth";
import { ThreadId, type EnvironmentId } from "@heurel/contracts/baseSchemas";
import { isManagedDriverAllowed } from "@heurel/contracts/managedPolicy";
import type { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@heurel/contracts/server";
import { vendorCliInstallCommand } from "@heurel/shared/vendorCliInstall";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { resolveOnboardingProviderLoginCommand } from "../../onboarding/providerReadiness.logic";
import {
  groupWelcomeAgents,
  hasWelcomeInstaller,
  tutorName,
  welcomeAgentState,
} from "../../onboarding/welcomePage.logic";
import {
  openSetupAgent,
  setUpInstance,
  welcomeSetupStep,
} from "../../onboarding/welcomeSetup.logic";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useIsClientHostEnvironment } from "../../state/clientHostEnvironment";
import { useEnvironmentIdentities } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { environmentProvidersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useThreadRunningTerminalIds } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { Button, InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { AgentRowLayout, SetupAgentRow, useWelcomeSetup } from "./WelcomeAgentSetup";

const AGENT_ONBOARDING_THREAD_ID = ThreadId.make("onboarding-agent-setup");

interface AgentTerminalSession {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ServerProvider["instanceId"];
  readonly agent: string;
  readonly cwd: string;
  readonly command: string;
  readonly keybindings: ServerConfig["keybindings"];
}

type WelcomeServerConfig = Pick<ServerConfig, "environment" | "managedPolicy" | "settings">;

const welcomeServerConfigAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): WelcomeServerConfig | null => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (config === null) return null;
    const previous = Option.getOrNull(get.self<WelcomeServerConfig | null>());
    if (
      previous !== null &&
      previous.environment === config.environment &&
      previous.managedPolicy === config.managedPolicy &&
      previous.settings === config.settings
    ) {
      return previous;
    }
    return {
      environment: config.environment,
      settings: config.settings,
      ...(config.managedPolicy !== undefined ? { managedPolicy: config.managedPolicy } : {}),
    };
  }).pipe(Atom.withLabel(`web-welcome-server-config:${environmentId}`)),
);

function terminalCommandFor(provider: ServerProvider, serverConfig: WelcomeServerConfig | null) {
  if (serverConfig === null) return null;
  const os = serverConfig.environment.platform.os;
  if (provider.installed) {
    return resolveOnboardingProviderLoginCommand(provider, serverConfig.settings, os);
  }
  return hasWelcomeInstaller(provider.driver) ? vendorCliInstallCommand(provider.driver, os) : null;
}

export function useWelcomeAgents(environmentId: EnvironmentId, requested?: ProviderInstanceId) {
  const providers = useAtomValue(environmentProvidersIgnoringCheckedAtAtom(environmentId));
  const serverConfig = useAtomValue(welcomeServerConfigAtom(environmentId));
  const managedPolicy = serverConfig?.managedPolicy;
  return {
    providers,
    serverConfig,
    ...groupWelcomeAgents(
      providers,
      serverConfig?.settings,
      (provider) => isManagedDriverAllowed(managedPolicy, provider.driver),
      requested,
    ),
  };
}

export function WelcomeTutorPicker({
  environmentId,
  setupInstanceId,
  onImportSourceEnabled,
  onNext,
  onBack,
}: {
  readonly environmentId: EnvironmentId;
  readonly setupInstanceId?: ProviderInstanceId | undefined;
  readonly onImportSourceEnabled?: () => void;
  readonly onNext?: () => void;
  readonly onBack?: () => void;
}) {
  const { serverConfig, checking, readyCount, tutors } = useWelcomeAgents(
    environmentId,
    setupInstanceId,
  );
  const local = useIsClientHostEnvironment(environmentId);
  const environments = useEnvironmentIdentities();
  const [check, setCheck] = useState<"idle" | "checking" | "checked" | "failed">("idle");
  const gt = useGT();
  const m = useMessages();
  const environmentLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt`this computer`;
  const managedPolicy = useManagedPolicy(environmentId);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [terminalSession, setTerminalSession] = useState<AgentTerminalSession | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- asks the environment to refresh its provider list when the environment changes
  useEffect(() => {
    void refreshProviders({ environmentId, input: {} });
  }, [environmentId, refreshProviders]);

  const settings = serverConfig?.settings;
  const setupModeLocked = (provider: ServerProvider) =>
    managedInstanceLocks(managedPolicy, provider.driver, m)?.configKeys.has("setupMode") ?? false;
  const stepOf = (provider: ServerProvider) => {
    const step = welcomeSetupStep(provider, settings, setupModeLocked(provider));
    // With no sign-in command to type, such as Antigravity on an older server, Settings signs in.
    return (step === "terminalSignIn" || step === "terminalInstall") &&
      serverConfig !== null &&
      terminalCommandFor(provider, serverConfig) === null
      ? "done"
      : step;
  };
  // Set up reads the computer's latest config, since it can run long after a render.
  const readConfig = () => appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));

  const openTerminal = (provider: ServerProvider) => {
    const config = readConfig();
    const command = terminalCommandFor(provider, config);
    if (
      command === null ||
      config === null ||
      !readEnvironmentScope(environmentId, AuthTerminalOperateScope)
    ) {
      return;
    }
    setTerminalSession({
      environmentId,
      providerInstanceId: provider.instanceId,
      agent: tutorName(provider),
      cwd: config.cwd,
      command,
      keybindings: config.keybindings,
    });
  };

  const turnOn = async (provider: ServerProvider) => {
    const config = readConfig();
    if (config === null) return false;
    const instance = config.settings.providerInstances[provider.instanceId] ?? {
      driver: provider.driver,
    };
    const result = await persistProviderInstance({
      operation: "upsert",
      instanceId: provider.instanceId,
      instance: setUpInstance(instance, setupModeLocked(provider)),
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not turn on ${{ agent: tutorName(provider) }}`,
          ...(cause instanceof Error ? { description: cause.message } : {}),
        });
      }
      return false;
    }
    void refreshProviders({ environmentId, input: { instanceId: provider.instanceId } });
    onImportSourceEnabled?.();
    return true;
  };

  // Closes the setup terminal only when it belongs to this agent.
  const closeTerminalFor = (instanceId: ProviderInstanceId) => {
    if (terminalSession?.providerInstanceId !== instanceId) return;
    setTerminalSession(null);
    void refreshProviders({ environmentId, input: {} });
  };

  const setup = useWelcomeSetup({
    environmentId,
    setupModeLocked,
    turnOn,
    finished: (instanceId) =>
      tutors.some((provider) => provider.instanceId === instanceId && stepOf(provider) === "done"),
    onCancel: closeTerminalFor,
  });
  const canSetUp = canManageProviders && serverConfig !== null;
  const toSetUp = tutors.filter((provider) => stepOf(provider) !== "done");
  const needsWork = (instanceId: ProviderInstanceId) =>
    toSetUp.some((provider) => provider.instanceId === instanceId);
  const openId = openSetupAgent(setup.queue, needsWork);

  // A chat banner's Set up opens this page to set up its agent; that waits for the agent's status.
  const bannerSetupStartedRef = useRef(false);
  const bannerAgentListed = tutors.some((provider) => provider.instanceId === setupInstanceId);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- starts the Set up a chat banner asked for once the agent's status has loaded
  useEffect(() => {
    if (bannerSetupStartedRef.current || setupInstanceId === undefined) return;
    if (!canSetUp || !bannerAgentListed || !needsWork(setupInstanceId)) return;
    bannerSetupStartedRef.current = true;
    setup.start([setupInstanceId]);
  }, [bannerAgentListed, canSetUp, needsWork, setup, setupInstanceId]);

  const settingsAction = (provider: ServerProvider, actionLabel: string) => (
    <Button
      size="xs"
      variant="outline"
      aria-label={gt`${{ action: actionLabel }}: ${{ agent: tutorName(provider) }}`}
      render={
        <Link
          to="/settings/providers"
          search={{ environmentId, instanceId: provider.instanceId }}
        />
      }
    >
      {actionLabel}
    </Button>
  );

  const checkConnection = async (instanceId: ProviderInstanceId) => {
    setCheck("checking");
    const result = await refreshProviders({ environmentId, input: { instanceId } });
    setCheck(result._tag === "Success" ? "checked" : "failed");
  };

  const leave = (advance: () => void) => {
    for (const id of setup.queue) setup.cancel(id);
    advance();
  };

  return (
    <div className="grid gap-4">
      {!onNext && toSetUp.length > 1 ? (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={
              !canSetUp || toSetUp.every((provider) => setup.queue.includes(provider.instanceId))
            }
            onClick={() => setup.start(toSetUp.map((provider) => provider.instanceId))}
          >
            <T>Set up all</T>
          </Button>
        </div>
      ) : null}
      <div className="divide-y divide-border border-y border-border">
        {tutors.map((provider) => {
          if (provider.driver === "opencode" && welcomeAgentState(provider, settings) !== "ready") {
            return (
              <div key={provider.instanceId} className="pb-3">
                <AgentRowLayout
                  provider={provider}
                  detail={gt`Separate setup`}
                  trailing={settingsAction(provider, gt`Settings`)}
                />
                <div className="ml-8 grid justify-items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                  <p>
                    {local
                      ? gt`Install OpenCode and sign in on this computer, then check the connection.`
                      : gt`Install OpenCode and sign in on the computer running this server, then check the connection here.`}
                  </p>
                  {welcomeAgentState(provider, settings) === "disabled" ? (
                    <T>Enable OpenCode in Settings.</T>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={check === "checking"}
                    onClick={() => void checkConnection(provider.instanceId)}
                  >
                    {check === "checking" ? gt`Checking…` : gt`Check connection`}
                  </Button>
                  {check === "checked" ? (
                    <p role="status">
                      <T>OpenCode is not connected yet.</T>
                    </p>
                  ) : null}
                  {check === "failed" ? (
                    <p role="alert">
                      <T>Could not check the connection. Try again.</T>
                    </p>
                  ) : null}
                </div>
              </div>
            );
          }
          return (
            <SetupAgentRow
              key={provider.instanceId}
              environmentId={environmentId}
              environmentLabel={environmentLabel}
              provider={provider}
              settings={settings}
              phase={stepOf(provider)}
              open={openId === provider.instanceId}
              waiting={
                openId !== provider.instanceId &&
                setup.queue.includes(provider.instanceId) &&
                needsWork(provider.instanceId)
              }
              primary={readyCount === 0 && toSetUp[0] === provider && openId === null}
              canSetUp={canSetUp && (!onNext || openId === null || openId === provider.instanceId)}
              terminalAvailable={
                canOperateTerminal && terminalCommandFor(provider, serverConfig) !== null
              }
              platform={serverConfig?.environment.platform.os ?? "unknown"}
              setup={setup}
              onOpenTerminal={() => openTerminal(provider)}
              settingsLink={(actionLabel) => settingsAction(provider, actionLabel)}
            />
          );
        })}
      </div>
      {tutors.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {checking ? gt`Checking tutor connections…` : gt`No tutors are available on this server.`}
        </p>
      ) : null}
      {!canManageProviders && serverConfig !== null ? (
        <p className="text-sm text-muted-foreground">
          <T>
            You need permission to install or manage tutors on this server. Ask the server owner for{" "}
            <code>
              <Var>{AuthProvidersManageScope}</Var>
            </code>{" "}
            access.
          </T>
        </p>
      ) : null}
      {!canOperateTerminal &&
      toSetUp.some((provider) => stepOf(provider).startsWith("terminal")) ? (
        <p className="text-sm text-muted-foreground">
          <T>This connection cannot control terminals.</T>
        </p>
      ) : null}
      {terminalSession !== null ? (
        <AgentInstallTerminal
          key={`${terminalSession.environmentId}:${terminalSession.providerInstanceId}:${terminalSession.command}`}
          session={terminalSession}
          onCommandFinished={() =>
            void refreshProviders({
              environmentId,
              input: { instanceId: terminalSession.providerInstanceId },
            })
          }
          onClose={() => closeTerminalFor(terminalSession.providerInstanceId)}
        />
      ) : null}

      {onNext && onBack ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <InlineButton tone="muted" onClick={() => leave(onBack)}>
            <T>Back</T>
          </InlineButton>
          <Button variant={readyCount ? "default" : "outline"} onClick={() => leave(onNext)}>
            {readyCount ? gt`Continue` : gt`Continue without a tutor`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AgentInstallTerminal({
  session,
  onCommandFinished,
  onClose,
}: {
  readonly session: AgentTerminalSession;
  readonly onCommandFinished: () => void;
  readonly onClose: () => void;
}) {
  const { agent, command, cwd, environmentId, keybindings, providerInstanceId } = session;
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const gt = useGT();
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const openTerminal = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const setupQueueRef = useRef(Promise.resolve());
  const setupGenerationRef = useRef(0);
  const activeSetupGenerationRef = useRef<number | null>(null);
  const [terminalId] = useState(() => `onboarding-${providerInstanceId}-${randomUUID()}`);
  const threadRef = scopeThreadRef(environmentId, AGENT_ONBOARDING_THREAD_ID);
  const [setupAttempt, setSetupAttempt] = useState(0);
  const [setupState, setSetupState] = useState<
    "preparing" | "ready" | "openFailed" | "writeFailed"
  >("preparing");
  const terminalReady = setupState === "ready" || setupState === "writeFailed";
  const commandRunning = useThreadRunningTerminalIds({
    environmentId,
    threadId: AGENT_ONBOARDING_THREAD_ID,
  }).includes(terminalId);
  const commandStartedRef = useRef(false);
  const handleCommandFinished = useEffectEvent(onCommandFinished);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the shell stays open after an install or sign-in, so its command exiting is the only signal to check the agent again
  useEffect(() => {
    if (commandRunning) {
      commandStartedRef.current = true;
    } else if (commandStartedRef.current) {
      commandStartedRef.current = false;
      handleCommandFinished();
    }
  }, [commandRunning]);

  // StrictMode can finish a cancelled open after replacement setup; it must not close or pre-type into that
  // session.
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- opens the setup PTY, types the command into it, and closes it on cleanup
  useEffect(() => {
    const generation = setupGenerationRef.current + 1;
    setupGenerationRef.current = generation;
    activeSetupGenerationRef.current = generation;

    setupQueueRef.current = setupQueueRef.current.then(async () => {
      if (activeSetupGenerationRef.current !== generation) return;
      if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
        setSetupState("openFailed");
        return;
      }
      const opened = await openTerminal({
        environmentId,
        input: {
          threadId: AGENT_ONBOARDING_THREAD_ID,
          terminalId,
          cwd,
          providerInstanceId,
        },
      });
      if (opened._tag !== "Success") {
        if (activeSetupGenerationRef.current === generation) setSetupState("openFailed");
        return;
      }

      if (activeSetupGenerationRef.current !== generation) return;
      if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
        setSetupState("writeFailed");
        return;
      }

      const wrote = await writeTerminal({
        environmentId,
        input: { threadId: AGENT_ONBOARDING_THREAD_ID, terminalId, data: command },
      });
      if (activeSetupGenerationRef.current !== generation) return;
      setSetupState(wrote._tag === "Success" ? "ready" : "writeFailed");
    });

    // Revocation leaves the PTY running; close only while terminal access remains.
    return () => {
      if (activeSetupGenerationRef.current === generation) {
        activeSetupGenerationRef.current = null;
      }
      setupQueueRef.current = setupQueueRef.current.then(async () => {
        if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return;
        await closeTerminal({
          environmentId,
          input: { threadId: AGENT_ONBOARDING_THREAD_ID, terminalId, deleteHistory: true },
        });
      });
    };
  }, [
    closeTerminal,
    command,
    cwd,
    environmentId,
    openTerminal,
    providerInstanceId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry bumps setupAttempt to open the terminal again.
    setupAttempt,
    terminalId,
    writeTerminal,
  ]);

  return (
    <div
      data-thread-terminal-drawer
      className="mt-4 overflow-hidden rounded-lg border border-border/70 bg-background text-foreground"
    >
      <div className="flex items-center justify-between border-b border-border/60 bg-background/60 px-3 py-1.5">
        <span className="text-2xs font-medium text-muted-foreground">
          {!canOperateTerminal ? (
            gt`This connection cannot control terminals.`
          ) : setupState === "writeFailed" ? (
            <T>
              Run{" "}
              <code className="rounded bg-muted px-1 font-mono">
                <Var>{command}</Var>
              </code>{" "}
              in this terminal.
            </T>
          ) : setupState === "ready" ? (
            gt`Review the command, then press Enter to run it.`
          ) : setupState === "openFailed" ? (
            gt`Could not open the setup terminal.`
          ) : (
            gt`Preparing command...`
          )}
        </span>
        <div className="flex items-center gap-1">
          {setupState === "openFailed" ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={!canOperateTerminal}
              onClick={() => {
                if (readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
                  setSetupState("preparing");
                  setSetupAttempt((value) => value + 1);
                }
              }}
            >
              <T>Retry</T>
            </Button>
          ) : null}
          <Button size="xs" variant="ghost-muted" onClick={onClose}>
            <T>Close</T>
          </Button>
        </div>
      </div>
      <div className="h-64">
        {terminalReady ? (
          <TerminalViewport
            threadRef={threadRef}
            threadId={AGENT_ONBOARDING_THREAD_ID}
            terminalId={terminalId}
            terminalLabel={gt`Set up ${{ agent }}`}
            cwd={cwd}
            providerInstanceId={providerInstanceId}
            advancedTypography={advancedTypography}
            onSessionExited={onClose}
            autoFocus
            visible
            keybindings={keybindings}
          />
        ) : null}
      </div>
    </div>
  );
}
