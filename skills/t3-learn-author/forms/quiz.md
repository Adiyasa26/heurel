# Form: `quiz`

A diagnostic checkpoint where branches meet. T3 Learn renders the `quiz:` block as an interactive quiz, grades it in the client, and records the result as the node's check, so a quiz needs no `exercise`, no shell `check`, and no `steps`.

## Contract

- `kind: quiz`, `icon: help`, `verifierKind: hybrid`.
- `quiz.passThreshold: 0.8` (a fraction; `80` also means 80%).
- 3 or 4 `questions`, each aimed at one named misconception from the articles before it, mixing `single-choice`, `multi-choice`, and `short-answer`. Each has a stable `id`, a `prompt`, and an `explanation` saying why the answer is right and which wrong model each distractor reveals.
- Choice questions: 2 to 5 `options` and `correctIndices` (zero-based; `answer: 1` and `answers: [0, 2]` are accepted shorthands). `single-choice` has exactly one correct index.
- Every distractor is what someone holding a specific wrong model would pick. Tag the question with `misconceptionTag` (kebab-case) so a miss lands in the Mistake Journal.
- `short-answer` questions carry a `sampleAnswer` the tutor compares against.
- Body: 1 or 2 sentences of framing. No new teaching, no `sheet`.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Ownership check-in
kind: quiz
cluster: ownership
icon: help
verifierKind: hybrid
cue: "Moves, borrows, and Copy: can you predict what compiles?"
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
