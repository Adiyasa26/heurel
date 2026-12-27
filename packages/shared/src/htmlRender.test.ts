import { describe, expect, it } from "vite-plus/test";

import {
  htmlRenderFrameHeight,
  htmlRenderFitHeight,
  htmlRenderTheme,
  injectHtmlRenderBootstrap,
  LEARN_INTERACTIVE_HTML_CSP,
  readHtmlRenderImageRequest,
  readHtmlRenderLinkRequest,
} from "./htmlRender.ts";
import { HEUREL_LIGHT_THEME_COLORS } from "./themePalettes.ts";
import { htmlRenderFromToolItem } from "./toolOutput.ts";

const reference = { attachmentId: "thread-abc-123.html", title: "Chart", height: 420 };

describe("htmlRenderFrameHeight", () => {
  const responsive = {
    attachmentId: "a",
    title: "Report",
    height: 600,
    heights: [
      [728, 350],
      [1000, 700],
      [1144, 250],
    ],
  } as const;

  it("preserves tall measurements through tool output while keeping scrolling frames capped", () => {
    const render = htmlRenderFromToolItem({
      toolName: "html_render",
      output: {
        htmlRender: {
          ...reference,
          height: 2000,
          heights: [
            [430, 7212],
            [520, 6156],
            [640, 5100],
            [728, 4572],
          ],
        },
      },
    })!;
    expect(htmlRenderFitHeight(render, 488)).toBe(6156);
    expect(htmlRenderFitHeight(render, 644)).toBe(5100);
    expect(htmlRenderFitHeight(render, 644, 5320)).toBe(5320);
    expect(htmlRenderFrameHeight(render, 488)).toBe(2000);
  });

  it("uses the last measured height at and above the widest sampled width", () => {
    expect(
      [1143, 1144, 1145, 1300].map((width) => htmlRenderFrameHeight(responsive, width)),
    ).toEqual([700, 250, 250, 250]);
  });
});

