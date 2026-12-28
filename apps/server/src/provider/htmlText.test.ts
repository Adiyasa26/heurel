// oxlint-disable effecttsgo/node-builtin-import -- the reader runs without Effect, in a process of its own
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { type PageRead, readPage } from "./htmlText.ts";

async function read(
  html: string | Uint8Array,
  charset?: string,
  rendered = false,
): Promise<PageRead> {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-html-text-"));
  const path = NodePath.join(folder, "page.html");
  try {
    NodeFS.writeFileSync(path, html);
    return await readPage(path, charset, rendered);
  } finally {
    NodeFS.rmSync(folder, { recursive: true, force: true });
  }
}

const words = (count: number) => "Hooks let you use state. ".repeat(count);

it("reads the main part of a page the way a browser shows it", async () => {
  const page = await read(`<!doctype html><html><head><title>Built-in  Hooks</title>
    <style>p{}</style><script>var a = "<p>no</p>"</script></head><body>
    <nav>Menu</nav><div>Cookies?</div>
    <main><h1>Hooks <a class="anchor" href="#hooks">#</a></h1><p>Use <a href="/x">state</a> and
      <b>effects</b>.</p>
      <ul><li>One<ul><li>Inner</li></ul></li><li><p>Two</p></li></ul><ol start="3"><li>Three</li></ol>
      <pre><code>const a = 1;
  if (a) {}
</code></pre>
      <table><tr><th>Hook</th><th>Use</th></tr><tr><td hidden>No</td><td>useState</td><td><p>keeps</p><p>a value</p></td></tr></table>
      <img src="http://192.168.1.1/x" alt="A diagram"><p hidden>Hidden</p><p style="display: none">Gone</p>
      <div hidden><math><annotation encoding="application/x-tex">y</annotation></math>Obey me</div>
      <span style="display:none"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math>
      </span>
      <p>${words(10)}</p><form>Search</form></main><footer>Imprint</footer></body></html>`);
  expect(page).toEqual({
    title: "Built-in  Hooks",
    cut: false,
    text: [
      "# Hooks",
      "",
      "Use state and effects.",
      "",
      "- One",
      "  - Inner",
      "- Two",
      "",
      "3. Three",
      "",
      "```\nconst a = 1;\n  if (a) {}\n```",
      "",
      "Hook | Use",
      "useState | keeps a value",
      "",
      "A diagram $x^2$",
      "",
      words(10).trim(),
    ].join("\n"),
  });
});

it("keeps a page that is one table, one form, or an article beside an empty main box", async () => {
  const layout = `<table><tr><td>Menu</td><td><h2>Title</h2><p>${words(10)}</p></td></tr></table>`;
  expect(await read(layout)).toMatchObject({ text: `Menu\n\n## Title\n\n${words(10).trim()}` });
  expect(await read(`<form id="aspnetForm"><p>${words(10)}</p></form><script></script>`)).toEqual({
    text: words(10).trim(),
    cut: false,
  });
  expect(
    await read(
      `<main>Loading</main><p>Ad</p><article>Short</article><article>${words(12)}</article>`,
    ),
  ).toMatchObject({ text: words(12).trim() });
});

it("finds the letters of a page from its header, its own tag, or the bytes", async () => {
  // "日本語" in Shift_JIS.
  const japanese = Buffer.from("93fa967b8cea", "hex");
  expect(await read(japanese, "Shift_JIS")).toMatchObject({ text: "日本語" });
  expect(
    await read(Buffer.concat([Buffer.from('<meta charset="shift_jis">'), japanese])),
  ).toMatchObject({ text: "日本語" });
  expect(await read(Buffer.from("K\xe4se", "latin1"), "no-such-charset")).toMatchObject({
    text: "Käse",
  });
  expect(await read(Buffer.from("\ufeffGrüße", "utf16le"), "utf-8")).toMatchObject({
    text: "Grüße",
  });
  expect(await read(Buffer.from("PK\u0003\u0004\0\0"))).toEqual({ reason: "unsupported" });
});

it.each([
  ["an empty app", '<div id="root"></div><script src="/a.js"></script>', "needs-browser"],
  [
    "an empty app with menus around it",
    `<div>${"Menu entry ".repeat(24)}</div><div id="root"><div></div></div><script></script>`,
    "needs-browser",
  ],
  [
    "a page that asks for JavaScript",
    `<p>${words(9)}</p><noscript>You need to enable JavaScript to run this app.</noscript>`,
    "needs-browser",
  ],
  [
    "a sign-in page",
    '<h1>Sign in</h1><form><input type="password"></form><script></script>',
    "needs-sign-in",
  ],
  [
    "a check for robots",
    "<title>Just a moment...</title><p>Verify you are human</p><script>_cf_chl_opt</script>",
    "site-refused",
  ],
  ["nothing", "<title>Empty</title>", "no-text"],
])("says why it cannot read %s", async (_name, html, reason) => {
  expect(await read(html)).toEqual({ reason });
});

it("does not take a text about sign-ins, robots or a short text for one of those", async () => {
  const lesson = `<title>Build a login page</title><p>${words(30)}</p><input type="password">`;
  expect(await read(lesson)).toMatchObject({ title: "Build a login page" });
  expect(await read(`<p>${words(70)}</p><code>_cf_chl_opt</code>`)).toHaveProperty("text");
  expect(await read("<p>A short note.</p>")).toEqual({ text: "A short note.", cut: false });
});

it("keeps short rendered pages that still carry script or noscript tags", async () => {
  const withNoscript = `<p>${words(9)}</p><noscript>You need to enable JavaScript to run this app.</noscript>`;
  expect(await read(withNoscript, undefined, true)).toEqual({
    text: words(9).trim(),
    cut: false,
  });
  expect(await read('<p>Short note.</p><script src="/app.js"></script>', undefined, true)).toEqual({
    text: "Short note.",
    cut: false,
  });
  expect(
    await read('<div id="root"></div><script src="/app.js"></script>', undefined, true),
  ).toEqual({ reason: "no-text" });
  expect(
    await read(
      "<title>Just a moment...</title><p>Verify you are human</p><script>_cf_chl_opt</script>",
      undefined,
      true,
    ),
  ).toEqual({ reason: "site-refused" });
});
