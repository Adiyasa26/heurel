# Form: `quiz`

A diagnostic checkpoint. T3 Learn renders the `quiz:` block as an interactive quiz, grades it in the client, and records the result as the node's check, so a quiz needs no `exercise` and no shell `check`.

## Contract

- `kind: quiz`, `role: core`, `icon: help`, `verifierKind: hybrid`.
- `quiz.passThreshold: 0.8` (a fraction; `80` also means 80%).
- 3 to 5 `questions` mixing `single-choice`, `multi-choice`, and `short-answer`. Each has a stable `id`, a `prompt`, and an `explanation` saying why the answer is right and what the wrong options reveal.
- Choice questions: 2 to 5 `options` and `correctIndices` (zero-based; `answer: 1` and `answers: [0, 2]` are accepted shorthands). `single-choice` has exactly one correct index.
- Every distractor is a real misconception. Tag the question with `misconceptionTag` (kebab-case) so a miss lands in the Mistake Journal.
- `short-answer` questions carry a `sampleAnswer` the tutor compares against.
- `steps` follow the quiz itself (each with `id`, `title`, and concrete `detail`): take it, then review the explanations of anything missed.
- Body: 2 or 3 sentences of framing. No new teaching, no `sheet`.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Ownership check-in
kind: quiz
cluster: ownership
icon: help
verifierKind: hybrid
cue: "Moves, borrows, and Copy: can you predict what compiles?"
steps:
  - id: take-quiz
    title: Answer every question without running code
    detail: Complete all choice and short-answer items and submit to score at least 80%.
  - id: review
    title: Read the explanation of each question you missed
    detail: Re-read any linked misconception note in `material.md` before unlocking the capstone.
quiz:
  passThreshold: 0.8
  questions:
    - id: string-move
      kind: single-choice
      prompt: "After `let b = a;` where `a: String`, what is `a`?"
      options:
        - A deep copy of `b`
        - Moved and unusable
        - A borrowed reference to `b`
      correctIndices: [1]
      explanation: "`String` is not `Copy`, so assignment moves it. Picking a copy means treating every type like an integer."
      misconceptionTag: move-is-copy
    - id: copy-types
      kind: multi-choice
      prompt: Which of these types are `Copy`?
      options: ["i32", "String", "bool", "Vec<u8>"]
      correctIndices: [0, 2]
      explanation: Scalars are `Copy`. Types that own heap memory are not, whatever they contain.
      misconceptionTag: copy-by-contents
    - id: two-mut
      kind: short-answer
      prompt: Why does Rust reject two simultaneous `&mut` borrows of one value?
      sampleAnswer: Two writers could change the value underneath each other, so Rust allows one writer or many readers.
      explanation: Exclusive mutable access rules out data races at compile time.
      misconceptionTag: mut-borrow-aliasing
---

# Ownership check-in

Answer from your mental model, not by running code. A miss here is cheap; it shows exactly which idea to revisit.
```
