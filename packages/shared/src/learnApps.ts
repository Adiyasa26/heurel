import type {
  DesktopLearnTargetWindow,
  LearnDiscoveredApp,
  LearnTargetSurface,
} from "@t3tools/contracts";

/** Domain category for a learnable application in {@link LEARN_APP_REGISTRY}. */
export type LearnAppCategory = "code" | "office" | "3d" | "design" | "media" | "knowledge" | "math";

/** Optional interactive starter challenge associated with an app's domain. */
export type LearnAppStarterId =
  | "budget-grid"
  | "layout-grid"
  | "transform-3d"
  | "sql-basics"
  | "slope";

/** Data-only fingerprint used to recognize one known learnable app across OS records and windows. */
export interface LearnAppFingerprint {
  /** Canonical slug identifying the application (for example `"excel"`, `"blender"`). */
  readonly appId: string;
  /** Human-readable application name surfaced to the learner. */
  readonly displayName: string;
  /** Surface where the app's skill is practiced. */
  readonly surface: LearnTargetSurface;
  /** Broad skill domain for grouping and starter selection. */
  readonly category: LearnAppCategory;
  /** Normalized alias tokens accepted when matching desktop app names. */
  readonly aliases: readonly string[];
  /** Normalized prefixes matched against Windows Uninstall `DisplayName` values. */
  readonly winDisplayNames: readonly string[];
  /** Normalized executable base names (without `.exe`) matched against Windows processes. */
  readonly winProcessNames: readonly string[];
  /** macOS `CFBundleIdentifier` values matched against `Info.plist`. */
  readonly macBundleIds: readonly string[];
  /** macOS bundle / application names matched against `Info.plist` and window owners. */
  readonly macAppNames: readonly string[];
  /** Normalized tab-title markers matched only inside recognized browser windows. */
  readonly webTitlePatterns: readonly string[];
  /** Optional starter challenge identifier for beginners picking this app. */
  readonly starterId?: LearnAppStarterId | undefined;
}

/** One raw installed application record read from the OS before fingerprint filtering. */
export interface InstalledAppRecord {
  /** Display name from Windows Uninstall or macOS `CFBundleDisplayName`. */
  readonly displayName?: string | undefined;
  /** macOS `CFBundleIdentifier` when read from an `.app` bundle. */
  readonly bundleId?: string | undefined;
  /** Bundle or executable name without path. */
  readonly appName?: string | undefined;
  /** Version string from `DisplayVersion` or `CFBundleShortVersionString`. */
  readonly version?: string | undefined;
  /**
   * Where the record was read. macOS app names are only matched on `"macos"` records (or legacy
   * records carrying `bundleId` / `appName`), never on Windows Uninstall `DisplayName` values.
   */
  readonly os?: "windows" | "macos" | undefined;
}

/** Input to {@link mergeDiscoveredLearnApps}: OS installed records and currently open windows. */
export interface MergeDiscoveredLearnAppsInput {
  /** Raw installed records; unknown entries are strictly filtered out. */
  readonly installed: readonly InstalledAppRecord[];
  /** Currently open desktop windows; unknown windows are strictly filtered out. */
  readonly openWindows: readonly DesktopLearnTargetWindow[];
}

