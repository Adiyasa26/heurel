import { describe, expect, it } from "@effect/vitest";
import type { DesktopLearnTargetWindow } from "@t3tools/contracts";

import {
  getLearnAppFingerprint,
  isLearnAppBrowserTab,
  LEARN_APP_REGISTRY,
  matchInstalledAppFingerprint,
  matchInstalledAppFingerprints,
  matchOpenWindowFingerprint,
  mergeDiscoveredLearnApps,
} from "./learnApps.ts";

function makeWindow(
  overrides: Partial<DesktopLearnTargetWindow> &
    Pick<DesktopLearnTargetWindow, "appName" | "title">,
): DesktopLearnTargetWindow {
  return {
    id: overrides.id ?? "hwnd:100",
    appName: overrides.appName,
    title: overrides.title,
    platform: overrides.platform ?? "windows",
    ...(overrides.processId === undefined ? {} : { processId: overrides.processId }),
    ...(overrides.iconDataUrl === undefined ? {} : { iconDataUrl: overrides.iconDataUrl }),
    ...(overrides.bounds === undefined ? {} : { bounds: overrides.bounds }),
  };
}

describe("LEARN_APP_REGISTRY", () => {
  it("contains unique canonical appIds across all learning domains", () => {
    expect(LEARN_APP_REGISTRY.length).toBeGreaterThanOrEqual(40);
    const ids = LEARN_APP_REGISTRY.map((entry) => entry.appId);
    expect(new Set(ids).size).toBe(ids.length);

    const categories = new Set(LEARN_APP_REGISTRY.map((entry) => entry.category));
    expect(categories).toEqual(
      new Set(["code", "office", "3d", "design", "media", "knowledge", "math"]),
    );
  });

  it("looks up known apps by canonical appId and returns undefined for unknown ones", () => {
    expect(getLearnAppFingerprint("excel")?.displayName).toBe("Microsoft Excel");
    expect(getLearnAppFingerprint("blender")?.starterId).toBe("transform-3d");
    expect(getLearnAppFingerprint("figma")?.starterId).toBe("layout-grid");
    expect(getLearnAppFingerprint("unknown-payroll-tool")).toBeUndefined();
  });
});

describe("matchInstalledAppFingerprint", () => {
  it("matches Windows Uninstall DisplayName entries across domains", () => {
    expect(
      matchInstalledAppFingerprint({ displayName: "Microsoft Visual Studio Code (User)" })?.appId,
    ).toBe("vscode");
    expect(matchInstalledAppFingerprint({ displayName: "Blender 4.2.1" })?.appId).toBe("blender");
    expect(matchInstalledAppFingerprint({ displayName: "Adobe Photoshop 2025" })?.appId).toBe(
      "photoshop",
    );
    expect(
      matchInstalledAppFingerprint({ displayName: "JetBrains PyCharm Community Edition 2024.3" })
        ?.appId,
    ).toBe("pycharm");
    expect(matchInstalledAppFingerprint({ displayName: "MATLAB R2024b" })?.appId).toBe("matlab");
    expect(matchInstalledAppFingerprint({ displayName: "pgAdmin 4 v8.12" })?.appId).toBe("pgadmin");
    expect(matchInstalledAppFingerprint({ displayName: "SketchUp 2024" })?.appId).toBe("sketchup");
    expect(matchInstalledAppFingerprint({ displayName: "Affinity Designer 2" })?.appId).toBe(
      "affinity-designer",
    );
    expect(matchInstalledAppFingerprint({ displayName: "Affinity Photo 2" })?.appId).toBe(
      "affinity-photo",
    );
  });

  it("matches macOS bundle identifiers and app names", () => {
    expect(
      matchInstalledAppFingerprint({
        bundleId: "com.microsoft.Excel",
        appName: "Microsoft Excel",
      })?.appId,
    ).toBe("excel");
    expect(
      matchInstalledAppFingerprint({
        bundleId: "com.bohemiancoding.sketch3",
        appName: "Sketch",
      })?.appId,
    ).toBe("sketch");
    expect(
      matchInstalledAppFingerprint({
        bundleId: "com.apple.iWork.Numbers",
        appName: "Numbers",
      })?.appId,
    ).toBe("numbers");
    expect(
      matchInstalledAppFingerprint({
        bundleId: "com.jetbrains.intellij.ce",
        appName: "IntelliJ IDEA CE",
      })?.appId,
    ).toBe("intellij-idea");
    expect(matchInstalledAppFingerprint({ appName: "Blender.app" })?.appId).toBe("blender");
  });

  it("rejects unknown software and avoids partial-word false positives", () => {
    expect(matchInstalledAppFingerprint({ displayName: "SecretPayrollAgent 4.1" })).toBeUndefined();
    expect(matchInstalledAppFingerprint({ displayName: "Blenderizer Pro" })).toBeUndefined();
    expect(
      matchInstalledAppFingerprint({ displayName: "Secret Plugin for Blender" }),
    ).toBeUndefined();
    expect(matchInstalledAppFingerprint({ displayName: "1Password" })).toBeUndefined();
    expect(
      matchInstalledAppFingerprint({
        bundleId: "com.acme.SecretPayroll",
        appName: "SecretPayroll",
      }),
    ).toBeUndefined();
  });
});

