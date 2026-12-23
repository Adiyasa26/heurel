import { LEGACY_STORAGE_PREFIX } from "@heurel/shared/legacyNames";
import { describe, expect, it, vi } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  DEFAULT_THEME_ID,
  THEME_HALVES_STORAGE_KEY,
  getThemeColorsForMode,
  invalidateCustomThemes,
  resolveThemeAppearance,
  BUILT_IN_THEMES,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  toCanonicalThemeColor,
} from "./themePalette";
import {
  readAppearanceModePreference,
  readThemeHalves,
  readThemePreference,
} from "./hooks/useTheme";

const THEME_STORAGE_KEY = "heurel:theme";

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

type BootResult = {
  isDark: boolean;
  themeId: string | undefined;
  themeSelected: string | undefined;
  backgroundColor: string;
  bootVariables: Record<string, string>;
  metaContent: string | null;
};

function runBootScript(options: {
  storage?: Record<string, string>;
  storageThrows?: boolean;
  prefersDark: boolean;
}): BootResult {
  const classes = new Set<string>();
  const bootVariables: Record<string, string> = {};
  const meta = {
    content: null as string | null,
    setAttribute(_name: string, value: string) {
      this.content = value;
    },
  };
  const documentElement = {
    dataset: {} as Record<string, string | undefined>,
    classList: {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
    },
    style: {
      backgroundColor: "",
      setProperty: (name: string, value: string) => {
        bootVariables[name] = value;
      },
    },
  };
  const fakeDocument = {
    documentElement,
    querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? [meta] : []),
  };
  const fakeWindow = {
    localStorage: {
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("storage blocked");
        return options.storage?.[key] ?? null;
      },
      setItem: (key: string, value: string) => {
        if (options.storage) options.storage[key] = value;
      },
    },
    matchMedia: () => ({ matches: options.prefersDark }),
  };

  const fakeCss = {
    supports: (property: string, value: string) =>
      property === "color" && toCanonicalThemeColor(value) !== null,
  };

  new Function("window", "document", "CSS", bootScript)(fakeWindow, fakeDocument, fakeCss);

  return {
    isDark: classes.has("dark"),
    themeId: documentElement.dataset.themeId,
    themeSelected: documentElement.dataset.themeSelected,
    backgroundColor: documentElement.style.backgroundColor,
    bootVariables,
    metaContent: meta.content,
  };
}

function runtimeResolvedAppearance(
  storage: Record<string, string>,
  prefersDark: boolean,
): "light" | "dark" {
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => ({ matches: prefersDark }),
  });
  invalidateCustomThemes();
  try {
    const theme = readThemePreference();
    const appearanceMode = readAppearanceModePreference(theme);
    return resolveThemeAppearance(
      theme,
      prefersDark,
      appearanceMode === "system",
      appearanceMode,
      readThemeHalves(),
    );
  } finally {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  }
}

const ROSEWOOD_DUAL = {
  id: "rosewood",
  label: "Rosewood",
  appearance: "light",
  colors: { canvas: "#f8fbff", text: "#10243d", accent: "#5b6cff" },
  variants: { dark: { canvas: "#101827", text: "#eef5ff", accent: "#7c93ff" } },
};
const CHARCOAL_DARK_ONLY = {
  id: "charcoal",
  label: "Charcoal",
  appearance: "dark",
  colors: { canvas: "#1c1210", text: "#ffe8d9", accent: "#ff7a45" },
};

