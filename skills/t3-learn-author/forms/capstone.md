# Form: `capstone`

Synthesis: a cohesive project that composes two or more prerequisites from different branches into one realistic artifact.

## Contract

- `kind: capstone`, `role: capstone`, `icon: trophy`, `targetApp` (inherited or explicit), and 2 or more `prerequisites` from different branches or clusters.
- Body, kept brief: the goal in one paragraph, an architecture `mermaid` diagram, a crisp specification, and acceptance criteria as a short list. No new teaching.
- `exercise` and a deterministic (or `hybrid`) `check` covering every acceptance criterion, one `PASS`/`FAIL` line each. Build or warm the toolchain while authoring so the check stays well under `timeoutMs`.
- `hints`: four rungs, pointing back to the prerequisite nodes by `[Title](#learn/<slug>)`.
- `twinRep`: a small, unassisted feature extension of the same project, never a rebuild.
- 3 to 5 `steps`, EVERY step carrying `id`, `title`, and concrete `detail` acceptance criteria (one per milestone).

## Template

````markdown title="course/nodes/<slug>/material.md"
---
title: Inventory CLI
kind: capstone
role: capstone
cluster: craft
icon: trophy
targetApp: VS Code
verifierKind: shell
cue: "Parse, transform, and report owned data without a single clone."
exercise: exercises/src/inventory.rs
check:
  command: cargo test --offline --quiet inventory
  timeoutMs: 30000
steps:
  - id: parse
    title: Parse `data/inventory.csv` into `Vec<Item>`
    detail: Valid rows produce typed `Item` values while malformed lines warn and continue.
  - id: restock
    title: Restock items below their threshold, borrowing mutably
    detail: "`restock(&mut items, 5)` updates quantities in place with zero `.clone()` calls."
  - id: report
    title: Print the report through `Display`
    detail: Output is sorted ascending by name with one `name xqty` line per item.
hints:
  - "Which function owns the items, and which ones only need to look?"
  - "Parse into owned `Item`s once; pass `&[Item]` to readers and `&mut [Item]` to `restock`. See [Borrowing](#learn/borrowing)."
  - "`fn restock(items: &mut [Item], min: u32) { for item in items.iter_mut() { /* ... */ } }`"
  - 'Parse, then `restock(&mut items, 5)`, then `for item in &items { println!("{item}") }`.'
twinRep:
  prompt: "Add a `--low-only` flag that prints only items still below threshold after restocking."
  conceptTag: inventory-cli
  check: cargo test --offline --quiet inventory -- --twin
---

# Inventory CLI

Build the command-line report your warehouse team asked for: read a CSV, restock what is low, and print a clean report.

```mermaid
flowchart LR
  csv["data/inventory.csv"] --> parse["parse(): Vec of Item"]
  parse --> restock["restock(&mut [Item])"]
  restock --> report["report(&[Item]) via Display"]
```

**Acceptance criteria**

- Parses every valid row and skips malformed ones with a warning.
- Restocks to the threshold without cloning any `Item`.
- Prints one `name xqty` line per item, sorted by name.
````
