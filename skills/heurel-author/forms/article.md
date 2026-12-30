# Form: `article` (Compiled Concept Card)

One failure-bearing concept as a **Compiled Concept Card**: 1 diagram or declarative visual primitive, 3 crisp invariants, and concise prose read in 1 to 3 minutes (never a 2,000-word essay).

## Contract

- `kind: article`, `icon: book` (or a domain icon). `role: core` by default.
- **Compiled Concept Card budget:** 120 to 320 words of body, never more than 420. At most 2 `##` headings, 2 code fences, **3 crisp invariants**, and **1 diagram or declarative visual primitive**. More than that is two ideas: split them into two articles by the Discriminability Rule.
- **Title:** at most 32 characters, 2 to 4 words, never two ideas joined by "and" or "&".
- **Whole-task anchor:** set `parentQuestion` (the real problem this concept answers) and `wholeTaskVersion` (e.g. `v0`, `v1`) so the concept never floats free of the task.
- **Wager (verifiable claims only):** attach frontmatter `wager` (`id`, `prompt`, `codeSnippet?`, `language?`, `options`, `correctOptionId`, `explanation`, `verificationTier`, `conceptTag?`, `misconceptionTag?`) whenever a concrete prediction can expose a misconception before reading. Never use wagers to hypercorrect ungraded prose.
- **Visual primitives:** prefer frontmatter `visualPrimitives` (`state-memory-diff`, `execution-timeline`, `causal-parameter-explorer`, or `data-figure`) for memory layout, execution flow, causal thresholds, or quantitative comparisons. An article that argues from numbers carries a `data-figure` (see below) as its one visual, in place of the template's Mermaid diagram.
- **Verification Tier:** set `verificationTier: tier2-causal-model` when the article carries a `wager` or a ruled `causal-parameter-explorer`; set `ungraded-study-aid` when it carries neither.
- **No practice here:** no `steps`, `check`, `fileCheck`, `visualCheck`, `exercise`, `hints`, `twinRep`, or `quiz`. Practice goes in a `hands-on` node that lists this article in `prerequisites` and `companionOf`.
- `summary` (required): one sentence, at most 110 characters, naming what the learner can predict or avoid after reading.
- `cue` (required): a different sentence from `summary`, about 12 words.
- `sheet`: optional, at most 80 words, only when it beats the derived one.
- `analogies`: optional `{ typescript?, python?, excel? }`, one line each (at most 240 characters). Bridge from the learner's stated background when the counterpart is true; omit misleading lenses.
- Never set `cognitiveType` on an article. Put it on the quiz or hands-on node that checks the idea.
- Any `html-interactive` block must be self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with Heurel theme CSS variables, fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).

## Landmark and side articles

- `landmark: true` marks the article that opens a cluster: why the sub-domain matters, then three bullets starting "After this cluster you can…". Use `icon: compass`.
- `role: side` marks an optional recipe off the main path (debugging workflow, toolchain idiom, lookup table). It has exactly 1 prerequisite and no core node depends on it.

## Beat lessons

Write continuous prose by default. Set `format: beats` only when a code listing must stay on screen while the prose walks through it line by line (`+++` separates beats; ` ```stage <kind> ` pins content to the stage).

`[[term]]` or `[[term|label]]` links a definition from `course/glossary.md`, shown without a model call.

## Data figure

Add this to an article's frontmatter when its point is a comparison of numbers:

```yaml
visualPrimitives:
  - kind: data-figure
    id: worst-case-comparisons
    title: Binary search needs far fewer comparisons
    question: How many comparisons can each search need in a sorted list of 1,000 names?
    unit: comparisons
    chartType: bars
    items:
      - label: Linear search
        value: 1000
      - label: Binary search
        value: 10
    altText: Two bars from zero. Linear search needs up to 1,000 comparisons, binary search up to 10.
    sourceNote: "Counted for n = 1,000: linear n, binary floor(log2 n) + 1."
    readFirstPrompt: About how many times fewer comparisons does binary search need here?
    takeaway: About 100 times fewer, because each comparison halves the names that are left.
```

Use your lesson's real numbers, or set `schematic: true`. A figure that breaks one of these rules is hidden or fails the compile report:

- Values and `denominator` are plain numbers: `value: 12.5`. Units, ids, groups, and labels (also `beforeLabel` and `afterLabel`) are text, so quote a symbol or a number: `unit: "%"`, `group: "2026"`.
- Give 1 to 60 items across all groups; plot summaries or a stated sample of larger data.
- `bars` items are `{ label, value }` with an optional `group` and `denominator` (a whole number, at least 1). When values mix signs, explain it in `sourceNote`.
- `points` items are `{ label, value }`, one per observation, with an optional `group` naming the series. Put sample sizes in `sourceNote`.
- `paired` items are `{ id, label, before, after }` with a unique `id`, and `beforeLabel` and `afterLabel` on the figure. Write a missing end as `null`; at least one item needs both.

## Template

````markdown title="course/nodes/<slug>/material.md"
---
title: Moves
kind: article
cluster: ownership
icon: book
summary: "Predict when assignment moves a value."
cue: "Assigning a non-Copy value moves it; the old binding becomes unusable."
parentQuestion: "Why did handing a String to a helper make the caller's binding fail to compile?"
wholeTaskVersion: "v0: Pass owned inventory strings without cloning"
verificationTier: tier2-causal-model
wager:
  id: rust-string-move-wager
  prompt: 'After `let b = a;` where `a` is a `String`, what happens on `println!("{a}")`?'
  codeSnippet: |
    let a = String::from("crate");
    let b = a;
    println!("{a}");
  language: rust
  options:
    - id: prints
      label: Prints "crate" because both bindings point to the same text
    - id: compile-error
      label: Compile error because ownership moved to b
  correctOptionId: compile-error
  explanation: "`String` is not `Copy`, so assignment moves ownership to `b` and invalidates `a`."
  verificationTier: tier2-causal-model
  conceptTag: rust-moves
  misconceptionTag: move-is-copy
---

# Moves

You hand a `String` to a function, then try to print it, and the compiler refuses. The value was **moved**: every value has one [[owner]], and `let b = a;` makes `b` the owner.

## Three invariants

1. Every heap-owning value has exactly one owner at a time.
2. Assigning a non-`Copy` value transfers ownership and invalidates the previous binding.
3. Borrowing (`&a`) grants temporary read access without moving ownership.

```mermaid
flowchart LR
  a["a: String"] -- "let b = a;" --> b["b: String"]
  a -. "unusable after move" .-> x["a"]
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

Sources: [What Is Ownership?](https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html), [References and Borrowing](https://doc.rust-lang.org/book/ch04-02-references-and-borrowing.html)
````