describe("index.html boot script", () => {
  const parityCases: ReadonlyArray<{
    name: string;
    storage: Record<string, string>;
    prefersDark: boolean;
  }> = [
    { name: "no stored preference on a dark OS", storage: {}, prefersDark: true },
    {
      name: "a retired theme with an explicit mode",
      storage: {
        [THEME_STORAGE_KEY]: "heurel-nightfall",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
      },
      prefersDark: false,
    },
    {
      name: "a missing theme on a dark OS",
      storage: { [THEME_STORAGE_KEY]: "removed" },
      prefersDark: true,
    },
    {
      name: "T3 Chat follows a dark OS",
      storage: { [THEME_STORAGE_KEY]: "t3-chat", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true" },
      prefersDark: true,
    },
    {
      name: "an explicit global dark mode applies to T3 Chat",
      storage: {
        [THEME_STORAGE_KEY]: "t3-chat",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false",
      },
      prefersDark: false,
    },
    {
      name: "a dual-mode custom theme follows the OS",
      storage: {
        [THEME_STORAGE_KEY]: "rosewood",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([ROSEWOOD_DUAL]),
      },
      prefersDark: true,
    },
    {
      name: "a dark-only custom theme stays dark on a light OS",
      storage: {
        [THEME_STORAGE_KEY]: "charcoal",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([CHARCOAL_DARK_ONLY]),
      },
      prefersDark: false,
    },
    {
      name: "follow-system off keeps an explicit light preference on a dark OS",
      storage: { [THEME_STORAGE_KEY]: "light", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false" },
      prefersDark: true,
    },
    {
      name: "a bare dark preference stays dark on a light OS",
      storage: { [THEME_STORAGE_KEY]: "dark" },
      prefersDark: false,
    },
  ];

  it.each(parityCases)("matches the runtime appearance: $name", ({ storage, prefersDark }) => {
    const boot = runBootScript({ storage, prefersDark });
    expect(boot.isDark).toBe(runtimeResolvedAppearance(storage, prefersDark) === "dark");
  });

  it.each([false, true])(
    "boots Daybreak with system dark = %s until a theme is chosen",
    (prefersDark) => {
      const mode = prefersDark ? "dark" : "light";
      const selected = runBootScript({
        storage: {
          [THEME_STORAGE_KEY]: "heurel-daybreak",
          [THEME_APPEARANCE_MODE_STORAGE_KEY]: mode,
        },
        prefersDark,
      });
      expect(selected.themeId).toBe("heurel-daybreak");
      expect(runBootScript({ prefersDark })).toEqual(selected);
      expect(runBootScript({ prefersDark, storageThrows: true })).toEqual(selected);
      const standard = runBootScript({ prefersDark, storage: { [THEME_STORAGE_KEY]: "system" } });
      expect(standard.themeId).toBeUndefined();
      expect(standard.isDark).toBe(prefersDark);
    },
  );

  it("moves retired Daybreak alternatives to the matching mode without losing the other half", () => {
    const storage = {
      [THEME_STORAGE_KEY]: "heurel-nightfall",
      [THEME_HALVES_STORAGE_KEY]: JSON.stringify({ light: "t3-chat", dark: "heurel-blueprint" }),
      [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
    };
    expect(runBootScript({ storage, prefersDark: true }).themeId).toBe(DEFAULT_THEME_ID);
    expect(runBootScript({ storage, prefersDark: false }).themeId).toBe("t3-chat");
    expect(
      runBootScript({ storage: { [THEME_STORAGE_KEY]: "heurel-nightfall" }, prefersDark: true })
        .themeId,
    ).toBe(DEFAULT_THEME_ID);
  });

  it("copies a look chosen before the rename, without replacing a newer choice", () => {
    const legacyKey = (key: string) => key.replace("heurel:", LEGACY_STORAGE_PREFIX);
    const storage: Record<string, string> = {
      [legacyKey(THEME_STORAGE_KEY)]: "t3-chat",
      [legacyKey(THEME_HALVES_STORAGE_KEY)]: JSON.stringify({ dark: "t3-chat" }),
      [legacyKey(THEME_APPEARANCE_MODE_STORAGE_KEY)]: "dark",
      [THEME_APPEARANCE_MODE_STORAGE_KEY]: "light",
    };
    expect(runBootScript({ storage, prefersDark: true })).toMatchObject({
      themeId: "t3-chat",
      isDark: false,
    });
    expect(storage[legacyKey(THEME_STORAGE_KEY)]).toBe("t3-chat");
    expect(storage[THEME_HALVES_STORAGE_KEY]).toBe(JSON.stringify({ dark: "t3-chat" }));
  });

  it("keeps every built-in boot splash in sync with the real palettes", () => {
    for (const theme of BUILT_IN_THEMES) {
      const storage = { [THEME_STORAGE_KEY]: theme.id };
      const prefersDark = theme.appearance === "light";
      const initial = runBootScript({ storage, prefersDark });
      expect(initial.isDark).toBe(runtimeResolvedAppearance(storage, prefersDark) === "dark");
      for (const mode of ["light", "dark"] as const) {
        const colors = getThemeColorsForMode(theme, mode);
        expect(colors).not.toBeNull();
        const boot = runBootScript({
          storage: {
            [THEME_STORAGE_KEY]: theme.id,
            [THEME_APPEARANCE_MODE_STORAGE_KEY]: mode,
          },
          prefersDark: mode === "dark",
        });
        expect(boot.themeId).toBe(theme.id);
        expect(boot.isDark).toBe(mode === "dark");
        expect(boot.bootVariables["--boot-background"]).toBe(colors!.canvas);
        expect(boot.bootVariables["--boot-foreground"]).toBe(colors!.text);
        expect(boot.bootVariables["--boot-accent"]).toBe(colors!.accent);
        expect(boot.backgroundColor).toBe(colors!.chrome);
        expect(boot.metaContent).toBe(colors!.chrome);
      }
    }
  });
});
