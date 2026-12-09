# Form: `article`

One idea, read in 1 to 3 minutes as continuous prose.

## Contract

- `kind: article`, `icon: book` (or a domain icon). `role: core` by default.
- **Budget:** 120 to 320 words of body, never more than 420. At most 2 `##` headings, 2 code fences, and 1 diagram or widget. More than that is two ideas: split them into two articles.
- **Title:** at most 32 characters, 2 to 4 words, never two ideas joined by "and" or "&".
- Body in this order: the concrete problem, the rule that solves it, one worked example (titled fences, a `mermaid` diagram, a `$$` formula, or an ` ```html-interactive title="Widget Title" ` manipulative such as a slider or formula sandbox), one `> [!WARNING]` trap, and one `<details><summary>` self-check.
- **No practice here:** no `steps`, `check`, `fileCheck`, `visualCheck`, `exercise`, `hints`, `twinRep`, or `quiz`. Practice goes in a `hands-on` node that lists this article in `prerequisites` and `companionOf`; a check-in goes in a `quiz` node.
- `summary` (required): one sentence, at most 110 characters, naming what the learner can do or predict after reading. Write "Predict when assignment moves a value", not "This article covers moves". It is the lede under the title.
- `cue` (required): a different sentence from `summary`, about 12 words. It is the rule itself, shown at the end of the article as "Keep this".
- `sheet`: optional, at most 80 words, only when it beats the derived one.
- `analogies`: optional `{ typescript?, python?, excel? }`, one line each (at most 240 characters). Fill the lens that matches the learner's stated background when the idea has a true counterpart there, as for a TypeScript developer learning Go; leave out any lens that would mislead.
- Never set `cognitiveType` on an article. Put it on the quiz or hands-on node that checks the idea. An article with a cognitive type locks everything after it.
- Any `html-interactive` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with T3 theme CSS variables (`--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--accent`, `--success`, `--warning`, `--destructive`, `--chart-1`..`--chart-6`, `--radius`, `--font-sans`, `--font-mono`), fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px). A self-grading widget posts `window.parent.postMessage({ type: "t3-learn:result", passed, summary, criteria? }, "*")`: `passed` is a boolean, `summary` one sentence of at most 500 characters, `criteria` optional `{ label, passed, detail? }` rows, and the whole message under 2 KB. The learner confirms it before it is recorded.

## Landmark and side articles

- `landmark: true` marks the article that opens a cluster: why the sub-domain matters, then three bullets starting "After this cluster you can…". The map already shows the nodes; do not draw them again. Use `icon: compass`.
- `role: side` marks an optional recipe off the main path: a debugging workflow, a toolchain idiom, or a lookup table (symptom, cause, fix). It has exactly 1 prerequisite and no core node depends on it.

## Beat lessons

Write continuous prose. Set `format: beats` only when the learner asks for it, or when a code listing must stay on screen while the prose walks through it line by line.

- Separate beats with a `+++` line. A beat opening with a `#` to `###` heading starts a new section.
- A ` ```stage <kind> ` fence puts `code` (add the language: ` ```stage code rust `), `formula`, `mermaid`, `image`, or `html-interactive` on the stage. Later beats keep it until another stage fence replaces it.
- Modifiers go in the fence info: `focus=L3-L5` (or an identifier, `focus=total`) highlights lines or a symbol, `dim` fades everything outside the focus, and `reveal=L1-L4` shows only those parts so far.

`[[term]]` or `[[term|label]]` links a definition from `course/glossary.md`, shown without a model call.

## Template

````markdown title="course/nodes/<slug>/material.md"
---
title: Moves
kind: article
cluster: ownership
icon: book
summary: "Predict when assignment moves a value."
cue: "Assigning a non-Copy value moves it; the old binding becomes unusable."
---

# Moves

You hand a `String` to a function, then try to print it, and the compiler refuses. The value was **moved**: every value has one [[owner]], and `let b = a;` makes `b` the owner.

```mermaid
flowchart LR
  a["a: String"] -- "let b = a;" --> b["b: String"]
  a -. "unusable after move" .-> x["a"]
```

```rust title="src/main.rs"
let a = String::from("crate");
let b = a;
println!("{a}");
```

```diff title="Fix: borrow instead of moving"
-let b = a;
+let b = &a;
 println!("{a}");
```

> [!WARNING]
> `Copy` types never move, so the same code with `i32` compiles. Do not generalize from integers.

<details><summary>Does <code>let v2 = v;</code> move a <code>Vec&lt;i32&gt;</code>?</summary>

Yes. `Vec` owns heap memory and is not `Copy`, even though its elements are.

</details>
````
