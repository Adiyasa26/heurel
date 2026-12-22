import { T, useGT } from "gt-react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useState } from "react";

import { DAYBREAK_THEME } from "../../assets/heurel/themes";
import { useTheme } from "../../hooks/useTheme";
import type { ThemePreferenceMode } from "../../themePalette";
import { LearnCourseCover } from "../learn/LearnCourseCover";
import { Button } from "../ui/button";

export function WelcomeAppearance() {
  const gt = useGT();
  const { appearanceMode, setAppearanceMode, theme, themeHalves, setTheme } = useTheme();
  const [failed, setFailed] = useState(false);
  const daybreak = theme === DAYBREAK_THEME.id && !themeHalves;
  const choose = (mode: ThemePreferenceMode) => {
    const saved = setAppearanceMode(mode);
    setFailed(!saved);
  };
  const options = [
    { mode: "light", icon: SunIcon, label: gt`Light` },
    { mode: "dark", icon: MoonIcon, label: gt`Dark` },
    { mode: "system", icon: MonitorIcon, label: gt`System` },
  ] as const;

  return (
    <div className="grid gap-5">
      <div className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground">
        <div className="grid grid-cols-1 sm:grid-cols-5">
          <div className="self-center sm:col-span-2">
            <LearnCourseCover seed="daybreak" />
          </div>
          <div className="space-y-2 p-5 sm:col-span-3">
            <p className="text-xs font-medium tracking-widest text-primary uppercase">
              <T>Lesson preview</T>
            </p>
            <p className="font-serif text-2xl leading-tight">
              <T>Why the sky changes color</T>
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              <T>At sunset, sunlight takes a longer path through the air.</T>
            </p>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={gt`Appearance`}>
        {options.map(({ mode, icon: Icon, label }) => (
          <Button
            key={mode}
            aria-pressed={mode === appearanceMode}
            variant={mode === appearanceMode ? "default" : "outline"}
            onClick={() => choose(mode)}
          >
            <Icon />
            {label}
          </Button>
        ))}
      </div>
      {!daybreak && (
        <Button variant="outline" onClick={() => setFailed(!setTheme(DAYBREAK_THEME.id))}>
          <T>Use Daybreak theme</T>
        </Button>
      )}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not save the appearance. Try again.</T>
        </p>
      ) : null}
    </div>
  );
}
