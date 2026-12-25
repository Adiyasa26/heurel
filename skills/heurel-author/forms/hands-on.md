# Form: `hands-on`

Applied 4C/ID whole-task practice (`v0 -> v4`), split out of the concept card it practices: a short brief, 2 to 4 steps, a `parentQuestion` + `wholeTaskVersion`, and an isolated check that runs the learner's work.

## Contract

- `kind: hands-on`, `icon: flame` (or a domain icon), `targetApp` (inherited from `tree.json` or set to the real domain tool), `verifierKind: shell` (or `file`, `visual-uia`, or `hybrid`), and `verificationTier: tier1-executable` (for deterministic shell/file/UIA-predicate checks) or `tier2-causal-model` (for rubric-only steps).
- `prerequisites`: the article or articles this practices. `companionOf`: the main one (omitted on capstones).
- **Whole-task anchor (required):** set `parentQuestion` and `wholeTaskVersion` (e.g. `v0`, `v1`, ..., `v4`) so every exercise is a real slice of the end-to-end goal.
- **Brief:** 60 to 180 words stating the situation, the expected behavior, and one example input and output. Teaching belongs in the concept cards before it.
- 2 to 4 `steps`, EVERY step carrying `id`, `title`, and concrete `detail` acceptance criteria mapping to observable check cases.
- **Safe single-program check:** `check` runs ONE program with arguments (e.g. `node exercises/checks/<slug>.mjs` or `cargo test --offline --quiet display`). Shell chaining (`&&`, `;`, `|`), redirects (`<`, `>`), and command substitution (`$(...)`, backticks) are strictly forbidden and fail `learn_compile_course`. Print one `PASS <case>` or `FAIL <case>: <why>` line per case, exit non-zero on any failure, use no network, and stay well under `timeoutMs`. When a required runtime is missing, print `FAIL toolchain: ...` so the runner classifies `environment_blocked` instead of penalizing the learner.
- `exercise`: a starter file inside the workspace with TODO stubs the learner completes.
- `misconceptionRules`: the script prints `misconception:<tag>` only when the submission shows that wrong model. Guard each one so an untouched starter stub fails cleanly and stays silent.
- `hints`: exactly four rungs in order: nudge, concept, fragment, reveal.
- `twinRep`: a distinct near-transfer task (same concept, different scenario or data shape) with a **distinct** check command (e.g. `--twin`). Put its stub in the same exercise file under a `// Twin rep:` comment. Solving it must never break the main check.
- **File/API-first creative & Office apps:** grade saved files or API exports (`bpy`, `keyconfigs.user`, Figma plugin API, OOXML `fileCheck`), never pixel-scraping. Steps done in an app carry Intent Rosetta metadata: `intent`, `shortcuts` (`{ win, mac, linux, default }`), `command`, `locate: { labels, roles?, region? }`, and `versionRange`.
- `fileCheck: { path, assertions }` grades a saved file with `xlsx-cell`, `docx-heading`, `pptx-slide`, or `text-contains`. `visualCheck: { predicates, rubric? }` grades `element`, `value`, and `title` predicates over the captured window, with a `rubric` only for live state no saved file exposes.

## Capstone and side drills

- **Capstone:** `role: capstone`, `icon: trophy`, `wholeTaskVersion: "v4: ..."`, and 2 or more `prerequisites` from different branches or clusters. 3 or 4 steps, one per milestone. Hints point back to the concept cards by `[Title](#learn/<slug>)`, and the `twinRep` is a small feature extension, never a rebuild.
- **Side drill:** `role: side` for an optional drill on one article. It has exactly 1 prerequisite and no core node depends on it.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Implement Display
kind: hands-on
companionOf: display-trait
cluster: traits
icon: flame
targetApp: VS Code
verifierKind: shell
verificationTier: tier1-executable
parentQuestion: "How do inventory items print cleanly for operators instead of dumping Debug output?"
wholeTaskVersion: "v2: Format inventory items with fmt::Display"
cue: "Implement fmt::Display so your type prints itself without allocation."
exercise: exercises/src/display.rs
check:
  command: cargo test --offline --quiet display
  timeoutMs: 30000
  misconceptionRules:
    - pattern: "misconception:debug-for-display"
      tag: debug-for-display
      feedback: "`{:?}` uses Debug; `{}` needs a Display impl written for humans."
steps:
  - id: impl-display
    title: Implement `Display` for `Item`
    detail: '`Item { name: "bolt", qty: 3 }` prints `bolt x3`.'
  - id: run-check
    title: Run the check until every case passes
    detail: Ensure both main formatting cases and `--twin` order formatting report `PASS` with exit 0.
hints:
  - "What does the `{}` placeholder call on your type?"
  - "`impl fmt::Display for Item` with `fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result`."
  - '`write!(f, "{} x{}", self.name, self.qty)`'
  - "Write the impl with `write!`, return its result, and keep formatting out of `main`."
twinRep:
  prompt: "Implement `Display` for `Order` so it prints `#42 (3 items)`, reusing the same pattern."
  conceptTag: display-trait
  check: cargo test --offline --quiet display -- --twin
---

# Implement Display

Your inventory report prints `Item { name: "bolt", qty: 3 }`, which is Debug output for developers. Customers should see `bolt x3`. Implement `Display` for `Item` in `exercises/src/display.rs` so `format!("{item}")` produces that line.

Sources: [std::fmt::Display](https://doc.rust-lang.org/std/fmt/trait.Display.html)
```
