# Form: `quiz`

A diagnostic checkpoint where branches meet. T3 Learn renders the `quiz:` block as an interactive quiz, grades it in the client, and records the result as the node's check, so a quiz needs no `exercise`, no shell `check`, and no `steps`.

## Contract

- `kind: quiz`, `icon: help`, `verifierKind: hybrid`, `verificationTier: tier2-causal-model`.
- `quiz.passThreshold`: `0.75` for 4 questions and `0.66` for 3, so one miss still passes. Memory nodes stay at `0.9`. A fraction; `75` also means 75%.
- 3 or 4 `questions`, each aimed at one named misconception from the concept cards before it, mixing `single-choice`, `multi-choice`, and `short-answer`. Each has a stable `id`, a `prompt`, and an `explanation`.
- **Counterfactual & verifiable:** frame questions around concrete predictions or perturbations against a clear model. Never certify formal mastery solely from ungraded open-ended prose; `short-answer` items are diagnostic probes backed by `sampleAnswer` and quoted model criteria.
- `explanation`: start with why the right answer holds, then one sentence per distractor: "If you picked X, you were treating Y as Z."
- Choice questions: 2 to 5 `options` and `correctIndices` (zero-based). `single-choice` has exactly one correct index.
- Every distractor is what someone holding a specific wrong model would pick. Tag the question with `misconceptionTag` (kebab-case) so a miss lands in the Mistake Journal.
- Body: 1 or 2 sentences of framing. No new teaching, no `sheet`.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Ownership check-in
kind: quiz
cluster: ownership
icon: help
verifierKind: hybrid
verificationTier: tier2-causal-model
cue: "Moves, borrows, and Copy: can you predict what compiles?"
quiz:
  passThreshold: 0.66
  questions:
    - id: string-move
      kind: single-choice
      prompt: "After `let b = a;` where `a: String`, what is `a`?"
      options:
        - A deep copy of `b`
        - Moved and unusable
        - A borrowed reference to `b`
      correctIndices: [1]
      explanation: "`String` is not `Copy`, so assignment moves it. If you picked a deep copy, you were treating every type like an integer. If you picked a reference, you were treating assignment as a borrow."
      misconceptionTag: move-is-copy
    - id: copy-types
      kind: multi-choice
      prompt: Which of these types are `Copy`?
      options: ["i32", "String", "bool", "Vec<u8>"]
      correctIndices: [0, 2]
      explanation: "Scalars are `Copy`; types that own heap memory are not, whatever they contain. If you picked `Vec<u8>`, you were treating a container as `Copy` because its elements are."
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