describe("injectHtmlRenderBootstrap", () => {
  it("puts the theme ahead of the page's own head content", () => {
    const html =
      "<!doctype html><html><head><style>:root{--background:red}</style></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    const themeAt = injected.indexOf('<style id="heurel-theme">');
    expect(themeAt).toBeGreaterThan(injected.indexOf("<head>"));
    expect(themeAt).toBeLessThan(injected.indexOf(":root{--background:red}"));
    expect(injected).toContain('<meta charset="utf-8">');
    expect(injected).toContain('name="viewport"');
  });

  it("wraps fragments without a head and keeps existing meta tags", () => {
    const fragment =
      '<meta charset="utf-8"><meta data-if="a<b" name="viewport" content="width=device-width"><p>hi</p>';
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.match(/charset/g)).toHaveLength(1);
    expect(injected.match(/name="viewport"/g)).toHaveLength(1);
    expect(injected.endsWith("<p>hi</p>")).toBe(true);
  });

  it.each(["<!-->", "<!--->", "<!-- x --!>"])(
    "finds the head and viewport after the comment %s",
    (comment) => {
      const html = `${comment}<html><head><meta name="viewport" content="width=1"></head><body><!-- --></body></html>`;
      const injected = injectHtmlRenderBootstrap(html);
      expect(injected.indexOf('<meta charset="utf-8">')).toBe(
        html.indexOf("<head>") + "<head>".length,
      );
      expect(injected.match(/name="viewport"/g)).toHaveLength(1);
    },
  );

  it("blocks base URL rewrites in the Learn CSP", () => {
    expect(LEARN_INTERACTIVE_HTML_CSP).toContain("base-uri 'none'");
  });

  it.each([
    "<div>demo</div><head></head><body><script>fetch('x')</script></body>",
    "<script>run()</script><html><head></head><body></body></html>",
    "<p>x</p><html><body></body></html>",
  ])("prepends the CSP to a real head when body content precedes a late head: %s", (html) => {
    const injected = injectHtmlRenderBootstrap(html, { csp: LEARN_INTERACTIVE_HTML_CSP });
    const cspTag = `<meta http-equiv="Content-Security-Policy" content="${LEARN_INTERACTIVE_HTML_CSP}">`;
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.indexOf(cspTag)).toBeLessThan(injected.indexOf("</head>"));
    expect(injected.endsWith(html)).toBe(true);
  });

  it("keeps a head after a BOM, comments, doctype, and html tag as the insertion point", () => {
    const prefix = '﻿ <!-- a --><!doctype html>\n<!-- b --><html lang="en"> <head>';
    const html = `${prefix}<title>x</title></head><body></body></html>`;
    const injected = injectHtmlRenderBootstrap(html, { csp: LEARN_INTERACTIVE_HTML_CSP });
    expect(injected.startsWith(`${prefix}<meta charset="utf-8"><meta http-equiv=`)).toBe(true);
  });

  it("adds a thin scrollbar style only when asked", () => {
    const hidden = injectHtmlRenderBootstrap("<p>hi</p>");
    expect(hidden).not.toContain("scrollbar-width:thin");
    expect(hidden).toContain("html::-webkit-scrollbar{display:none}");
    const thin = injectHtmlRenderBootstrap("<p>hi</p>", { thinScrollbar: true });
    expect(thin).toContain("<style>html{scrollbar-width:thin;");
    // Legacy WebKit would otherwise hide the thin scrollbar of a frame capped at its max height.
    expect(thin).not.toContain("::-webkit-scrollbar");
  });

  it("supports inline srcDoc theme, containScroll, and escaped CSP options while keeping defaults backwards-compatible", () => {
    const defaults = injectHtmlRenderBootstrap("<p>hi</p>");
    expect(defaults).toContain("@media (prefers-color-scheme: light)");
    expect(defaults).not.toContain("Content-Security-Policy");
    expect(defaults).toContain('<style id="heurel-theme">');
    expect(defaults).not.toContain('data-contain-scroll="true"');

    const lightTheme = htmlRenderTheme(HEUREL_LIGHT_THEME_COLORS, "light");
    const withOptions = injectHtmlRenderBootstrap(
      "<!doctype html><html><head></head><body>x</body></html>",
      {
        theme: lightTheme,
        containScroll: true,
        csp: LEARN_INTERACTIVE_HTML_CSP,
      },
    );
    const charsetAt = withOptions.indexOf('<meta charset="utf-8">');
    const cspTag = `<meta http-equiv="Content-Security-Policy" content="${LEARN_INTERACTIVE_HTML_CSP}">`;
    const cspAt = withOptions.indexOf(cspTag);
    const viewportAt = withOptions.indexOf('<meta name="viewport"');
    const styleAt = withOptions.indexOf('<style id="heurel-theme" data-contain-scroll="true">');
    expect(charsetAt).toBeGreaterThan(withOptions.indexOf("<head>"));
    expect(cspAt).toBe(charsetAt + '<meta charset="utf-8">'.length);
    expect(viewportAt).toBeGreaterThan(cspAt);
    expect(styleAt).toBeGreaterThan(viewportAt);
    expect(withOptions).toContain(":root{color-scheme:light;");
    expect(withOptions).toContain(`--background:${HEUREL_LIGHT_THEME_COLORS.canvas};`);
    expect(withOptions).not.toContain("@media (prefers-color-scheme: light)");
    expect(withOptions).toContain('getAttribute("data-contain-scroll")==="true"');

    const customCsp = `default-src 'none'; report-to "a&b" <script>`;
    const escaped = injectHtmlRenderBootstrap("<p>hi</p>", { csp: customCsp });
    expect(escaped).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; report-to &quot;a&amp;b&quot; &lt;script&gt;">',
    );
  });
});

