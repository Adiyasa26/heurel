import { isServerConfigPending } from "@heurel/client-runtime/state/shared-settings";
import { DESKTOP_LEARN_SHORTCUTS, type DesktopLearnShortcutAction } from "@heurel/contracts/ipc";
import type { DesktopLearnShortcutOverrides } from "@heurel/contracts/settings";
import { parseKeybindingShortcut } from "@heurel/shared/keybindings";
import { T, useGT, useMessages } from "gt-react";
import { msg } from "gt-react";
import { useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useDesktopLearnOverlayState } from "../../lib/desktopLearnOverlay";
import { useEnvironments } from "../../state/environments";
import {
  findLearnShortcutConflict,
  LEARN_SHORTCUT_ACTIONS,
  learnShortcutChord,
  learnShortcutLabel,
  setLearnShortcutOverride,
} from "../learn/learnShortcuts";
import { setLearnSoundsEnabled } from "../learn/learnRewards";
import { LearnAboutYouSettings } from "./LearnAboutYouSettings";
import { WebPageReaderSettings } from "./WebPageReaderSettings";
import { LearnOverlaySettingsControls } from "../learn/notch/LearnOverlaySettingsControls";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { keybindingFromKeyboardEvent } from "./KeybindingsSettings.logic";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsScopeProvider, useOptionalSettingsScope } from "./SettingsScopeContext";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { ALL_ENVIRONMENTS_VALUE, settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

interface LearnShortcutMeta {
  readonly title: string;
  readonly description: string;
}

const LEARN_SHORTCUT_META: Readonly<Record<DesktopLearnShortcutAction, LearnShortcutMeta>> = {
  "toggle-hands-on": {
    title: msg("Toggle Hands-On session"),
    description: msg("Start or end the floating Hands-On overlay."),
  },
  check: {
    title: msg("Check current step"),
    description: msg("Run the active step's check or snap the target window."),
  },
  hint: {
    title: msg("Request a hint"),
    description: msg("Reveal the next hint rung for the current step."),
  },
  "toggle-tutor": {
    title: msg("Toggle AI Tutor"),
    description: msg("Open or collapse the Hands-On tutor popup."),
  },
  snap: {
    title: msg("Snap target window"),
    description: msg(
      "Capture the locked target window into the tutor draft. Bind a chord here on Wayland or when you prefer a chord over modifier-pair keys.",
    ),
  },
};

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "OS", "AltGraph"]);
const FUNCTION_KEY = /^F(?:[1-9]|1[0-2])$/;

