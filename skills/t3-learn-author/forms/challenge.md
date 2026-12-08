# Form: `challenge`

Applied practice: a short brief, a starter file, and a check that runs the learner's work.

## Contract

- `kind: challenge`, `role: core`, `icon: flame`, `targetApp` (inherited from `tree.json` or explicitly set to the real domain tool), `verifierKind: shell` (or `hybrid` / `file` / `visual-uia` when verified through an app file or rubric). Challenges are hands-on by default (`handsOn: true`); set `handsOn: false` in frontmatter (or `"handsOn": false` in `course/tree.json`) to opt out, or `handsOn: true` in frontmatter to opt a specific challenge back in on a conceptual course.
- Body: a 3 to 6 sentence brief stating the situation, the expected behavior, and one example input and output. Teaching belongs in the lessons before it.
- `exercise`: a starter file inside the workspace with TODO stubs the learner completes.
- `check`: a deterministic script under `exercises/checks/` that prints one `PASS <case>` or `FAIL <case>: <why>` line per case and exits non-zero on any failure. No network, no installs, well under `timeoutMs`. Without exercises, use rubric `steps` with `verifierKind: hybrid` instead.
- `misconceptionRules`: the script prints `misconception:<tag>` only when the submission shows that wrong model. Guard each one so an untouched starter stub fails cleanly and stays silent.
- `hints`: exactly four rungs in order: nudge, concept, fragment, reveal.
- `twinRep`: a near-transfer task (same concept, different scenario or data shape). Put its stub in the same exercise file under a `// Twin rep:` comment and test it under `--twin` in the same script. Solving it must never break the main check.
- 2 to 4 `steps`, EVERY step carrying `id`, `title`, and concrete `detail` acceptance criteria mapping to observable check cases.
- Steps done in an app add version-resilient metadata so the tutor can still guide a learner whose menus moved: `intent` (what the step achieves), `shortcuts` (`Ctrl+B`, or `{ win, mac, linux, default }`), `command` (a menu-search or CLI command), `locate: { labels: [...], roles?: [...], region? }` (accessible labels to look for, such as `[Bevel, Add Modifier]`, and a coarse area such as `properties panel`), and `versionRange` when this step's path holds only for some versions.
- Office and localized apps: prefer `fileCheck: { path, assertions }` with `xlsx-cell` (`cell`, `sheet?`, `formulaContains?`, `formulaEquals?`, `valueEquals?`, `tolerance?`), `docx-heading` (`level`, `textContains`), `pptx-slide` (`index`, `titleContains?`, `minBullets?`), or `text-contains` assertions; a saved file reads the same in every language. Use `visualCheck: { predicates, rubric? }` (`element`, `value`, and `title` predicates over the captured window) only for state no file shows, with a `rubric` that tells the tutor what to look for.

## Template

```markdown title="course/nodes/<slug>/material.md"
---
title: Implement Display
kind: challenge
cluster: traits
icon: flame
targetApp: VS Code
verifierKind: shell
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
```
