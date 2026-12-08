import { describe, expect, it } from "vite-plus/test";

import {
  htmlRenderFileName,
  htmlRenderTheme,
  injectHtmlRenderBootstrap,
  LEARN_INTERACTIVE_HTML_CSP,
  readHtmlRenderImageRequest,
  readHtmlRenderLinkRequest,
} from "./htmlRender.ts";
import { T3_CODE_LIGHT_THEME_COLORS } from "./themePalettes.ts";
import { htmlRenderFromToolItem } from "./toolOutput.ts";

const reference = { attachmentId: "thread-abc-123.html", title: "Chart", height: 420 };

describe("htmlRenderFileName", () => {
  it("never ends on half of an emoji at the length limit", () => {
    const fits = "a".repeat(118);
    const crosses = "a".repeat(119);
    expect(htmlRenderFileName(`${fits}🚀 report`)).toBe(`${fits}🚀.html`);
    expect(htmlRenderFileName(`${crosses}🚀 report`)).toBe(`${crosses}.html`);
  });
});

describe("injectHtmlRenderBootstrap", () => {
  it("puts the theme ahead of the page's own head content", () => {
    const html =
      "<!doctype html><html><head><style>:root{--background:red}</style></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    const themeAt = injected.indexOf('<style id="t3-theme">');
    expect(themeAt).toBeGreaterThan(injected.indexOf("<head>"));
    expect(themeAt).toBeLessThan(injected.indexOf(":root{--background:red}"));
    expect(injected).toContain('<meta charset="utf-8">');
    expect(injected).toContain('name="viewport"');
  });

  it.each([
    "<html><head data-condition='x > 0'>",
    '<html><head data-condition="x > 0" data-label=\'it "works"\'>',
    "<html data-condition='x > 0'>",
    '<html data-condition="x > 0" data-label="it \'works\'">',
  ])("keeps the bootstrap after the complete opening tag: %s", (opening) => {
    const prefix = `<!doctype html>${opening}`;
    const head = opening.startsWith("<html><head") ? "" : "<head>";
    const content = `${head ? "" : "<title>Report</title></head>"}<body><p>Report</p></body></html>`;
    const injected = injectHtmlRenderBootstrap(prefix + content);
    expect(injected.startsWith(`${prefix}${head}<meta charset="utf-8">`)).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeGreaterThan(prefix.length);
    expect(injected).toContain("<script>");
    expect(injected.endsWith(content)).toBe(true);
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

  it.each(["textarea", "iframe", "plaintext"])("keeps the bootstrap outside %s content", (tag) => {
    const fragment = `<${tag}><head><meta name="viewport"></head></${tag}>`;
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeLessThan(injected.indexOf(`<${tag}>`));
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
    expect(injected.endsWith(fragment)).toBe(true);
  });

  it.each([
    '<template><head><meta name="viewport"></head></template>',
    '<template><template>inner</template><head><meta name="viewport"></head></template>',
    '<template data-if="a<b"><head><meta name="viewport"></head></template>',
  ])("keeps the bootstrap outside inert template content: %s", (fragment) => {
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.indexOf('<style id="t3-theme">')).toBeLessThan(injected.indexOf("<template"));
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
    expect(injected.endsWith(fragment)).toBe(true);
  });

  it.each([
    "<template ",
    "<template '",
    "<meta ",
    "<meta name ",
    '<meta "',
    "<head ",
    "<head '",
    '<html a="b" ',
  ])("scans a run of unclosed %s tags in one pass", (tag) => {
    const fragment = tag.repeat(2_000_000 / tag.length);
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.endsWith(fragment)).toBe(true);
  });

  it("ignores tags written inside comments and scripts", () => {
    const html =
      '<!-- copy <head> and <meta name="viewport"> here --><html><head>' +
      "<script>const tag = '<meta name=\"viewport\">';</script></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    expect(injected.indexOf('<style id="t3-theme">')).toBeGreaterThan(
      injected.indexOf("<html><head>"),
    );
    expect(injected).toContain('<meta name="viewport" content="width=device-width');
  });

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
    expect(defaults).toContain('<style id="t3-theme">');
    expect(defaults).not.toContain('data-contain-scroll="true"');

    const lightTheme = htmlRenderTheme(T3_CODE_LIGHT_THEME_COLORS, "light");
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
    const styleAt = withOptions.indexOf('<style id="t3-theme" data-contain-scroll="true">');
    expect(charsetAt).toBeGreaterThan(withOptions.indexOf("<head>"));
    expect(cspAt).toBe(charsetAt + '<meta charset="utf-8">'.length);
    expect(viewportAt).toBeGreaterThan(cspAt);
    expect(styleAt).toBeGreaterThan(viewportAt);
    expect(withOptions).toContain(":root{color-scheme:light;");
    expect(withOptions).toContain(`--background:${T3_CODE_LIGHT_THEME_COLORS.canvas};`);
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
      readHtmlRenderLinkRequest({ type: "t3-html-render-link", url: "https://example.com" }),
    ).toBeUndefined();
  });
});

describe("readHtmlRenderImageRequest", () => {
  it("accepts http(s) and inline image URLs in an open-image notification", () => {
    const image = (params: unknown) => ({
      jsonrpc: "2.0",
      method: "t3/notifications/open-image",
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
    expect(readHtmlRenderImageRequest(image({ src: "javascript:alert(1)" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "data:text/html,<p>" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "blob:null/1" }))).toBeUndefined();
  });

  it("keeps the page's other images, dropping unsafe ones, around the clicked image", () => {
    const b = { src: "https://example.com/b.png", name: "B" };
    const params = {
      ...b,
      images: [{ src: "https://example.com/a.png", name: "A" }, { src: "blob:null/1" }, b, null],
      index: 2,
    };
    const request = (overrides: object) =>
      readHtmlRenderImageRequest({
        jsonrpc: "2.0",
        method: "t3/notifications/open-image",
        params: { ...params, ...overrides },
      });
    expect(request({})).toEqual({
      images: [{ src: "https://example.com/a.png", name: "A" }, b],
      index: 1,
    });
    // An index that does not point at the clicked image falls back to that image alone.
    expect(request({ index: 0 })).toEqual({ images: [b], index: 0 });
    expect(request({ index: -1 })).toEqual({ images: [b], index: 0 });
  });
});

describe("htmlRenderFromToolItem", () => {
  const result = { htmlRender: reference, message: "Rendered above your reply." };

  it("reads the reference from each provider's result envelope", () => {
    for (const [toolName, output] of [
      ["mcp__t3-code__html_render", [{ type: "text", text: JSON.stringify(result) }]],
      ["t3-code.html_render", { structuredContent: result, content: [] }],
      ["t3-code-thread_1_html_render", JSON.stringify(result)],
      ["html_render", result],
      // OpenCode 2 Code Mode reports a script's nested html_render call as one `execute` item.
      ["execute", JSON.stringify(result)],
      // Antigravity runs the `acp-mcp-call` terminal fallback and wraps its stdout.
      [
        "t3-code.html_render",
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
