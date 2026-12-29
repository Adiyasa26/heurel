import { describe, expect, it } from "vite-plus/test";

import {
  isAllowedLearnPracticeUrlSyntax,
  parseLearnPracticeUrl,
  resolveLearnPracticeUrl,
} from "./learnPracticeUrl.ts";

describe("learnPracticeUrl", () => {
  it("accepts public http and https URLs", () => {
    expect(parseLearnPracticeUrl("https://excalidraw.com")?.href).toBe("https://excalidraw.com/");
    expect(parseLearnPracticeUrl("https://www.figma.com/design/new?foo=1")?.href).toBe(
      "https://www.figma.com/design/new?foo=1",
    );
    expect(parseLearnPracticeUrl("http://93.184.216.34/lesson")?.href).toBe(
      "http://93.184.216.34/lesson",
    );
    expect(parseLearnPracticeUrl("https://[2606:2800:220:1:248:1893:25c8:1946]/")?.href).toBe(
      "https://[2606:2800:220:1:248:1893:25c8:1946]/",
    );
  });

  it("blocks localhost, private LAN, link-local metadata, IPv6 non-global, single-label, userinfo, and non-http(s) schemes", () => {
    for (const blocked of [
      "",
      "   ",
      "not a url",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<h1>hi</h1>",
      "ftp://example.com/file",
      "http://localhost:3000/",
      "https://app.localhost/",
      "http://printer.local/",
      "http://service.internal/",
      "http://intranet/",
      "http://127.0.0.1/",
      "http://127.0.0.1:8080/admin",
      "http://0.0.0.0/",
      "http://10.0.0.1/",
      "http://100.64.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://[::1]/",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "https://user:pass@example.com/",
    ]) {
      expect(isAllowedLearnPracticeUrlSyntax(blocked), blocked).toBe(false);
    }
  });

  it("resolves lesson practiceUrl first, then target.practiceUrl, then known web app handoff", () => {
    expect(
      resolveLearnPracticeUrl({
        practiceUrl: "https://excalidraw.com/#room=1",
        target: { surface: "web-app", practiceUrl: "https://codesandbox.io/" },
        targetApp: "Figma",
      }),
    ).toBe("https://excalidraw.com/#room=1");

    expect(
      resolveLearnPracticeUrl({
        practiceUrl: "http://127.0.0.1:3000",
        target: { surface: "web-app", practiceUrl: "https://codesandbox.io/" },
      }),
    ).toBe("https://codesandbox.io/");

    expect(resolveLearnPracticeUrl({ targetApp: "Figma" })).toBe("https://figma.new/");
  });
});
