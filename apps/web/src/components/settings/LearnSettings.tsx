import {
  DESKTOP_LEARN_SHORTCUTS,
  type DesktopLearnShortcutAction,
  type DesktopLearnShortcutOverrides,
} from "@t3tools/contracts";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { T, useGT, useMessages } from "gt-react";
import { msg } from "gt-react";
import { useState, type KeyboardEvent } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useDesktopLearnOverlayState } from "../../lib/desktopLearnOverlay";
import {
  findLearnShortcutConflict,
  LEARN_SHORTCUT_ACTIONS,
  learnShortcutChord,
  learnShortcutLabel,
  setLearnShortcutOverride,
} from "../learn/learnShortcuts";
import { setLearnSoundsEnabled } from "../learn/learnRewards";
import { LearnOverlaySettingsControls } from "../learn/notch/LearnOverlaySettingsControls";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Switch } from "../ui/switch";
import { keybindingFromKeyboardEvent } from "./KeybindingsSettings.logic";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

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
        gt("Already assigned to {action}.", {
          action: messages(LEARN_SHORTCUT_META[conflict].title),
        }),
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
      setError(gt("Include Ctrl, Alt, or Cmd. Shift alone works only with F1–F12."));
      return;
    }
    const recorded = keybindingFromKeyboardEvent(event, navigator.platform);
    if (!recorded || !parseKeybindingShortcut(recorded)) {
      setError(gt("That key combination cannot be used as a global shortcut."));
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
            ariaLabel={gt("Reset {action} shortcut to default", { action: title })}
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
                ? gt("Rebind {action} shortcut, currently {shortcut}", {
                    action: title,
                    shortcut: label,
                  })
                : gt("Bind {action} shortcut", { action: title })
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
              gt("Press shortcut…")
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
              aria-label={gt("Clear {action} shortcut", { action: title })}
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
      <SettingsSection id="learn-lessons-section" title={gt("Lessons")}>
        <SettingsRow
          {...searchableSetting("learn-sounds")}
          devicePreference
          description={gt(
            "Play a soft chime when you finish a Beat Lesson section or master a module.",
          )}
          resetAction={
            learnSoundsEnabled ? (
              <SettingResetButton
                ariaLabel={gt("Reset Lesson sounds to default")}
                onClick={() => void setLearnSoundsEnabled(false)}
              />
            ) : null
          }
          control={
            <Switch
              checked={learnSoundsEnabled}
              onCheckedChange={(checked) => void setLearnSoundsEnabled(Boolean(checked))}
              aria-label={gt("Lesson sounds")}
            />
          }
        />
      </SettingsSection>

      <SettingsSection id="learn-shortcuts" title={gt("Hands-On shortcuts")}>
        <p className="px-4 py-2.5 text-xs text-muted-foreground">
          {gt(
            "Registered globally only while a Hands-On session is active and pause when you lock or sleep your machine.",
          )}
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

      <SettingsSection id="learn-overlay-section" title={gt("Hands-On overlay")}>
        <SettingsRow
          {...searchableSetting("learn-hide-from-recordings")}
          devicePreference
          description={gt(
            "Exclude the Learn notch, tutor popup, and rail from screen recordings and screen shares.",
          )}
          resetAction={
            learnHideFromRecordings ? (
              <SettingResetButton
                ariaLabel={gt("Reset Hide from recordings to default")}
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
              aria-label={gt("Hide from recordings")}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("learn-overlay")}
          devicePreference
          description={gt("Adjust how the hands-on notch and tutor look, open, and move.")}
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
