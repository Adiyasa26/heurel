# Form: `playbook`

A practical recipe off the main path: a debugging workflow, a toolchain idiom, or a lookup the learner returns to. Optional, rewarding, and never blocking.

## Contract

- `kind: playbook`, `role: side`, `icon: wrench` (or `bug`, `terminal`, `git`), exactly 1 prerequisite.
- Never listed in any `core` or `capstone` node's `prerequisites`.
- Body: when to reach for this recipe, the numbered workflow, and a quick lookup table (symptom, cause, fix).
- An optional standalone drill: with exercises enabled, a small `exercise` and `check`; otherwise 1 or 2 `steps` the learner performs (each step with `id`, `title`, and concrete `detail`).
- A `sheet` is welcome here: the lookup table, condensed to at most 80 words.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Reading borrow errors
kind: playbook
role: side
cluster: craft
icon: bug
cue: "Read the two spans: where the borrow starts, and where it conflicts."
sheet: |
  - E0382 use after move: borrow with `&` or clone deliberately.
  - E0499 two `&mut`: shrink the first borrow's scope.
  - E0502 `&` and `&mut`: finish reading before writing.
steps:
  - id: reproduce
    title: Trigger E0502 in `exercises/src/scratch.rs` and fix it
    detail: Observe the two conflicting borrow spans reported by rustc, shorten the shared borrow, and re-check cleanly.
---

# Reading borrow errors

Reach for this when `cargo build` shows a wall of red mentioning borrows.

1. Find the **first** error; later ones often cascade from it.
2. Read the labeled spans: where the borrow begins and where the conflicting use is.
3. Shrink a borrow's lifetime before reaching for `clone()`.

| Code  | Symptom                          | Usual fix                              |
| ----- | -------------------------------- | -------------------------------------- |
| E0382 | use of moved value               | borrow with `&`, or clone deliberately |
| E0499 | two mutable borrows              | end the first borrow before the second |
| E0502 | mutable while immutably borrowed | finish reading, then write             |

> [!TIP]
> `cargo build --message-format short` fits each error on one line when you are scanning many.
```
