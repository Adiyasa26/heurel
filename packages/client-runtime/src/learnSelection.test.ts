import { parseLearnBeats } from "@heurel/shared/learnBeats";
import { resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import { describe, expect, it } from "vite-plus/test";

import { buildLearnSelectionAnchor, locateLearnAnchors } from "./learnSelection.ts";

describe("buildLearnSelectionAnchor", () => {
  it("anchors a page selection to the same copy in the Markdown, or to none", () => {
    /** Selects the copy of `text` numbered `copy` on the page and returns what an edit would replace. */
    const edited = (material: string, page: string, text: string, copy = 0) => {
      let start = page.indexOf(text);
      for (let seen = 0; seen < copy; seen += 1) start = page.indexOf(text, start + 1);
      const anchor = buildLearnSelectionAnchor(material, {
        text: page,
        start,
        end: start + text.length,
        headingPath: "Tuples",
      });
      if (anchor === null) return null;
      expect(anchor.headingPath).toBe("Tuples");
      const range = resolveLearnSelectionAnchor(material, anchor)!;
      expect(range).toEqual({ start: anchor.start, end: anchor.end });
      return material.slice(0, range.start) + "@" + material.slice(range.end);
    };

    // Formatting around, and an address that repeats the word.
    const link = "A tuple.\n\nThe **first** tuple. See [a tuple](https://x.dev/tuple_(js)).\n";
    const linkPage = "A tuple.\nThe first tuple. See a tuple.\n";
    expect(edited(link, linkPage, "tuple", 1)).toBe(link.replace("** tuple", "** @"));
    expect(edited(link, linkPage, "a tuple")).toBe(link.replace("[a tuple]", "[@]"));
    expect(edited(link, linkPage, "See a tuple")).toBe("A tuple.\n\nThe **first** tuple. @.\n");
    // Marks the page does show are text, not formatting.
    expect(edited("Set `max_size` to 2 * 3.\n", "Set max_size to 2 * 3.\n", "max_size")).toBe(
      "Set `@` to 2 * 3.\n",
    );
    // Formatting inside, while a heading holds the only plain copy.
    const code = "## Narrowing with typeof\n\nNarrowing with `typeof` is safe.\n";
    const codePage = "Narrowing with typeof\nNarrowing with typeof is safe.\n";
    expect(edited(code, codePage, "Narrowing with typeof", 1)).toBe(
      "## Narrowing with typeof\n\n@ is safe.\n",
    );
    // Same surroundings, far apart in the Markdown only.
    const far =
      "Run npm test now.\n\n[docs](https://x.dev/" + "a".repeat(200) + ")\n\nRun npm test now.\n";
    const farPage = "Run npm test now.\ndocs\nRun npm test now.\n";
    expect(edited(far, farPage, "npm test", 1)).toBe(far.slice(0, -14) + "@ now.\n");
    // Fences and table rules are not on the page.
    const fence =
      "~~~ts title=total\nlet total = 1;\n~~~\n\n| total | n |\n| --- | --- |\n\n- Now add total\n";
    const fencePage = "let total = 1;\ntotal\nn\nNow add total\n";
    expect(edited(fence, fencePage, "total", 1)).toBe(fence.replace("| total", "| @"));
    expect(edited(fence, fencePage, "total", 2)).toBe(fence.replace("add total", "add @"));
    const twice = "Intro.\n\n~~~total\nGo total on.\n~~~\n\n> - Go total on.\n";
    expect(edited(twice, "Intro.\nGo total on.\nGo total on.\n", "total", 1)).toBe(
      twice.replace("> - Go total", "> - Go @"),
    );
    // The page does not show one copy and the surroundings are the same: no guess.
    expect(edited("Go on.\n\nGo on.\n\nGo on.\n", "Go on.\nGo on.\n", "Go", 1)).toBeNull();

    // A glossary term shows without its marks, and an edit takes it whole.
    const term = "A [[Closure|closure]] keeps **[[state]]** and state.\n";
    const termPage = "A closure keeps state and state.\n";
    expect(edited(term, termPage, "keeps")).toBe(term.replace("keeps", "@"));
    expect(edited(term, termPage, "state", 1)).toBe(term.replace("and state", "and @"));
    expect(edited(term, termPage, "closure")).toBe(term.replace("[[Closure|closure]]", "@"));
    expect(edited(term, termPage, "clos")).toBeNull();

    // Bold text, links, cells and tags are replaced whole or from the inside, never in half.
    const bold = "Say foo **bar baz** qux.\n";
    const boldPage = "Say foo bar baz qux.\n";
    expect(edited(bold, boldPage, "foo bar")).toBeNull();
    expect(edited(bold, boldPage, "bar")).toBe("Say foo **@ baz** qux.\n");
    expect(edited(bold, boldPage, "foo bar baz")).toBe("Say @ qux.\n");
    const table = "| total | n |\n| --- | --- |\n| 1 | 2 |\n";
    expect(edited(table, "total\nn\n1\n2\n", "total\nn")).toBeNull();
    const key = "Press <kbd>Ctrl</kbd> now.\n";
    expect(edited(key, "Press Ctrl now.\n", "Press Ctrl")).toBeNull();
    expect(edited(key, "Press Ctrl now.\n", "Ctrl")).toBe("Press <kbd>@</kbd> now.\n");

    // Marks inside code, escapes and entities are characters on the page.
    const mark = String.fromCharCode(96);
    for (const shown of ["Promise<number>", "__init__", "arr[0]", "<div>", "!done"]) {
      expect(
        edited("Use " + mark + shown + mark + " now.\n", "Use " + shown + " now.\n", shown),
      ).toBe("Use " + mark + "@" + mark + " now.\n");
    }
    expect(edited("Keep \\*this\\* &lt; b.\n", "Keep *this* < b.\n", "*this* <")).toBe(
      "Keep @ b.\n",
    );

    // A footnote stands elsewhere on the page than in the Markdown.
    const note = "A tuple[^1].\n\n[^1]: A tuple is fixed.\n\nUse a tuple here.\n";
    expect(edited(note, "A tuple1.\nUse a tuple here.\nA tuple is fixed.\n", "tuple", 1)).toBe(
      note.replace("Use a tuple", "Use a @"),
    );
    // An image's name and a code block's title are not selectable text.
    const titled =
      "![total.ts](a.png)\n\nPlease open total.ts now.\n\n~~~ts title=total.ts\nx\n~~~\n";
    expect(edited(titled, "Please open total.ts now.\nx\n", "total.ts")).toBe(
      titled.replace("open total.ts", "open @"),
    );

    // What a closed section hides is never taken for the selected text.
    const solved =
      "Fix the loop.\n\n<details>\n<summary>Solution</summary>\n\nStart at 1 to fix the loop.\n\n</details>\n\nRun it.\n";
    expect(edited(solved, "Fix the loop.\nRun it.\n", "the loop.")).toBeNull();
    const repeated = solved.replace("to fix the loop", "now. Fix the loop");
    expect(edited(repeated, "Fix the loop.\nRun it.\n", "Fix the loop.")).toBeNull();
    const hint = "## Hint\n\n<details>\n<summary>Hint</summary>\n\nUse a map.\n\n</details>\n";
    expect(edited(hint, "Hint\nUse a map.\n", "Hint")).toBe(hint.replace("## Hint", "## @"));

    const keys = "Press <kbd>Ctrl</kbd> or <b>Cmd</b> now.\n";
    expect(edited(keys, "Press Ctrl or Cmd now.\n", "Ctrl or Cmd")).toBeNull();
    const prompt = "> [!TIP]\n> ~~~py\n> >>> 1 + 1\n> ~~~\n";
    expect(edited(prompt, ">>> 1 + 1\n", ">>> 1 + 1")).toBe(prompt.replace(">>> 1 + 1", "@"));
    expect(edited("Use 5&nbsp;% now.\n", "Use 5\u00a0% now.\n", "%")).toBe("Use 5&nbsp;@ now.\n");

    const long = "a".repeat(20_001);
    expect(edited(long, long, long)).toBeNull();
  });
});

describe("locateLearnAnchors", () => {
  const select = (page: string, text: string, from = 0) => {
    const start = page.indexOf(text, from);
    return { text: page, start, end: start + text.length };
  };
  const shownAt = (page: string, place: { start: number; end: number } | null | undefined) =>
    place ? page.slice(place.start, place.end) : place;

  it("finds a note's passage on the page again, formatting and all", () => {
    const material = "Say foo **bar baz** qux.\n\nSay [[Lead|lead]] and `x = 1` twice.\n";
    const page = "Say foo bar baz qux.\nSay lead and x = 1 twice.";
    // Half a bold phrase cannot be edited, but a note on it takes in the whole phrase.
    const half = buildLearnSelectionAnchor(material, select(page, "foo bar"), { purpose: "note" })!;
    const mixed = buildLearnSelectionAnchor(material, select(page, "lead and x = 1"))!;
    const gone = { ...mixed, text: "not there", prefix: "", suffix: "" };
    expect(half.text).toBe("foo **bar baz**");
    expect(
      locateLearnAnchors(material, page, [half, mixed, gone]).map((place) => shownAt(page, place)),
    ).toEqual(["foo bar baz", "lead and x = 1", null]);
  });

  it("keeps a repeated passage in its own beat", () => {
    const material = "Buy early.\n\n+++\n\nThen buy early again.\n";
    const first = { start: 0, end: 12 };
    const second = { start: 16, end: material.length };
    const page = "Then buy early again.";
    const anchor = buildLearnSelectionAnchor(material, select(page, "early"), { within: second })!;
    expect(anchor.start).toBe(material.lastIndexOf("early"));
    expect(shownAt(page, locateLearnAnchors(material, page, [anchor], second)[0])).toBe("early");
    expect(locateLearnAnchors(material, "Buy early.", [anchor], first)).toEqual([null]);
  });

  it("anchors a word that the beat's stage holds too", () => {
    const material = [
      "The owner waits.",
      "+++",
      "```stage code ts",
      "let owner = value;",
      "```",
      "The owner holds the text.",
    ].join("\r\n");
    const beat = parseLearnBeats(material).beats[1]!;
    const page = "The owner holds the text.";
    const anchor = buildLearnSelectionAnchor(material, select(page, "owner"), { within: beat })!;
    expect(anchor.start).toBe(material.lastIndexOf("owner"));
    expect(shownAt(page, locateLearnAnchors(material, page, [anchor], beat)[0])).toBe("owner");
  });
});