function LearnShortcutRow({
  action,
  overrides,
  recording,
  onStartRecording,
  onStopRecording,
}: {
  readonly action: DesktopLearnShortcutAction;
  readonly overrides: DesktopLearnShortcutOverrides;
  readonly recording: boolean;
  readonly onStartRecording: () => void;
  readonly onStopRecording: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [error, setError] = useState<string | null>(null);
  const meta = LEARN_SHORTCUT_META[action];
  const title = messages(meta.title);
  const chord = learnShortcutChord(action, overrides);
  const label = learnShortcutLabel(action, navigator.platform, overrides);
  const isCustom = chord !== DESKTOP_LEARN_SHORTCUTS[action];

  const commit = (nextChord: string | null) => {
    setError(null);
    updateClientSettings({
      learnShortcuts: setLearnShortcutOverride(overrides, action, nextChord),
    });
  };

  /** Commits `nextChord` unless another Learn action already holds it, which it reports instead. */
  const commitUnlessTaken = (nextChord: string) => {
    const conflict = findLearnShortcutConflict(overrides, action, nextChord, navigator.platform);
    if (conflict !== null) {
      setError(
        gt`Already assigned to ${{ action: messages(LEARN_SHORTCUT_META[conflict].title) }}.`,
      );
      return false;
    }
    commit(nextChord);
    return true;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording || event.key === "Tab" || event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setError(null);
      onStopRecording();
      return;
    }
    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      onStopRecording();
      commit(null);
      return;
    }
    if (MODIFIER_KEYS.has(event.key)) return;
    // A global shortcut of a bare or Shift-only key would intercept typing in every app.
    const holdsCommandModifier = event.metaKey || event.ctrlKey || event.altKey;
    if (!holdsCommandModifier && !(FUNCTION_KEY.test(event.key) && event.shiftKey)) {
      setError(gt`Include Ctrl, Alt, or Cmd. Shift alone works only with F1–F12.`);
      return;
    }
    const recorded = keybindingFromKeyboardEvent(event, navigator.platform);
    if (!recorded || !parseKeybindingShortcut(recorded)) {
      setError(gt`That key combination cannot be used as a global shortcut.`);
      return;
    }
    if (commitUnlessTaken(recorded)) onStopRecording();
  };

  return (
    <SettingsRow
      id={`learn-shortcut-${action}`}
      title={title}
      description={messages(meta.description)}
      devicePreference
      resetAction={
        isCustom ? (
          <SettingResetButton
            ariaLabel={gt`Reset ${{ action: title }} shortcut to default`}
            onClick={() => {
              onStopRecording();
              const defaultChord = DESKTOP_LEARN_SHORTCUTS[action];
              if (defaultChord === null) commit(null);
              else commitUnlessTaken(defaultChord);
            }}
          />
        ) : null
      }
      control={
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant={recording ? "secondary" : "outline"}
            aria-label={
              label
                ? gt`Rebind ${{ action: title }} shortcut, currently ${{ shortcut: label }}`
                : gt`Bind ${{ action: title }} shortcut`
            }
            aria-pressed={recording}
            data-keybinding-capture=""
            data-testid={`learn-shortcut-rebind-${action}`}
            onClick={() => {
              setError(null);
              if (recording) onStopRecording();
              else onStartRecording();
            }}
            onKeyDown={handleKeyDown}
            onBlur={onStopRecording}
          >
            {recording ? (
              gt`Press shortcut…`
            ) : label ? (
              <Kbd>{label}</Kbd>
            ) : (
              <span className="text-muted-foreground">
                <T>Not set</T>
              </span>
            )}
          </Button>
          {chord !== null ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={gt`Clear ${{ action: title }} shortcut`}
              data-testid={`learn-shortcut-clear-${action}`}
              onClick={() => {
                onStopRecording();
                commit(null);
              }}
            >
              <T>Clear</T>
            </Button>
          ) : null}
        </div>
      }
    >
      {error ? (
        <p role="alert" className="pb-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsRow>
  );
}

const AUTO_WRITE_SETTING_KEYS = ["autoWriteNextChapter"] as const;

interface ComputerSettingProps {
  readonly computerLabel: string;
  readonly selector: ReactNode;
  readonly availability: "ready" | "loading" | "unavailable";
}

function AutoWriteNextChapterRowContent({
  computerLabel,
  selector,
  availability,
}: ComputerSettingProps) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const enabled = useScopedSettings((settings) => settings.autoWriteNextChapter);
  const mixed = useScopedSettingsMixed(AUTO_WRITE_SETTING_KEYS);
  const updateSettings = useUpdateScopedSettings();
  const ready = availability === "ready";

  return (
    <SettingsRow
      {...searchableSetting("learn-auto-write-next-chapter")}
      serverScoped={ready}
      settingKeys={ready ? AUTO_WRITE_SETTING_KEYS : []}
      description={gt`Heurel writes one chapter ahead when you finish half of the latest chapter, including a quiz or exercise. This uses your AI plan.`}
      status={
        <div className="space-y-1">
          {selector}
          {ready ? <p>{gt`Applies to ${{ computer: computerLabel }}.`}</p> : null}
          {ready && (enabled || mixed) ? (
            <p>{gt`Writing already underway continues if you turn this off.`}</p>
          ) : null}
        </div>
      }
      resetAction={
        ready && enabled && !mixed ? (
          <SettingResetButton
            ariaLabel={gt`Reset Write the next chapter automatically to default`}
            onClick={() => updateSettings({ autoWriteNextChapter: false })}
          />
        ) : null
      }
      control={
        availability === "loading" ? (
          <Spinner size="sm" aria-label={gt`Loading…`} />
        ) : availability === "unavailable" ? (
          <span className="text-xs text-muted-foreground">
            {gt({ context: "setting value cannot be read" })`Unavailable`}
          </span>
        ) : (
          <ScopedSwitch
            settingKeys={AUTO_WRITE_SETTING_KEYS}
            checked={enabled}
            onCheckedChange={(checked) =>
              updateSettings({ autoWriteNextChapter: Boolean(checked) })
            }
            aria-label={gt`Write the next chapter automatically`}
          />
        )
      }
    />
  );
}