describe("installed app matching precision", () => {
  it("never matches macOS app names against Windows Uninstall display names", () => {
    for (const displayName of [
      "Live Update",
      "Live Captions",
      "Code::Blocks",
      "Fusion 13",
      "Resolve Conflicts Tool",
    ]) {
      expect(matchInstalledAppFingerprint({ displayName, os: "windows" })).toBeUndefined();
      expect(matchInstalledAppFingerprint({ displayName })).toBeUndefined();
    }
  });

  it("requires exact equality for short or generic single-word macOS names", () => {
    expect(matchInstalledAppFingerprint({ appName: "Live", os: "macos" })?.appId).toBe(
      "ableton-live",
    );
    expect(matchInstalledAppFingerprint({ appName: "Code", os: "macos" })?.appId).toBe("vscode");
    for (const appName of ["Live Captions", "Code::Blocks", "Fusion 13", "Resolve Helper"]) {
      expect(matchInstalledAppFingerprint({ appName, os: "macos" })).toBeUndefined();
    }
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "Live Captions", title: "Live captions", platform: "macos" }),
      ),
    ).toBeUndefined();
  });

  it("still accepts version, architecture, and edition suffixes on single-word Windows names", () => {
    expect(
      matchInstalledAppFingerprint({ displayName: "Cursor (User)", os: "windows" })?.appId,
    ).toBe("cursor");
    expect(
      matchInstalledAppFingerprint({ displayName: "Postman x64 11.2.0", os: "windows" })?.appId,
    ).toBe("postman");
    expect(
      matchInstalledAppFingerprint({ displayName: "GeoGebra Classic 6", os: "windows" })?.appId,
    ).toBe("geogebra");
    expect(
      matchInstalledAppFingerprint({ displayName: "Linear Algebra Toolkit", os: "windows" }),
    ).toBeUndefined();
  });

  it("discovers Excel, Word, and PowerPoint from one Windows Microsoft 365 or Office suite entry", () => {
    const suiteIds = (displayName: string) =>
      matchInstalledAppFingerprints({ displayName, os: "windows" }).map((app) => app.appId);
    for (const displayName of [
      "Microsoft 365 Apps for enterprise - en-us",
      "Microsoft 365 - en-us",
      "Microsoft Office Professional Plus 2019 - en-us",
      "Microsoft Office Home and Business 2021 - en-us",
    ]) {
      expect(suiteIds(displayName)).toEqual(["excel", "word", "powerpoint"]);
    }
    expect(suiteIds("Microsoft Excel")).toEqual(["excel"]);
    expect(suiteIds("Microsoft Office Click-to-Run Extensibility Component")).toEqual([]);
    expect(
      matchInstalledAppFingerprints({ displayName: "Microsoft 365 Apps", os: "macos" }),
    ).toEqual([]);

    const merged = mergeDiscoveredLearnApps({
      installed: [
        {
          displayName: "Microsoft 365 Apps for enterprise - en-us",
          version: "16.0.17928.20114",
          os: "windows",
        },
      ],
      openWindows: [],
    });
    expect(merged.map((app) => [app.appId, app.installed, app.version])).toEqual([
      ["excel", true, "16.0.17928.20114"],
      ["powerpoint", true, "16.0.17928.20114"],
      ["word", true, "16.0.17928.20114"],
    ]);
  });
});

