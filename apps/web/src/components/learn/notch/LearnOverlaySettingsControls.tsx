import {
  DESKTOP_LEARN_OVERLAY_PREFERENCE_LIMITS,
  type DesktopLearnNotchMotionPreset,
  type DesktopLearnNotchTheme,
  type DesktopLearnOverlayPreferences,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { AlignCenterHorizontalIcon, MinusIcon, PlusIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { desktopLearnOverlay } from "~/lib/desktopLearnOverlay";

const HOVER_DELAYS_MS = [120, 220, 450] as const;
const COLLAPSE_DELAYS_MS = [0, 400, 1000] as const;
const { notchExpandedWidth: WIDTH_LIMITS, notchGlassOpacity: GLASS_LIMITS } =
  DESKTOP_LEARN_OVERLAY_PREFERENCE_LIMITS;

function isTheme(value: unknown): value is DesktopLearnNotchTheme {
  return value === "black" || value === "glass" || value === "pill";
}

function isMotion(value: unknown): value is DesktopLearnNotchMotionPreset {
  return value === "off" || value === "subtle" || value === "lively";
}

function Row({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <div className="flex items-center gap-1.5">{children}</div>
    </div>
  );
}

/** The notch and tutor adjustments, shared by the notch's own popover and Learn settings. */
export function LearnOverlaySettingsControls({
  preferences,
  showHideFromRecordings = true,
}: {
  readonly preferences: DesktopLearnOverlayPreferences;
  readonly showHideFromRecordings?: boolean;
}) {
  const gt = useGT();
  const learnHideFromRecordings = useClientSettings((settings) => settings.learnHideFromRecordings);
  const width = preferences.notchExpandedWidth;
  const glassPercent = Math.round(preferences.notchGlassOpacity * 100);
  const glassRatio =
    (preferences.notchGlassOpacity - GLASS_LIMITS.min) / (GLASS_LIMITS.max - GLASS_LIMITS.min);
  const glassSliderStyle = {
    "--settings-slider-progress": `${glassRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - glassRatio}rem`,
  } as CSSProperties;

  return (
    <div data-testid="learn-overlay-settings" className="flex flex-col gap-2">
      <Row label={<T>Theme</T>}>
        <ToggleGroup
          aria-label={gt("Notch theme")}
          value={[preferences.notchTheme]}
          onValueChange={(values) => {
            const theme = values[0];
            if (isTheme(theme)) void desktopLearnOverlay.updateNotch({ theme });
          }}
        >
          <ToggleGroupItem value="black">
            {gt("Black", { $context: "notch theme" })}
          </ToggleGroupItem>
          <ToggleGroupItem value="glass">
            {gt("Glass", { $context: "notch theme" })}
          </ToggleGroupItem>
          <ToggleGroupItem value="pill">{gt("Pill", { $context: "notch theme" })}</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label={<T>Opens after</T>}>
        <ToggleGroup
          aria-label={gt("Notch hover delay")}
          value={[String(preferences.notchHoverDelayMs)]}
          onValueChange={(values) => {
            const hoverDelayMs = Number(values[0]);
            if (Number.isFinite(hoverDelayMs))
              void desktopLearnOverlay.updateNotch({ hoverDelayMs });
          }}
        >
          {HOVER_DELAYS_MS.map((ms) => (
            <ToggleGroupItem key={ms} value={String(ms)}>
              {gt("{ms} ms", { ms })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label={<T>Closes after</T>}>
        <ToggleGroup
          aria-label={gt("Notch collapse delay")}
          value={[String(preferences.notchCollapseDelayMs)]}
          onValueChange={(values) => {
            const collapseDelayMs = Number(values[0]);
            if (Number.isFinite(collapseDelayMs)) {
              void desktopLearnOverlay.updateNotch({ collapseDelayMs });
            }
          }}
        >
          {COLLAPSE_DELAYS_MS.map((ms) => (
            <ToggleGroupItem key={ms} value={String(ms)}>
              {gt("{ms} ms", { ms })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label={<T>Expanded width</T>}>
        <Button
          size="icon-xs"
          variant="outline"
          aria-label={gt("Narrower notch")}
          disabled={width <= WIDTH_LIMITS.min}
          onClick={() =>
            void desktopLearnOverlay.updateNotch({ expandedWidth: width - WIDTH_LIMITS.step })
          }
        >
          <MinusIcon />
        </Button>
        <output
          aria-label={gt("Expanded width")}
          className="min-w-16 text-center font-mono text-xs tabular-nums"
        >
          {gt("{width} px", { width })}
        </output>
        <Button
          size="icon-xs"
          variant="outline"
          aria-label={gt("Wider notch")}
          disabled={width >= WIDTH_LIMITS.max}
          onClick={() =>
            void desktopLearnOverlay.updateNotch({ expandedWidth: width + WIDTH_LIMITS.step })
          }
        >
          <PlusIcon />
        </Button>
      </Row>
      <Row label={<T>Motion</T>}>
        <ToggleGroup
          aria-label={gt("Notch motion")}
          value={[preferences.notchMotionPreset]}
          onValueChange={(values) => {
            const motionPreset = values[0];
            if (isMotion(motionPreset)) void desktopLearnOverlay.updateNotch({ motionPreset });
          }}
        >
          <ToggleGroupItem value="off">{gt("Off", { $context: "motion preset" })}</ToggleGroupItem>
          <ToggleGroupItem value="subtle">
            {gt("Subtle", { $context: "motion preset" })}
          </ToggleGroupItem>
          <ToggleGroupItem value="lively">
            {gt("Lively", { $context: "motion preset" })}
          </ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label={<T>Glass tint</T>}>
        <output className="min-w-10 text-right font-mono text-xs tabular-nums">
          {`${glassPercent}%`}
        </output>
        <input
          aria-label={gt("Glass tint opacity")}
          className="settings-slider w-32"
          type="range"
          min={Math.round(GLASS_LIMITS.min * 100)}
          max={Math.round(GLASS_LIMITS.max * 100)}
          step={1}
          value={glassPercent}
          style={glassSliderStyle}
          onChange={(event) => {
            const percent = Number(event.currentTarget.value);
            if (Number.isFinite(percent)) {
              void desktopLearnOverlay.updateNotch({ glassOpacity: percent / 100 });
            }
          }}
        />
      </Row>
      <Row label={<T>Position</T>}>
        <Button
          size="xs"
          variant="outline"
          disabled={preferences.notchXFraction === null}
          onClick={() => void desktopLearnOverlay.setNotchPosition(null)}
        >
          <AlignCenterHorizontalIcon />
          <T>Move to center</T>
        </Button>
      </Row>
      <Row label={<T>Auto-minimize on Start Hands-On</T>}>
        <Switch
          checked={preferences.autoMinimizeOnHandsOn}
          onCheckedChange={(checked) =>
            void desktopLearnOverlay.updateNotch({ autoMinimizeOnHandsOn: Boolean(checked) })
          }
          aria-label={gt("Auto-minimize on Start Hands-On")}
        />
      </Row>
      {showHideFromRecordings ? (
        <Row label={<T>Hide from recordings</T>}>
          <Switch
            checked={learnHideFromRecordings}
            onCheckedChange={(checked) =>
              void updateClientSettings({ learnHideFromRecordings: Boolean(checked) })
            }
            aria-label={gt("Hide from recordings")}
          />
        </Row>
      ) : null}
    </div>
  );
}
