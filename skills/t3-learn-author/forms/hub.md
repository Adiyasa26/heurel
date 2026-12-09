# Form: `hub`

A cluster's landmark. It answers "why does this sub-domain matter, and what is in it?" in under three minutes, then sends the learner into the cluster.

## Contract

- `kind: hub`, `role: core`, `icon: compass` (or a domain icon).
- Body: the problem this sub-domain solves, a `mermaid` map of the cluster's nodes, and what the learner can do after finishing it.
- 1 or 2 lightweight `steps` (open the workspace, skim a file, run one command). No heavy exercise and no `check`; a hub without a check is a reading node, never blocks its dependents, and defaults to non-hands-on (`handsOn: false` unless explicitly opted in with `handsOn: true` or given an exercise/check/verifier).
- `cue` required. `sheet` optional: a 3 to 5 item quick reference of the cluster's terms. Define those terms in `course/glossary.md` too; the sheet never replaces it.

## Template

````markdown title="course/nodes/<slug>/material.md"
---
title: Why ownership
kind: hub
cluster: ownership
icon: compass
cue: "Every value has one owner; ownership decides when memory is freed."
steps:
  - id: open-workspace
    title: Open `exercises/src/lib.rs`
    detail: Skim the stubs you will fill in across this cluster.
---

# Why ownership

Rust frees memory without a garbage collector. The compiler must know, at every line, who is responsible for each value. That rule is ownership.

```mermaid
flowchart LR
  map["Why ownership"] --> moves["Moves"]
  moves --> borrowing["Borrowing"]
  borrowing --> quiz["Check-in quiz"]
```

> [!NOTE]
> You will hit borrow-checker errors in this cluster. They are the compiler explaining ownership, not failing at it.

By the end of this cluster you can pass data between functions without cloning it, and read the compiler's ownership errors.
````