describe("readHtmlRenderLinkRequest", () => {
  it("accepts only http(s) URLs in an MCP Apps ui/open-link request", () => {
    const link = (url: unknown, modifiers = {}) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "ui/open-link",
      params: { url, ...modifiers },
    });
    expect(readHtmlRenderLinkRequest(link("https://example.com/a"))).toEqual({
      id: 1,
      url: "https://example.com/a",
      metaKey: false,
      ctrlKey: false,
    });
    expect(
      readHtmlRenderLinkRequest(link("https://example.com/a", { metaKey: true, ctrlKey: "yes" })),
    ).toEqual({ id: 1, url: "https://example.com/a", metaKey: true, ctrlKey: false });
    expect(readHtmlRenderLinkRequest(link("javascript:alert(1)"))).toBeUndefined();
    expect(readHtmlRenderLinkRequest(link("file:///etc/passwd"))).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({
        jsonrpc: "2.0",
        method: "ui/open-link",
        params: { url: "https://example.com" },
      }),
    ).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({ type: "heurel-html-render-link", url: "https://example.com" }),
    ).toBeUndefined();
  });
});

describe("readHtmlRenderImageRequest", () => {
  it("accepts http(s) and inline image URLs in an open-image notification", () => {
    const image = (params: unknown) => ({
      jsonrpc: "2.0",
      method: "heurel/notifications/open-image",
      params,
    });
    expect(
      readHtmlRenderImageRequest(image({ src: "data:image/png;base64,AA", name: " Chart " })),
    ).toEqual({ images: [{ src: "data:image/png;base64,AA", name: "Chart" }], index: 0 });
    expect(readHtmlRenderImageRequest(image({ src: "https://example.com/a.png" }))).toEqual({
      images: [{ src: "https://example.com/a.png", name: "Image" }],
      index: 0,
    });
    const boundaryImage = readHtmlRenderImageRequest(
      image({ src: "https://example.com/a.png", name: "a".repeat(199) + "😀" }),
    );
    expect(boundaryImage?.images[0]?.name.isWellFormed()).toBe(true);
    expect(boundaryImage?.images[0]?.name).toBe("a".repeat(199));
    const modifiedEmoji = readHtmlRenderImageRequest(
      image({ src: "https://example.com/a.png", name: "a".repeat(197) + "👍🏽" }),
    );
    expect(modifiedEmoji?.images[0]?.name).toBe("a".repeat(197));
    expect(readHtmlRenderImageRequest(image({ src: "javascript:alert(1)" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "data:text/html,<p>" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "blob:null/1" }))).toBeUndefined();
  });

  it("opens an image the page rendered from an octet-stream data URL", () => {
    const src = "data:application/octet-stream;base64,/9j/4AAQSkZJRg==";
    expect(
      readHtmlRenderImageRequest({
        jsonrpc: "2.0",
        method: "heurel/notifications/open-image",
        params: { src, name: "Photo", images: [{ src, name: "Photo" }], index: 0 },
      }),
    ).toEqual({ images: [{ src, name: "Photo" }], index: 0 });
    for (const generic of ["data:binary/octet-stream;base64,AA", "data:;base64,AA"]) {
      expect(
        readHtmlRenderImageRequest({
          jsonrpc: "2.0",
          method: "heurel/notifications/open-image",
          params: { src: generic },
        }),
      ).toEqual({ images: [{ src: generic, name: "Image" }], index: 0 });
    }
  });
});

describe("htmlRenderFromToolItem", () => {
  const result = { htmlRender: reference, message: "Rendered above your reply." };

  it("reads the reference from each provider's result envelope", () => {
    for (const [toolName, output] of [
      ["mcp__heurel__html_render", [{ type: "text", text: JSON.stringify(result) }]],
      ["heurel.html_render", { structuredContent: result, content: [] }],
      ["heurel-thread_1_html_render", JSON.stringify(result)],
      ["html_render", result],
      // OpenCode 2 Code Mode reports a script's nested html_render call as one `execute` item.
      ["execute", JSON.stringify(result)],
      // Antigravity runs the `acp-mcp-call` terminal fallback and wraps its stdout.
      [
        "heurel.html_render",
        {
          output: `Created At: 2026-11-19T02:54:02Z\nCompleted At: 2026-11-19T02:54:02Z\nCommand exited with code 0.\n\nCommand output:\n${JSON.stringify({ content: [], structuredContent: result, isError: false })}\r\n`,
          exit_code: 0,
        },
      ],
    ] as const) {
      expect(htmlRenderFromToolItem({ toolName, output })).toEqual(reference);
    }
  });
});