const MONTHLY_CHECK_SETTING_KEYS = ["learnMonthlyCheckEnabled"] as const;

function MonthlyCheckRowContent({ computerLabel, selector, availability }: ComputerSettingProps) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const enabled = useScopedSettings((settings) => settings.learnMonthlyCheckEnabled);
  const mixed = useScopedSettingsMixed(MONTHLY_CHECK_SETTING_KEYS);
  const updateSettings = useUpdateScopedSettings();
  const ready = availability === "ready";

  return (
    <SettingsRow
      {...searchableSetting("learn-monthly-check")}
      serverScoped={ready}
      settingKeys={ready ? MONTHLY_CHECK_SETTING_KEYS : []}
      description={gt`Once a month, Heurel reads the web pages of each course again. Only if one changed, it sends parts of it to your AI provider to find lessons that may be out of date. Your lessons stay as they are.`}
      status={
        <div className="space-y-1">
          {selector}
          {ready ? <p>{gt`Applies to ${{ computer: computerLabel }}.`}</p> : null}
        </div>
      }
      resetAction={
        ready && enabled && !mixed ? (
          <SettingResetButton
            ariaLabel={gt`Reset Check courses for updates to default`}
            onClick={() => updateSettings({ learnMonthlyCheckEnabled: false })}
          />
        ) : null
      }
      control={
        availability === "loading" ? (
          <Spinner size="sm" aria-label={gt`Loading…`} />
        ) : availability === "unavailable" ? (
          <span className="text-xs text-muted-foreground">
            {gt({ context: "setting value cannot be read" })`Unavailable`}
          </span>
        ) : (
          <ScopedSwitch
            settingKeys={MONTHLY_CHECK_SETTING_KEYS}
            checked={enabled}
            onCheckedChange={(checked) =>
              updateSettings({ learnMonthlyCheckEnabled: Boolean(checked) })
            }
            aria-label={gt`Check courses for updates every month`}
          />
        )
      }
    />
  );
}

