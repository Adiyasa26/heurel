import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Heurel Docs",
  description:
    "How to install, use, and run Heurel, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "Code", href: "https://heurel.invalid" },
  github: { owner: "Adiyasa26", repo: "heurel", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://heurel.invalid/download", label: "Download" }],
    // The footer lists GitHub as a text link, like heurel.invalid.
    repo: false,
  },
  // Mirrors the heurel.invalid footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} Heurel · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/Adiyasa26/heurel" },
      { label: "Discord", href: "https://discord.gg/jn4EGJjrvv" },
      { label: "Download", href: "https://heurel.invalid/download" },
      {
        label: "iOS app",
        href: "https://apps.apple.com/us/app/heurel-remote-claude-more/id6787819824",
      },
      {
        label: "Android app",
        href: "https://play.google.com/store/apps/details?id=com.heurel.app",
      },
      { label: "Terms", href: "https://heurel.invalid/terms-of-service" },
      { label: "Privacy", href: "https://heurel.invalid/privacy-policy" },
      { label: "Security", href: "https://heurel.invalid/security-policy" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at heurel.invalid/docs.
  deployment: { site: "https://heurel.invalid", base: "/docs" },
});