describe("matchOpenWindowFingerprint", () => {
  it("matches native desktop application windows", () => {
    expect(
      matchOpenWindowFingerprint(makeWindow({ appName: "EXCEL", title: "Sheet1 - Excel" }))?.appId,
    ).toBe("excel");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "Code.exe", title: "learnApps.ts - t3code - Visual Studio Code" }),
      )?.appId,
    ).toBe("vscode");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "soffice.bin", title: "Budget.xlsx - LibreOffice Calc" }),
      )?.appId,
    ).toBe("libreoffice-calc");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "soffice.bin", title: "Essay.docx - LibreOffice Writer" }),
      )?.appId,
    ).toBe("libreoffice-writer");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "Designer", title: "Icons.afdesign - Affinity Designer 2" }),
      )?.appId,
    ).toBe("affinity-designer");
  });

  it("matches known web apps inside Chrome, Edge, Firefox, Arc, and Safari windows", () => {
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "chrome", title: "Portfolio — Figma - Google Chrome" }),
      )?.appId,
    ).toBe("figma");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({
          appName: "msedge",
          title: "Q3 Budget - Google Sheets and 5 more pages - Work - Microsoft\u200b Edge",
        }),
      )?.appId,
    ).toBe("google-sheets");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "firefox", title: "analysis.ipynb - JupyterLab — Mozilla Firefox" }),
      )?.appId,
    ).toBe("jupyterlab");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "Arc", title: "(2) Roadmap – Notion", platform: "macos" }),
      )?.appId,
    ).toBe("notion");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "Safari", title: "Desmos | Graphing Calculator", platform: "macos" }),
      )?.appId,
    ).toBe("desmos");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "chrome", title: "GeoGebra Classic - Google Chrome" }),
      )?.appId,
    ).toBe("geogebra");
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "chrome", title: "Poster Draft - Canva - Google Chrome" }),
      )?.appId,
    ).toBe("canva");
  });

  it("never matches unrelated browser tabs or unknown desktop windows", () => {
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "chrome", title: "Confidential Tax Return - Google Chrome" }),
      ),
    ).toBeUndefined();
    expect(
      matchOpenWindowFingerprint(
        makeWindow({
          appName: "chrome",
          title: "Figma vs Sketch comparison - Reddit - Google Chrome",
        }),
      ),
    ).toBeUndefined();
    expect(
      matchOpenWindowFingerprint(
        makeWindow({
          appName: "chrome",
          title: "How to avoid linear regression mistakes - Medium - Google Chrome",
        }),
      ),
    ).toBeUndefined();
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "chrome", title: "Learn Excel fast - YouTube - Google Chrome" }),
      ),
    ).toBeUndefined();
    expect(
      matchOpenWindowFingerprint(
        makeWindow({ appName: "SecretPayrollAgent", title: "2026 Payroll" }),
      ),
    ).toBeUndefined();
    expect(
      matchOpenWindowFingerprint(makeWindow({ appName: "Photo", title: "Family Vacation.jpg" })),
    ).toBeUndefined();
  });
});

describe("isLearnAppBrowserTab", () => {
  it("matches a browser tab running the course app, and only browser tabs", () => {
    const tab = { appName: "chrome", title: "Untitled – Figma - Google Chrome" };
    expect(isLearnAppBrowserTab("Figma", tab)).toBe(true);
    expect(isLearnAppBrowserTab("figma", { ...tab, appName: "msedge" })).toBe(true);
    expect(isLearnAppBrowserTab("Blender", tab)).toBe(false);
    expect(
      isLearnAppBrowserTab("Figma", { appName: "chrome", title: "Inbox - Google Chrome" }),
    ).toBe(false);
    expect(isLearnAppBrowserTab("Figma", { appName: "Figma", title: "Untitled – Figma" })).toBe(
      false,
    );
  });
});

describe("mergeDiscoveredLearnApps", () => {
  it("deduplicates by appId, merges version + window metadata, excludes unknowns, and sorts open first", () => {
    const result = mergeDiscoveredLearnApps({
      installed: [
        { displayName: "Blender 4.2.1", version: "4.2.1" },
        { displayName: "Blender 4.2.1" },
        { displayName: "Microsoft Excel", version: " 16.0.18025 " },
        { displayName: "SecretPayrollAgent 4.1", version: "4.1.0" },
      ],
      openWindows: [
        makeWindow({
          id: "hwnd:10",
          appName: "EXCEL",
          title: "Sheet1 - Excel",
          processId: 4201,
          iconDataUrl: "data:image/png;base64,excel",
        }),
        makeWindow({
          id: "hwnd:11",
          appName: "EXCEL",
          title: "Sheet2 - Excel",
          processId: 4201,
        }),
        makeWindow({
          id: "hwnd:20",
          appName: "chrome",
          title: "Portfolio — Figma - Google Chrome",
          processId: 5100,
        }),
        makeWindow({
          id: "hwnd:30",
          appName: "chrome",
          title: "Confidential Tax Return - Google Chrome",
          processId: 5100,
        }),
        makeWindow({
          id: "hwnd:40",
          appName: "SecretPayrollAgent",
          title: "Payroll",
          processId: 6000,
        }),
      ],
    });

    expect(result).toEqual([
      {
        appId: "excel",
        displayName: "Microsoft Excel",
        surface: "desktop-app",
        installed: true,
        open: true,
        version: "16.0.18025",
        windowId: "hwnd:10",
        windowTitle: "Sheet1 - Excel",
        appName: "EXCEL",
        processId: 4201,
        iconDataUrl: "data:image/png;base64,excel",
      },
      {
        appId: "figma",
        displayName: "Figma",
        surface: "desktop-app",
        installed: false,
        open: true,
        windowId: "hwnd:20",
        windowTitle: "Portfolio — Figma - Google Chrome",
        appName: "chrome",
        processId: 5100,
      },
      {
        appId: "blender",
        displayName: "Blender",
        surface: "desktop-app",
        installed: true,
        open: false,
        version: "4.2.1",
      },
    ]);
  });

  it("extracts version from DisplayName when DisplayVersion is missing", () => {
    const result = mergeDiscoveredLearnApps({
      installed: [{ displayName: "Adobe Photoshop 2025" }],
      openWindows: [],
    });

    expect(result).toEqual([
      {
        appId: "photoshop",
        displayName: "Adobe Photoshop",
        surface: "desktop-app",
        installed: true,
        open: false,
        version: "2025",
      },
    ]);
  });
});
