# Form: `lesson`

One micro-concept, read and practiced in 3 to 7 minutes.

## Contract

- `kind: lesson`, `role: core`, `icon: book` (or a domain icon).
- Body in this order: the concrete problem, a visual (`mermaid` diagram, `$$` formula, or an inline ` ```html-interactive title="Widget Title" ` manipulative such as a slider, formula/matrix sandbox, or interactive stepper), one worked example in titled fences, one `> [!WARNING]` trap, and one `<details><summary>` active-recall check.
- Any `html-interactive` block must be self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with T3 theme CSS variables (`--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--accent`, `--success`, `--warning`, `--destructive`, `--chart-1`..`--chart-6`, `--radius`, `--font-sans`, `--font-mono`), fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).
- `cue`: about 12 words. `sheet`: optional, at most 80 words, only when it beats the derived one.
- `analogies`: optional `{ typescript?, python?, excel? }`, one line each (at most 240 characters). Fill the lens that matches the learner's stated background when the idea has a true counterpart there, as for a TypeScript developer learning Go; leave out any lens that would mislead.
- 1 to 3 `steps`. Conceptual lessons without an `exercise`, `check`, or `verifierKind` default to non-hands-on; with exercises enabled, a lesson may carry a small `exercise` and `check` (which makes it hands-on by default); anything larger is a `challenge`. Use optional `handsOn: true | false` in frontmatter to override.
- `cognitiveType`: optional `memory`, `concept`, `procedure`, or `design`, matching the table in `LEARNING_TASTE.md`. A node with one is graded by its quiz or an external check, so it needs no command.
- A self-grading widget posts `window.parent.postMessage({ type: "t3-learn:result", passed, summary, criteria? }, "*")`: `passed` is a boolean, `summary` one sentence of at most 500 characters, `criteria` optional `{ label, passed, detail? }` rows, and the whole message under 2 KB. The learner confirms it before it is recorded. A host with exercise parameters posts `{ type: "t3-learn:seed", seed }` to the widget after it loads; a widget listens for it but works without it.

## Beat lessons

Set `format: beats` to step a lesson beside a sticky stage instead of one long scroll.

- Separate beats with a `+++` line. A beat opening with a `#` to `###` heading starts a new section.
- A ` ```stage <kind> ` fence puts `code` (add the language: ` ```stage code rust `), `formula`, `mermaid`, `image`, or `html-interactive` on the stage. Later beats keep it until another stage fence replaces it.
- Modifiers go in the fence info: `focus=L3-L5` (or an identifier, `focus=total`) highlights lines or a symbol, `dim` fades everything outside the focus, and `reveal=L1-L4` shows only those parts so far. A stage fence with no body (` ```stage focus=L8 dim `) keeps the current stage and changes only its modifiers.
- `[[term]]` or `[[term|label]]` links a definition from `course/glossary.md`, written as `## Term` sections or `- **Term**: definition` bullets, shown without a model call.

## Template

````markdown title="course/nodes/<slug>/material.md"
---
title: Moves
kind: lesson
cluster: ownership
icon: book
cue: "Assigning a non-Copy value moves it; the old binding becomes unusable."
sheet: |
  - `let b = a;` moves `a` unless its type is `Copy`.
  - Scalars (`i32`, `bool`, `char`) are `Copy`; `String` and `Vec` are not.
  - Passing by value moves too; pass `&a` to lend instead.
steps:
  - id: predict
    title: Predict which line fails to compile
    detail: Read the example before running it.
---

# Moves

You hand a `String` to a function, then try to print it, and the compiler refuses. The value was **moved**.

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