/** A Learn setting of one computer, or of all, that only some servers have. */
function ComputerSettingRow({
  capability,
  Content,
}: {
  readonly capability: "learnAutoWriteNextChapter" | "learnFreshness";
  readonly Content: ComponentType<ComputerSettingProps>;
}) {
  const gt = useGT();
  const outerScope = useOptionalSettingsScope();
  const { environments } = useEnvironments();
  const [selectedMachine, setSelectedMachine] = useState<string | null>(null);

  const connectedEnvironments = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const supporting = connectedEnvironments.filter(
    (environment) => environment.serverConfig?.environment.capabilities[capability] === true,
  );
  const canSelectAll = supporting.length > 1 && supporting.length === connectedEnvironments.length;
  const preferredMachine = selectedMachine ?? outerScope?.search.machine;
  const machineValue =
    preferredMachine && preferredMachine !== ALL_ENVIRONMENTS_VALUE
      ? preferredMachine
      : canSelectAll
        ? ALL_ENVIRONMENTS_VALUE
        : supporting[0]?.environmentId;
  const machine = environments.find((item) => item.environmentId === machineValue);
  const ready =
    machineValue === ALL_ENVIRONMENTS_VALUE ||
    supporting.some((item) => item.environmentId === machineValue);
  const loading =
    !ready &&
    ((!machineValue && outerScope?.configPending) ||
      (machine ? [machine] : environments).some(
        (item) => isServerConfigPending(item) || item.connection.phase === "reconnecting",
      ));
  if (
    !loading &&
    supporting.length === 0 &&
    (!machineValue || machine?.connection.phase === "connected")
  ) {
    return null;
  }
  const computerLabel =
    machineValue === ALL_ENVIRONMENTS_VALUE
      ? supporting.map((item) => settingsScopeEnvironmentLabel(item, environments)).join(", ")
      : machine
        ? settingsScopeEnvironmentLabel(machine, environments)
        : gt`Unavailable environment`;
  const selector =
    machineValue && (supporting.length > 1 || !ready) ? (
      <div className="w-fit max-w-full">
        <Select value={machineValue} onValueChange={setSelectedMachine}>
          <SelectTrigger size="sm" aria-label={gt`Computer`}>
            <SelectValue>
              {machineValue === ALL_ENVIRONMENTS_VALUE ? gt`All computers` : computerLabel}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {!ready ? (
              <SelectItem value={machineValue} disabled>
                {computerLabel}
              </SelectItem>
            ) : null}
            {canSelectAll ? (
              <SelectItem value={ALL_ENVIRONMENTS_VALUE}>{gt`All computers`}</SelectItem>
            ) : null}
            {supporting.map((item) => (
              <SelectItem key={item.environmentId} value={item.environmentId}>
                {settingsScopeEnvironmentLabel(item, environments)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    ) : null;

  const machineScope = machineValue === ALL_ENVIRONMENTS_VALUE ? undefined : machineValue;

  return (
    <SettingsScopeProvider
      search={machineScope === undefined ? {} : { machine: machineScope }}
      onChange={(next) => setSelectedMachine(next.machine ?? ALL_ENVIRONMENTS_VALUE)}
    >
      <Content
        computerLabel={computerLabel}
        selector={selector}
        availability={ready ? "ready" : loading ? "loading" : "unavailable"}
      />
    </SettingsScopeProvider>
  );
}

/** Settings → Learn: Hands-On global shortcut rebinding and overlay appearance preferences. */
export function LearnSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const learnShortcuts = useClientSettings((settings) => settings.learnShortcuts);
  const learnHideFromRecordings = useClientSettings((settings) => settings.learnHideFromRecordings);
  const learnSoundsEnabled = useClientSettings((settings) => settings.learnSoundsEnabled);
  const learnOverlay = useDesktopLearnOverlayState();
  const [recordingAction, setRecordingAction] = useState<DesktopLearnShortcutAction | null>(null);

  return (
    <SettingsPageContainer>
      <LearnAboutYouSettings />
      <SettingsSection id="learn-lessons-section" title={gt`Lessons`}>
        <ComputerSettingRow
          capability="learnAutoWriteNextChapter"
          Content={AutoWriteNextChapterRowContent}
        />
        <ComputerSettingRow capability="learnFreshness" Content={MonthlyCheckRowContent} />
        <SettingsRow
          {...searchableSetting("learn-sounds")}
          devicePreference
          description={gt`Play a soft chime when you finish a Beat Lesson section or master a module.`}
          resetAction={
            learnSoundsEnabled ? (
              <SettingResetButton
                ariaLabel={gt`Reset Lesson sounds to default`}
                onClick={() => void setLearnSoundsEnabled(false)}
              />
            ) : null
          }
          control={
            <Switch
              checked={learnSoundsEnabled}
              onCheckedChange={(checked) => void setLearnSoundsEnabled(Boolean(checked))}
              aria-label={gt`Lesson sounds`}
            />
          }
        />
      </SettingsSection>

      <WebPageReaderSettings />
      <SettingsSection id="learn-shortcuts" title={gt`Hands-On shortcuts`}>
        <p className="px-4 py-2.5 text-xs text-muted-foreground">
          {gt`Registered globally only while a Hands-On session is active and pause when you lock or sleep your machine.`}
        </p>
        {LEARN_SHORTCUT_ACTIONS.map((action) => (
          <LearnShortcutRow
            key={action}
            action={action}
            overrides={learnShortcuts}
            recording={recordingAction === action}
            onStartRecording={() => setRecordingAction(action)}
            onStopRecording={() =>
              setRecordingAction((current) => (current === action ? null : current))
            }
          />
        ))}
      </SettingsSection>

      <SettingsSection id="learn-overlay-section" title={gt`Hands-On overlay`}>
        <SettingsRow
          {...searchableSetting("learn-hide-from-recordings")}
          devicePreference
          description={gt`Exclude the Learn notch, tutor popup, and rail from screen recordings and screen shares.`}
          resetAction={
            learnHideFromRecordings ? (
              <SettingResetButton
                ariaLabel={gt`Reset Hide from recordings to default`}
                onClick={() => void updateClientSettings({ learnHideFromRecordings: false })}
              />
            ) : null
          }
          control={
            <Switch
              checked={learnHideFromRecordings}
              onCheckedChange={(checked) =>
                void updateClientSettings({ learnHideFromRecordings: Boolean(checked) })
              }
              aria-label={gt`Hide from recordings`}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("learn-overlay")}
          devicePreference
          description={gt`Adjust how the hands-on notch and tutor look, open, and move.`}
        >
          <div className="pb-3">
            <LearnOverlaySettingsControls
              preferences={learnOverlay}
              showHideFromRecordings={false}
            />
          </div>
        </SettingsRow>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