/** Known learnable applications across coding, office, 3D/CAD, design, media, knowledge, and math. */
export const LEARN_APP_REGISTRY: readonly LearnAppFingerprint[] = [
  // Coding ("code")
  {
    appId: "vscode",
    displayName: "VS Code",
    surface: "code",
    category: "code",
    aliases: ["vscode", "vs code", "visual studio code"],
    winDisplayNames: ["microsoft visual studio code", "visual studio code"],
    winProcessNames: ["code", "code - insiders"],
    macBundleIds: ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders"],
    macAppNames: ["Visual Studio Code", "Visual Studio Code - Insiders", "Code"],
    webTitlePatterns: ["visual studio code"],
  },
  {
    appId: "cursor",
    displayName: "Cursor",
    surface: "code",
    category: "code",
    aliases: ["cursor"],
    winDisplayNames: ["cursor"],
    winProcessNames: ["cursor"],
    macBundleIds: ["com.todesktop.230313mzl4w4u92"],
    macAppNames: ["Cursor"],
    webTitlePatterns: [],
  },
  {
    appId: "windsurf",
    displayName: "Windsurf",
    surface: "code",
    category: "code",
    aliases: ["windsurf"],
    winDisplayNames: ["windsurf"],
    winProcessNames: ["windsurf"],
    macBundleIds: ["com.exafunction.windsurf"],
    macAppNames: ["Windsurf"],
    webTitlePatterns: [],
  },
  {
    appId: "intellij-idea",
    displayName: "IntelliJ IDEA",
    surface: "code",
    category: "code",
    aliases: ["intellij idea", "intellij"],
    winDisplayNames: ["intellij idea", "jetbrains intellij idea"],
    winProcessNames: ["idea64", "idea"],
    macBundleIds: ["com.jetbrains.intellij", "com.jetbrains.intellij.ce"],
    macAppNames: ["IntelliJ IDEA", "IntelliJ IDEA CE", "IntelliJ IDEA Ultimate"],
    webTitlePatterns: [],
  },
  {
    appId: "webstorm",
    displayName: "WebStorm",
    surface: "code",
    category: "code",
    aliases: ["webstorm"],
    winDisplayNames: ["webstorm", "jetbrains webstorm"],
    winProcessNames: ["webstorm64", "webstorm"],
    macBundleIds: ["com.jetbrains.WebStorm"],
    macAppNames: ["WebStorm"],
    webTitlePatterns: [],
  },
  {
    appId: "pycharm",
    displayName: "PyCharm",
    surface: "code",
    category: "code",
    aliases: ["pycharm"],
    winDisplayNames: ["pycharm", "jetbrains pycharm"],
    winProcessNames: ["pycharm64", "pycharm"],
    macBundleIds: ["com.jetbrains.pycharm", "com.jetbrains.pycharm.ce"],
    macAppNames: ["PyCharm", "PyCharm CE", "PyCharm Professional"],
    webTitlePatterns: [],
  },
  {
    appId: "xcode",
    displayName: "Xcode",
    surface: "code",
    category: "code",
    aliases: ["xcode"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: ["com.apple.dt.Xcode"],
    macAppNames: ["Xcode"],
    webTitlePatterns: [],
  },
  {
    appId: "android-studio",
    displayName: "Android Studio",
    surface: "code",
    category: "code",
    aliases: ["android studio"],
    winDisplayNames: ["android studio"],
    winProcessNames: ["studio64", "studio"],
    macBundleIds: ["com.google.android.studio"],
    macAppNames: ["Android Studio"],
    webTitlePatterns: [],
  },
  {
    appId: "terminal",
    displayName: "Terminal / Neovim",
    surface: "code",
    category: "code",
    aliases: [
      "terminal",
      "windows terminal",
      "iterm",
      "iterm2",
      "ghostty",
      "wezterm",
      "alacritty",
      "kitty",
      "neovim",
      "neovide",
    ],
    winDisplayNames: ["windows terminal", "wezterm", "alacritty", "neovim", "neovide"],
    winProcessNames: [
      "windowsterminal",
      "wt",
      "wezterm-gui",
      "alacritty",
      "kitty",
      "ghostty",
      "neovide",
      "nvim",
    ],
    macBundleIds: [
      "com.apple.Terminal",
      "com.googlecode.iterm2",
      "com.mitchellh.ghostty",
      "com.github.wez.wezterm",
      "org.alacritty",
      "net.kovidgoyal.kitty",
      "com.neovide.neovide",
    ],
    macAppNames: [
      "Terminal",
      "iTerm",
      "iTerm2",
      "Ghostty",
      "WezTerm",
      "Alacritty",
      "kitty",
      "Neovide",
    ],
    webTitlePatterns: [],
  },
  {
    appId: "warp",
    displayName: "Warp",
    surface: "code",
    category: "code",
    aliases: ["warp"],
    winDisplayNames: ["warp"],
    winProcessNames: ["warp"],
    macBundleIds: ["dev.warp.Warp-Stable", "dev.warp.Warp-Preview"],
    macAppNames: ["Warp"],
    webTitlePatterns: [],
  },
  {
    appId: "docker-desktop",
    displayName: "Docker Desktop",
    surface: "code",
    category: "code",
    aliases: ["docker desktop", "docker"],
    winDisplayNames: ["docker desktop"],
    winProcessNames: ["docker desktop"],
    macBundleIds: ["com.docker.docker"],
    macAppNames: ["Docker", "Docker Desktop"],
    webTitlePatterns: [],
  },
  {
    appId: "postman",
    displayName: "Postman",
    surface: "code",
    category: "code",
    aliases: ["postman"],
    winDisplayNames: ["postman"],
    winProcessNames: ["postman"],
    macBundleIds: ["com.postmanlabs.mac"],
    macAppNames: ["Postman"],
    webTitlePatterns: ["postman"],
  },
  {
    appId: "tableplus",
    displayName: "TablePlus",
    surface: "code",
    category: "code",
    aliases: ["tableplus"],
    winDisplayNames: ["tableplus"],
    winProcessNames: ["tableplus"],
    macBundleIds: ["com.tinyapp.TablePlus", "com.tinyapp.TablePlus-setapp"],
    macAppNames: ["TablePlus"],
    webTitlePatterns: [],
    starterId: "sql-basics",
  },
  {
    appId: "pgadmin",
    displayName: "pgAdmin",
    surface: "code",
    category: "code",
    aliases: ["pgadmin", "pgadmin 4"],
    winDisplayNames: ["pgadmin"],
    winProcessNames: ["pgadmin4"],
    macBundleIds: ["org.pgadmin.pgadmin4"],
    macAppNames: ["pgAdmin 4", "pgAdmin"],
    webTitlePatterns: ["pgadmin 4", "pgadmin"],
    starterId: "sql-basics",
  },
  {
    appId: "github-desktop",
    displayName: "GitHub Desktop",
    surface: "code",
    category: "code",
    aliases: ["github desktop"],
    winDisplayNames: ["github desktop"],
    winProcessNames: ["githubdesktop"],
    macBundleIds: ["com.github.GitHubClient"],
    macAppNames: ["GitHub Desktop"],
    webTitlePatterns: [],
  },

  // Spreadsheets & Office ("desktop-app" / "web-app")
  {
    appId: "excel",
    displayName: "Microsoft Excel",
    surface: "desktop-app",
    category: "office",
    aliases: ["excel", "microsoft excel"],
    winDisplayNames: ["microsoft excel", "microsoft office excel"],
    winProcessNames: ["excel"],
    macBundleIds: ["com.microsoft.Excel"],
    macAppNames: ["Microsoft Excel", "Excel"],
    webTitlePatterns: ["microsoft excel", "excel"],
    starterId: "budget-grid",
  },
  {
    appId: "word",
    displayName: "Microsoft Word",
    surface: "desktop-app",
    category: "office",
    aliases: ["microsoft word"],
    winDisplayNames: ["microsoft word", "microsoft office word"],
    winProcessNames: ["winword"],
    macBundleIds: ["com.microsoft.Word"],
    macAppNames: ["Microsoft Word"],
    webTitlePatterns: ["microsoft word"],
  },
  {
    appId: "powerpoint",
    displayName: "Microsoft PowerPoint",
    surface: "desktop-app",
    category: "office",
    aliases: ["powerpoint", "microsoft powerpoint"],
    winDisplayNames: ["microsoft powerpoint", "microsoft office powerpoint"],
    winProcessNames: ["powerpnt"],
    macBundleIds: ["com.microsoft.Powerpoint"],
    macAppNames: ["Microsoft PowerPoint", "PowerPoint"],
    webTitlePatterns: ["microsoft powerpoint"],
  },
  {
    appId: "libreoffice-calc",
    displayName: "LibreOffice Calc",
    surface: "desktop-app",
    category: "office",
    aliases: ["libreoffice calc"],
    winDisplayNames: ["libreoffice calc"],
    winProcessNames: ["scalc"],
    macBundleIds: [],
    macAppNames: ["LibreOffice Calc"],
    webTitlePatterns: [],
    starterId: "budget-grid",
  },
  {
    appId: "libreoffice-writer",
    displayName: "LibreOffice Writer",
    surface: "desktop-app",
    category: "office",
    aliases: ["libreoffice writer"],
    winDisplayNames: ["libreoffice writer"],
    winProcessNames: ["swriter"],
    macBundleIds: [],
    macAppNames: ["LibreOffice Writer"],
    webTitlePatterns: [],
  },
  {
    appId: "numbers",
    displayName: "Apple Numbers",
    surface: "desktop-app",
    category: "office",
    aliases: ["apple numbers", "numbers"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: ["com.apple.iWork.Numbers"],
    macAppNames: ["Numbers"],
    webTitlePatterns: [],
    starterId: "budget-grid",
  },
  {
    appId: "google-sheets",
    displayName: "Google Sheets",
    surface: "web-app",
    category: "office",
    aliases: ["google sheets"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: [],
    macAppNames: [],
    webTitlePatterns: ["google sheets"],
    starterId: "budget-grid",
  },
  {
    appId: "google-docs",
    displayName: "Google Docs",
    surface: "web-app",
    category: "office",
    aliases: ["google docs"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: [],
    macAppNames: [],
    webTitlePatterns: ["google docs"],
  },
  {
    appId: "airtable",
    displayName: "Airtable",
    surface: "web-app",
    category: "office",
    aliases: ["airtable"],
    winDisplayNames: ["airtable"],
    winProcessNames: ["airtable"],
    macBundleIds: ["com.airtable.airtable"],
    macAppNames: ["Airtable"],
    webTitlePatterns: ["airtable"],
    starterId: "budget-grid",
  },

  // 3D / CAD ("desktop-app")
  {
    appId: "blender",
    displayName: "Blender",
    surface: "desktop-app",
    category: "3d",
    aliases: ["blender"],
    winDisplayNames: ["blender"],
    winProcessNames: ["blender"],
    macBundleIds: ["org.blenderfoundation.blender"],
    macAppNames: ["Blender"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "unity",
    displayName: "Unity",
    surface: "desktop-app",
    category: "3d",
    aliases: ["unity", "unity editor", "unity hub"],
    winDisplayNames: ["unity", "unity hub"],
    winProcessNames: ["unity", "unity hub"],
    macBundleIds: ["com.unity3d.UnityEditor5.x", "com.unity3d.unityhub"],
    macAppNames: ["Unity", "Unity Hub"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "unreal-engine",
    displayName: "Unreal Engine",
    surface: "desktop-app",
    category: "3d",
    aliases: ["unreal engine", "unreal editor"],
    winDisplayNames: ["unreal engine", "unreal editor"],
    winProcessNames: ["unrealeditor", "ue4editor"],
    macBundleIds: ["com.epicgames.UnrealEditor"],
    macAppNames: ["UnrealEditor", "Unreal Engine"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "godot",
    displayName: "Godot",
    surface: "desktop-app",
    category: "3d",
    aliases: ["godot", "godot engine"],
    winDisplayNames: ["godot", "godot engine"],
    winProcessNames: ["godot", "godot_v4", "godot_v3"],
    macBundleIds: ["org.godotengine.godot"],
    macAppNames: ["Godot"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "fusion-360",
    displayName: "Autodesk Fusion",
    surface: "desktop-app",
    category: "3d",
    aliases: ["autodesk fusion", "fusion 360", "autodesk fusion 360"],
    winDisplayNames: ["autodesk fusion", "autodesk fusion 360", "fusion 360"],
    winProcessNames: ["fusion360"],
    macBundleIds: ["com.autodesk.fusion360", "com.autodesk.mas.fusion360"],
    macAppNames: ["Autodesk Fusion", "Autodesk Fusion 360", "Fusion"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "rhino",
    displayName: "Rhino",
    surface: "desktop-app",
    category: "3d",
    aliases: ["rhino", "rhinoceros"],
    winDisplayNames: ["rhino", "rhinoceros"],
    winProcessNames: ["rhino"],
    macBundleIds: ["com.mcneel.rhinoceros", "com.mcneel.rhinoceros.8", "com.mcneel.rhinoceros.7"],
    macAppNames: ["Rhino", "Rhinoceros"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },
  {
    appId: "sketchup",
    displayName: "SketchUp",
    surface: "desktop-app",
    category: "3d",
    aliases: ["sketchup"],
    winDisplayNames: ["sketchup", "trimble sketchup"],
    winProcessNames: ["sketchup"],
    macBundleIds: ["com.sketchup.SketchUp"],
    macAppNames: ["SketchUp"],
    webTitlePatterns: ["sketchup"],
    starterId: "transform-3d",
  },
  {
    appId: "cinema-4d",
    displayName: "Cinema 4D",
    surface: "desktop-app",
    category: "3d",
    aliases: ["cinema 4d"],
    winDisplayNames: ["cinema 4d", "maxon cinema 4d"],
    winProcessNames: ["cinema 4d"],
    macBundleIds: ["net.maxon.cinema4d"],
    macAppNames: ["Cinema 4D"],
    webTitlePatterns: [],
    starterId: "transform-3d",
  },

  // Design ("desktop-app" / "web-app")
  {
    appId: "figma",
    displayName: "Figma",
    surface: "desktop-app",
    category: "design",
    aliases: ["figma", "figjam"],
    winDisplayNames: ["figma"],
    winProcessNames: ["figma"],
    macBundleIds: ["com.figma.Desktop"],
    macAppNames: ["Figma"],
    webTitlePatterns: ["figma", "figjam"],
    starterId: "layout-grid",
  },
  {
    appId: "photoshop",
    displayName: "Adobe Photoshop",
    surface: "desktop-app",
    category: "design",
    aliases: ["photoshop", "adobe photoshop"],
    winDisplayNames: ["adobe photoshop"],
    winProcessNames: ["photoshop"],
    macBundleIds: ["com.adobe.Photoshop"],
    macAppNames: ["Adobe Photoshop", "Photoshop"],
    webTitlePatterns: ["adobe photoshop"],
    starterId: "layout-grid",
  },
  {
    appId: "illustrator",
    displayName: "Adobe Illustrator",
    surface: "desktop-app",
    category: "design",
    aliases: ["illustrator", "adobe illustrator"],
    winDisplayNames: ["adobe illustrator"],
    winProcessNames: ["illustrator"],
    macBundleIds: ["com.adobe.illustrator"],
    macAppNames: ["Adobe Illustrator", "Illustrator"],
    webTitlePatterns: [],
    starterId: "layout-grid",
  },
  {
    appId: "canva",
    displayName: "Canva",
    surface: "web-app",
    category: "design",
    aliases: ["canva"],
    winDisplayNames: ["canva"],
    winProcessNames: ["canva"],
    macBundleIds: ["com.canva.CanvaDesktop"],
    macAppNames: ["Canva"],
    webTitlePatterns: ["canva"],
    starterId: "layout-grid",
  },
  {
    appId: "sketch",
    displayName: "Sketch",
    surface: "desktop-app",
    category: "design",
    aliases: ["sketch"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: ["com.bohemiancoding.sketch3"],
    macAppNames: ["Sketch"],
    webTitlePatterns: [],
    starterId: "layout-grid",
  },
  {
    appId: "affinity-designer",
    displayName: "Affinity Designer",
    surface: "desktop-app",
    category: "design",
    aliases: ["affinity designer", "affinity designer 2"],
    winDisplayNames: ["affinity designer"],
    winProcessNames: ["affinity designer", "affinity designer 2"],
    macBundleIds: ["com.seriflabs.affinitydesigner", "com.seriflabs.affinitydesigner2"],
    macAppNames: ["Affinity Designer", "Affinity Designer 2"],
    webTitlePatterns: [],
    starterId: "layout-grid",
  },
  {
    appId: "affinity-photo",
    displayName: "Affinity Photo",
    surface: "desktop-app",
    category: "design",
    aliases: ["affinity photo", "affinity photo 2"],
    winDisplayNames: ["affinity photo"],
    winProcessNames: ["affinity photo", "affinity photo 2"],
    macBundleIds: ["com.seriflabs.affinityphoto", "com.seriflabs.affinityphoto2"],
    macAppNames: ["Affinity Photo", "Affinity Photo 2"],
    webTitlePatterns: [],
  },
  {
    appId: "inkscape",
    displayName: "Inkscape",
    surface: "desktop-app",
    category: "design",
    aliases: ["inkscape"],
    winDisplayNames: ["inkscape"],
    winProcessNames: ["inkscape"],
    macBundleIds: ["org.inkscape.Inkscape"],
    macAppNames: ["Inkscape"],
    webTitlePatterns: [],
    starterId: "layout-grid",
  },
  {
    appId: "gimp",
    displayName: "GIMP",
    surface: "desktop-app",
    category: "design",
    aliases: ["gimp", "gnu image manipulation program"],
    winDisplayNames: ["gimp"],
    winProcessNames: ["gimp", "gimp-2.10", "gimp-3.0"],
    macBundleIds: ["org.gimp.gimp-2.10", "org.gimp.gimp-3.0", "org.gimp.gimp"],
    macAppNames: ["GIMP"],
    webTitlePatterns: [],
  },

  // Video / Audio ("desktop-app")
  {
    appId: "after-effects",
    displayName: "Adobe After Effects",
    surface: "desktop-app",
    category: "media",
    aliases: ["after effects", "adobe after effects"],
    winDisplayNames: ["adobe after effects"],
    winProcessNames: ["afterfx"],
    macBundleIds: ["com.adobe.AfterEffects"],
    macAppNames: ["Adobe After Effects", "After Effects"],
    webTitlePatterns: [],
  },
  {
    appId: "premiere-pro",
    displayName: "Adobe Premiere Pro",
    surface: "desktop-app",
    category: "media",
    aliases: ["premiere pro", "adobe premiere pro"],
    winDisplayNames: ["adobe premiere pro"],
    winProcessNames: ["adobe premiere pro"],
    macBundleIds: ["com.adobe.PremierePro", "com.adobe.PremierePro.24", "com.adobe.PremierePro.25"],
    macAppNames: ["Adobe Premiere Pro", "Premiere Pro"],
    webTitlePatterns: [],
  },
  {
    appId: "davinci-resolve",
    displayName: "DaVinci Resolve",
    surface: "desktop-app",
    category: "media",
    aliases: ["davinci resolve", "davinci resolve studio"],
    winDisplayNames: ["davinci resolve"],
    winProcessNames: ["resolve"],
    macBundleIds: [
      "com.blackmagic-design.DaVinciResolve",
      "com.blackmagic-design.DaVinciResolveLite",
    ],
    macAppNames: ["DaVinci Resolve", "Resolve"],
    webTitlePatterns: [],
  },
  {
    appId: "final-cut-pro",
    displayName: "Final Cut Pro",
    surface: "desktop-app",
    category: "media",
    aliases: ["final cut pro"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: ["com.apple.FinalCut", "com.apple.FinalCutTrial"],
    macAppNames: ["Final Cut Pro"],
    webTitlePatterns: [],
  },
  {
    appId: "capcut",
    displayName: "CapCut",
    surface: "desktop-app",
    category: "media",
    aliases: ["capcut"],
    winDisplayNames: ["capcut"],
    winProcessNames: ["capcut"],
    macBundleIds: ["com.lemon.lvoverseas"],
    macAppNames: ["CapCut"],
    webTitlePatterns: ["capcut"],
  },
  {
    appId: "obs-studio",
    displayName: "OBS Studio",
    surface: "desktop-app",
    category: "media",
    aliases: ["obs studio", "obs"],
    winDisplayNames: ["obs studio"],
    winProcessNames: ["obs64", "obs32", "obs"],
    macBundleIds: ["com.obsproject.obs-studio"],
    macAppNames: ["OBS", "OBS Studio"],
    webTitlePatterns: [],
  },
  {
    appId: "ableton-live",
    displayName: "Ableton Live",
    surface: "desktop-app",
    category: "media",
    aliases: ["ableton live"],
    winDisplayNames: ["ableton live"],
    winProcessNames: ["ableton live"],
    macBundleIds: ["com.ableton.live"],
    macAppNames: ["Ableton Live", "Live"],
    webTitlePatterns: [],
  },
  {
    appId: "logic-pro",
    displayName: "Logic Pro",
    surface: "desktop-app",
    category: "media",
    aliases: ["logic pro", "logic pro x"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: ["com.apple.logic10"],
    macAppNames: ["Logic Pro", "Logic Pro X"],
    webTitlePatterns: [],
  },
  {
    appId: "fl-studio",
    displayName: "FL Studio",
    surface: "desktop-app",
    category: "media",
    aliases: ["fl studio"],
    winDisplayNames: ["fl studio", "image-line fl studio"],
    winProcessNames: ["fl64", "fl"],
    macBundleIds: ["com.image-line.flstudio"],
    macAppNames: ["FL Studio"],
    webTitlePatterns: [],
  },

  // Productivity / Math / Data ("desktop-app" / "web-app")
  {
    appId: "notion",
    displayName: "Notion",
    surface: "desktop-app",
    category: "knowledge",
    aliases: ["notion"],
    winDisplayNames: ["notion"],
    winProcessNames: ["notion"],
    macBundleIds: ["notion.id"],
    macAppNames: ["Notion"],
    webTitlePatterns: ["notion"],
  },
  {
    appId: "obsidian",
    displayName: "Obsidian",
    surface: "desktop-app",
    category: "knowledge",
    aliases: ["obsidian"],
    winDisplayNames: ["obsidian"],
    winProcessNames: ["obsidian"],
    macBundleIds: ["md.obsidian"],
    macAppNames: ["Obsidian"],
    webTitlePatterns: [],
  },
  {
    appId: "linear",
    displayName: "Linear",
    surface: "web-app",
    category: "knowledge",
    aliases: ["linear"],
    winDisplayNames: ["linear"],
    winProcessNames: ["linear"],
    macBundleIds: ["com.linear"],
    macAppNames: ["Linear"],
    webTitlePatterns: ["linear"],
  },
  {
    appId: "miro",
    displayName: "Miro",
    surface: "web-app",
    category: "knowledge",
    aliases: ["miro"],
    winDisplayNames: ["miro"],
    winProcessNames: ["miro"],
    macBundleIds: ["com.electron.realtimeboard"],
    macAppNames: ["Miro"],
    webTitlePatterns: ["miro"],
    starterId: "layout-grid",
  },
  {
    appId: "geogebra",
    displayName: "GeoGebra",
    surface: "desktop-app",
    category: "math",
    aliases: ["geogebra", "geogebra classic", "geogebra calculator suite"],
    winDisplayNames: ["geogebra"],
    winProcessNames: ["geogebra", "geogebracalculator"],
    macBundleIds: ["org.geogebra.mac", "org.geogebra.classic"],
    macAppNames: ["GeoGebra", "GeoGebra Classic", "GeoGebra Calculator Suite"],
    webTitlePatterns: ["geogebra", "geogebra classic", "geogebra calculator suite"],
    starterId: "slope",
  },
  {
    appId: "desmos",
    displayName: "Desmos",
    surface: "web-app",
    category: "math",
    aliases: ["desmos"],
    winDisplayNames: [],
    winProcessNames: [],
    macBundleIds: [],
    macAppNames: [],
    webTitlePatterns: ["desmos", "desmos graphing calculator", "desmos scientific calculator"],
    starterId: "slope",
  },
  {
    appId: "matlab",
    displayName: "MATLAB",
    surface: "desktop-app",
    category: "math",
    aliases: ["matlab"],
    winDisplayNames: ["matlab", "mathworks matlab"],
    winProcessNames: ["matlab"],
    macBundleIds: ["com.mathworks.matlab"],
    macAppNames: ["MATLAB"],
    webTitlePatterns: ["matlab online"],
    starterId: "slope",
  },
  {
    appId: "rstudio",
    displayName: "RStudio",
    surface: "desktop-app",
    category: "math",
    aliases: ["rstudio"],
    winDisplayNames: ["rstudio", "posit rstudio"],
    winProcessNames: ["rstudio"],
    macBundleIds: ["com.rstudio.desktop", "org.rstudio.RStudio"],
    macAppNames: ["RStudio"],
    webTitlePatterns: ["rstudio"],
  },
  {
    appId: "jupyterlab",
    displayName: "JupyterLab",
    surface: "web-app",
    category: "math",
    aliases: ["jupyterlab", "jupyter lab"],
    winDisplayNames: ["jupyterlab desktop", "jupyterlab"],
    winProcessNames: ["jupyterlab desktop", "jupyterlab"],
    macBundleIds: ["org.jupyter.jupyterlab-desktop"],
    macAppNames: ["JupyterLab", "JupyterLab Desktop"],
    webTitlePatterns: ["jupyterlab", "jupyter"],
  },
];

const REGISTRY_BY_ID = new Map<string, LearnAppFingerprint>(
  LEARN_APP_REGISTRY.map((entry) => [entry.appId, entry]),
);

const BROWSER_APP_NAMES = new Set([
  "chrome",
  "google chrome",
  "google-chrome",
  "google chrome canary",
  "chromium",
  "chromium-browser",
  "msedge",
  "microsoft edge",
  "microsoft-edge",
  "firefox",
  "mozilla firefox",
  "firefox-esr",
  "firefox developer edition",
  "librewolf",
  "zen",
  "zen browser",
  "brave",
  "brave browser",
  "brave-browser",
  "arc",
  "safari",
  "opera",
  "vivaldi",
]);

/** Processes shared across multiple apps or generic names, disambiguated via window title. */
const SHARED_SUITE_PROCESS_NAMES = new Set([
  "soffice",
  "soffice.bin",
  "libreoffice",
  "designer",
  "photo",
]);

const BROWSER_TITLE_SUFFIXES: readonly RegExp[] = [
  /\s+and\s+\d+\s+more\s+pages?\s*[-—–]\s*(?:[^-—–]+\s*[-—–]\s*)?microsoft\s+edge(?:\s+\([^)]+\))?$/i,
  /\s*[-—–]\s*(?:google\s+chrome(?:\s+canary)?|chromium|microsoft\s+edge|mozilla\s+firefox|firefox(?:\s+developer\s+edition)?|brave(?:\s+browser)?|arc|safari|vivaldi|opera|zen(?:\s+browser)?|librewolf)(?:\s*[-—–]\s*[^-—–]+|\s+\([^)]+\))?$/i,
];

const UNREAD_COUNT_PREFIX = /^(?:\(\d+\+?\)|\[\d+\+?\])\s+/;
const TITLE_SEGMENT_SEPARATOR = /\s+(?:-|—|–|\||·)\s+/;
const VENDOR_PREFIX_PATTERN =
  /^(?:microsoft|jetbrains|adobe|apple|autodesk|maxon|trimble|posit|mathworks|image-line)\s+/;

function normalizeText(value: string): string {
  return value
    .replace(/\u200b/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeExecutableName(value: string): string {
  return normalizeText(value)
    .replace(/\.(?:exe|app)$/i, "")
    .trim();
}

function isBoundaryChar(char: string | undefined): boolean {
  return char === undefined || /[\s()/:,_-]/.test(char);
}

function matchesPrefixWithBoundary(candidate: string, pattern: string): boolean {
  if (candidate === pattern) return true;
  if (!candidate.startsWith(pattern)) return false;
  return isBoundaryChar(candidate[pattern.length]);
}

/** Single words too generic to prefix-match even when long: "Resolve Conflicts" is not DaVinci. */
const GENERIC_SINGLE_WORD_NAMES = new Set(["live", "code", "fusion", "resolve"]);
const MAX_STRICT_SINGLE_WORD_LENGTH = 6;

/** Words that may trail an app's name without naming a different product. */
const NAME_SUFFIX_WORDS = new Set([
  "user",
  "machine",
  "x64",
  "x86",
  "arm64",
  "64-bit",
  "32-bit",
  "classic",
  "community",
  "edition",
  "engine",
  "professional",
  "pro",
  "beta",
  "insiders",
  "preview",
  "suite",
  "desktop",
  "calculator",
]);

function isNameSuffixToken(token: string): boolean {
  const bare = token.replace(/^[([-]+|[)\],-]+$/g, "");
  return (
    bare.length === 0 ||
    NAME_SUFFIX_WORDS.has(bare) ||
    /^v?\d[\w.]*$/.test(bare) ||
    /^r20\d{2}[ab]$/.test(bare)
  );
}

/**
 * Multi-word names prefix-match at a word boundary. A single-word name matches exactly or with only
 * version, architecture, or edition words after it, so "Live Update" never reads as Ableton Live.
 * `strictShort` requires exact equality for short or generic single words ("Code", "Fusion").
 */
function matchesNamePattern(candidate: string, pattern: string, strictShort: boolean): boolean {
  if (pattern.includes(" ")) return matchesPrefixWithBoundary(candidate, pattern);
  if (candidate === pattern) return true;
  if (
    strictShort &&
    (pattern.length <= MAX_STRICT_SINGLE_WORD_LENGTH || GENERIC_SINGLE_WORD_NAMES.has(pattern))
  ) {
    return false;
  }
  if (!matchesPrefixWithBoundary(candidate, pattern)) return false;
  return candidate
    .slice(pattern.length)
    .split(/[\s_]+/)
    .filter((token) => token.length > 0)
    .every(isNameSuffixToken);
}

function matchesDisplayNamePattern(candidate: string, pattern: string): boolean {
  if (matchesNamePattern(candidate, pattern, false)) return true;
  const withoutVendor = candidate.replace(VENDOR_PREFIX_PATTERN, "");
  return withoutVendor !== candidate && matchesNamePattern(withoutVendor, pattern, false);
}

function matchesBundleId(candidate: string, pattern: string): boolean {
  const loweredCandidate = candidate.trim().toLowerCase();
  const loweredPattern = pattern.trim().toLowerCase();
  return loweredCandidate === loweredPattern || loweredCandidate.startsWith(`${loweredPattern}.`);
}

function normalizeVersion(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractVersionAfterLabel(label: string | undefined): string | undefined {
  if (label === undefined) return undefined;
  const cleaned = label.replace(/\u200b/g, "").trim();
  if (cleaned.length === 0) return undefined;
  const match = /(?:^|\s)v?(R20\d{2}[ab]|\d{4}(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)(?:\s|$|\)|-)/i.exec(
    cleaned,
  );
  return match?.[1];
}

function stripBrowserTitleSuffix(title: string): string {
  let stripped = title.replace(/\u200b/g, "").trim();
  for (const pattern of BROWSER_TITLE_SUFFIXES) {
    const next = stripped.replace(pattern, "").trim();
    if (next.length > 0 && next !== stripped) {
      stripped = next;
      break;
    }
  }
  return stripped.replace(UNREAD_COUNT_PREFIX, "").trim();
}

function isBrowserWindow(appName: string): boolean {
  return BROWSER_APP_NAMES.has(normalizeExecutableName(appName));
}

function matchWebTitle(strippedTitle: string): LearnAppFingerprint | undefined {
  const normalizedFull = normalizeText(strippedTitle);
  if (normalizedFull.length === 0) return undefined;

  const segments = strippedTitle
    .split(TITLE_SEGMENT_SEPARATOR)
    .map((segment) => normalizeText(segment))
    .filter((segment) => segment.length > 0);
  const lastSegment = segments.at(-1);
  const firstSegment = segments[0];
  const hasPipeSeparator = /\s+\|\s+/.test(strippedTitle);

  let best: { readonly fingerprint: LearnAppFingerprint; readonly score: number } | undefined;

  for (const entry of LEARN_APP_REGISTRY) {
    for (const rawPattern of entry.webTitlePatterns) {
      const pattern = normalizeText(rawPattern);
      if (pattern.length === 0) continue;

      let matched = false;
      if (normalizedFull === pattern) {
        matched = true;
      } else if (lastSegment === pattern) {
        matched = true;
      } else if (pattern.includes(" ") && matchesPrefixWithBoundary(normalizedFull, pattern)) {
        matched = true;
      } else if (hasPipeSeparator && firstSegment === pattern) {
        matched = true;
      }

      if (matched) {
        const score = pattern.length;
        if (best === undefined || score > best.score) {
          best = { fingerprint: entry, score };
        }
      }
    }
  }

  return best?.fingerprint;
}

function matchSharedSuiteWindowTitle(title: string): LearnAppFingerprint | undefined {
  const segments = title
    .replace(/\u200b/g, "")
    .split(TITLE_SEGMENT_SEPARATOR)
    .map((segment) => normalizeText(segment))
    .filter((segment) => segment.length > 0);
  const lastSegment = segments.at(-1);
  if (lastSegment === undefined) return undefined;

  for (const entry of LEARN_APP_REGISTRY) {
    if (
      matchesPrefixWithBoundary(lastSegment, normalizeText(entry.displayName)) ||
      entry.aliases.some((alias) => matchesPrefixWithBoundary(lastSegment, normalizeText(alias)))
    ) {
      return entry;
    }
  }
  return undefined;
}

/** Looks up a learnable app fingerprint by its canonical `appId`. */
export function getLearnAppFingerprint(appId: string): LearnAppFingerprint | undefined {
  return REGISTRY_BY_ID.get(appId);
}

/** An Office format a Learn file check can grade from an export. */
export type LearnGradableExport = "xlsx" | "docx" | "pptx";

/** How to reach an app from a lesson, using only the vendor's own pages. */
export interface LearnAppHandoff {
  readonly appId: string;
  /** Official URL that opens a new file in the browser; absent for desktop-only apps. */
  readonly webNewFileUrl?: string | undefined;
  /** Official URL listing the learner's existing files in the browser. */
  readonly webFilesUrl?: string | undefined;
  /** Official desktop download page. */
  readonly desktopDownloadUrl?: string | undefined;
  readonly docsUrl: string;
  /** Formats the app exports that a Learn file check grades, so a browser-only learner can hand in work. */
  readonly gradableExports: readonly LearnGradableExport[];
}

const LEARN_APP_HANDOFFS: readonly LearnAppHandoff[] = [
  {
    appId: "figma",
    webNewFileUrl: "https://figma.new",
    webFilesUrl: "https://www.figma.com/files",
    desktopDownloadUrl: "https://www.figma.com/downloads/",
    docsUrl: "https://help.figma.com/",
    gradableExports: [],
  },
  {
    appId: "google-sheets",
    webNewFileUrl: "https://sheets.new",
    webFilesUrl: "https://docs.google.com/spreadsheets/",
    docsUrl: "https://support.google.com/docs/",
    gradableExports: ["xlsx"],
  },
  {
    appId: "excel",
    webNewFileUrl: "https://excel.new",
    docsUrl: "https://support.microsoft.com/excel",
    gradableExports: ["xlsx"],
  },
  {
    appId: "blender",
    desktopDownloadUrl: "https://www.blender.org/download/",
    docsUrl: "https://docs.blender.org/manual/en/latest/",
    gradableExports: [],
  },
];

const HANDOFF_BY_APP_ID = new Map(LEARN_APP_HANDOFFS.map((handoff) => [handoff.appId, handoff]));

/**
 * The handoff for the app a lesson names, by its normalized `appId` or else its display name
 * ("Figma", "Google Sheets"); undefined for apps without official browser or download pages here.
 */
export function resolveLearnAppHandoff(input: {
  readonly appId?: string | undefined;
  readonly appName?: string | undefined;
}): (LearnAppHandoff & { readonly fingerprint: LearnAppFingerprint }) | undefined {
  const fingerprint =
    (input.appId === undefined ? undefined : REGISTRY_BY_ID.get(input.appId)) ??
    (input.appName === undefined
      ? undefined
      : (REGISTRY_BY_ID.get(normalizeExecutableName(input.appName)) ??
        LEARN_APP_REGISTRY.find(
          (candidate) =>
            normalizeText(candidate.displayName) === normalizeText(input.appName ?? "") ||
            candidate.aliases.includes(normalizeText(input.appName ?? "")),
        )));
  const handoff = fingerprint === undefined ? undefined : HANDOFF_BY_APP_ID.get(fingerprint.appId);
  return handoff === undefined || fingerprint === undefined
    ? undefined
    : { ...handoff, fingerprint };
}

/**
 * Matches one OS-installed application record against {@link LEARN_APP_REGISTRY}.
 * Returns `undefined` for any unknown or unregistered software.
 */
export function matchInstalledAppFingerprint(
  entry: InstalledAppRecord,
): LearnAppFingerprint | undefined {
  const bundleId = entry.bundleId?.trim();
  if (bundleId !== undefined && bundleId.length > 0) {
    let bestBundle:
      | { readonly fingerprint: LearnAppFingerprint; readonly score: number }
      | undefined;
    for (const candidate of LEARN_APP_REGISTRY) {
      for (const pattern of candidate.macBundleIds) {
        if (matchesBundleId(bundleId, pattern)) {
          const score = pattern.length;
          if (bestBundle === undefined || score > bestBundle.score) {
            bestBundle = { fingerprint: candidate, score };
          }
        }
      }
    }
    if (bestBundle !== undefined) return bestBundle.fingerprint;
  }

  const normalizedAppName =
    entry.appName !== undefined ? normalizeExecutableName(entry.appName) : "";
  const normalizedDisplayName =
    entry.displayName !== undefined ? normalizeExecutableName(entry.displayName) : "";

  const allowMacNames =
    entry.os === "macos" ||
    (entry.os === undefined && (entry.bundleId !== undefined || entry.appName !== undefined));

  let best: { readonly fingerprint: LearnAppFingerprint; readonly score: number } | undefined;

  for (const candidate of LEARN_APP_REGISTRY) {
    if (allowMacNames && normalizedAppName.length > 0) {
      for (const macName of candidate.macAppNames) {
        const pattern = normalizeExecutableName(macName);
        if (pattern.length > 0 && matchesNamePattern(normalizedAppName, pattern, true)) {
          const score = pattern.length + 100;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }
    }

    const displayCandidate =
      normalizedDisplayName.length > 0 ? normalizedDisplayName : normalizedAppName;
    if (displayCandidate.length > 0) {
      for (const winName of candidate.winDisplayNames) {
        const pattern = normalizeText(winName);
        if (pattern.length > 0 && matchesDisplayNamePattern(displayCandidate, pattern)) {
          const score = pattern.length;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }
      if (!allowMacNames) continue;
      for (const macName of candidate.macAppNames) {
        const pattern = normalizeExecutableName(macName);
        if (pattern.length > 0 && matchesNamePattern(displayCandidate, pattern, true)) {
          const score = pattern.length;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }
    }
  }

  return best?.fingerprint;
}

const OFFICE_SUITE_APP_IDS = ["excel", "word", "powerpoint"] as const;
const OFFICE_SUITE_DISPLAY_NAMES = [
  "microsoft 365 apps",
  "microsoft office 365",
  "microsoft office professional",
  "microsoft office home",
  "microsoft office standard",
  "microsoft office ltsc",
] as const;
const MICROSOFT_365_CONSUMER_NAME = /^microsoft 365(?: - [a-z]{2}(?:-[a-z]{2,4})?)?$/;

/** Windows installs Microsoft 365 / Office as one Uninstall entry covering Excel, Word, and PowerPoint. */
function isWindowsOfficeSuiteRecord(entry: InstalledAppRecord): boolean {
  if (entry.os === "macos" || entry.bundleId !== undefined || entry.displayName === undefined) {
    return false;
  }
  const name = normalizeText(entry.displayName);
  return (
    MICROSOFT_365_CONSUMER_NAME.test(name) ||
    OFFICE_SUITE_DISPLAY_NAMES.some((pattern) => matchesPrefixWithBoundary(name, pattern))
  );
}

/**
 * Every {@link LEARN_APP_REGISTRY} app one installed record provides: the Office suite apps for a
 * Windows Microsoft 365 / Office suite entry, otherwise at most {@link matchInstalledAppFingerprint}.
 */
export function matchInstalledAppFingerprints(
  entry: InstalledAppRecord,
): readonly LearnAppFingerprint[] {
  if (isWindowsOfficeSuiteRecord(entry)) {
    return OFFICE_SUITE_APP_IDS.flatMap((appId) => {
      const fingerprint = REGISTRY_BY_ID.get(appId);
      return fingerprint === undefined ? [] : [fingerprint];
    });
  }
  const fingerprint = matchInstalledAppFingerprint(entry);
  return fingerprint === undefined ? [] : [fingerprint];
}

/**
 * Matches one currently open desktop window (or recognized browser tab) against
 * {@link LEARN_APP_REGISTRY}. Unknown windows and unrelated browser tabs return `undefined`.
 */
export function matchOpenWindowFingerprint(
  window: Pick<DesktopLearnTargetWindow, "appName" | "title">,
): LearnAppFingerprint | undefined {
  const normalizedAppName = normalizeExecutableName(window.appName);

  if (isBrowserWindow(window.appName)) {
    return matchWebTitle(stripBrowserTitleSuffix(window.title));
  }

  if (SHARED_SUITE_PROCESS_NAMES.has(normalizedAppName)) {
    return matchSharedSuiteWindowTitle(window.title);
  }

  if (normalizedAppName.length > 0) {
    let best: { readonly fingerprint: LearnAppFingerprint; readonly score: number } | undefined;

    for (const candidate of LEARN_APP_REGISTRY) {
      for (const proc of candidate.winProcessNames) {
        const pattern = normalizeExecutableName(proc);
        if (pattern.length === 0) continue;
        if (normalizedAppName === pattern) {
          const score = pattern.length + 200;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        } else if (pattern.includes(" ") && matchesPrefixWithBoundary(normalizedAppName, pattern)) {
          const score = pattern.length + 150;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }

      for (const macName of candidate.macAppNames) {
        const pattern = normalizeExecutableName(macName);
        if (pattern.length > 0 && matchesNamePattern(normalizedAppName, pattern, true)) {
          const score = pattern.length + 100;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }

      for (const alias of candidate.aliases) {
        const pattern = normalizeText(alias);
        if (pattern.length > 0 && normalizedAppName === pattern) {
          const score = pattern.length + 50;
          if (best === undefined || score > best.score) {
            best = { fingerprint: candidate, score };
          }
        }
      }
    }

    if (best !== undefined) return best.fingerprint;
  }

  return undefined;
}

/**
 * Whether `window` is a browser tab running the app a course names, such as a Chrome tab titled
 * "Untitled – Figma" for `"Figma"`. A course names the app, but on the web the window is the browser.
 */
export function isLearnAppBrowserTab(
  app: string,
  window: Pick<DesktopLearnTargetWindow, "appName" | "title">,
): boolean {
  if (!isBrowserWindow(window.appName)) return false;
  const tab = matchWebTitle(stripBrowserTitleSuffix(window.title));
  if (tab === undefined) return false;
  const wanted =
    REGISTRY_BY_ID.get(normalizeExecutableName(app)) ??
    matchOpenWindowFingerprint({ appName: app, title: "" });
  return wanted?.appId === tab.appId;
}

interface MergedEntry {
  readonly fingerprint: LearnAppFingerprint;
  installed: boolean;
  version?: string | undefined;
  openWindow?: DesktopLearnTargetWindow | undefined;
}

/**
 * Deduplicates installed application records and open windows by canonical `appId`, merges
 * installed version metadata with open window metadata, and sorts open apps before installed ones.
 * Unknown installed software and unknown open windows are strictly excluded.
 */
export function mergeDiscoveredLearnApps(
  input: MergeDiscoveredLearnAppsInput,
): readonly LearnDiscoveredApp[] {
  const byAppId = new Map<string, MergedEntry>();

  for (const record of input.installed) {
    const fingerprints = matchInstalledAppFingerprints(record);
    if (fingerprints.length === 0) continue;
    const version =
      normalizeVersion(record.version) ?? extractVersionAfterLabel(record.displayName);
    for (const fingerprint of fingerprints) {
      const existing = byAppId.get(fingerprint.appId);
      if (existing === undefined) {
        byAppId.set(fingerprint.appId, {
          fingerprint,
          installed: true,
          ...(version === undefined ? {} : { version }),
        });
      } else {
        existing.installed = true;
        if (existing.version === undefined && version !== undefined) {
          existing.version = version;
        }
      }
    }
  }

  for (const window of input.openWindows) {
    const fingerprint = matchOpenWindowFingerprint(window);
    if (fingerprint === undefined) continue;
    const existing = byAppId.get(fingerprint.appId);
    if (existing === undefined) {
      const version = isBrowserWindow(window.appName)
        ? undefined
        : extractVersionAfterLabel(window.appName);
      byAppId.set(fingerprint.appId, {
        fingerprint,
        installed: false,
        ...(version === undefined ? {} : { version }),
        openWindow: window,
      });
    } else if (existing.openWindow === undefined) {
      existing.openWindow = window;
    } else if (existing.openWindow.iconDataUrl === undefined && window.iconDataUrl !== undefined) {
      existing.openWindow = { ...existing.openWindow, iconDataUrl: window.iconDataUrl };
    }
  }

  const results: LearnDiscoveredApp[] = [];
  for (const entry of byAppId.values()) {
    const openWindow = entry.openWindow;
    results.push({
      appId: entry.fingerprint.appId,
      displayName: entry.fingerprint.displayName,
      surface: entry.fingerprint.surface,
      installed: entry.installed,
      open: openWindow !== undefined,
      ...(entry.version === undefined ? {} : { version: entry.version }),
      ...(openWindow === undefined
        ? {}
        : {
            windowId: openWindow.id,
            windowTitle: openWindow.title,
            appName: openWindow.appName,
            ...(openWindow.processId === undefined ? {} : { processId: openWindow.processId }),
            ...(openWindow.iconDataUrl === undefined
              ? {}
              : { iconDataUrl: openWindow.iconDataUrl }),
          }),
    });
  }

  return [...results].sort(
    (left, right) =>
      Number(right.open) - Number(left.open) ||
      Number(right.installed) - Number(left.installed) ||
      left.displayName.localeCompare(right.displayName),
  );
}
