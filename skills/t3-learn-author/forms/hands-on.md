# Form: `hands-on`

Applied practice, split out of the article it practices: a short brief, 2 to 4 steps, and a check that runs the learner's work.

## Contract

- `kind: hands-on`, `icon: flame` (or a domain icon), `targetApp` (inherited from `tree.json` or set to the real domain tool), and `verifierKind: shell` (or `hybrid`, `file`, or `visual-uia` when verified through an app file or rubric). Hands-on nodes are practised in the target app by default; set `handsOn: false` to opt one out.
- `prerequisites`: the article or articles this practices. `companionOf`: the main one, so the map and reader pair them.
- **Brief:** 60 to 180 words stating the situation, the expected behavior, and one example input and output. Teaching belongs in the articles before it.
- 2 to 4 `steps`, EVERY step carrying `id`, `title`, and concrete `detail` acceptance criteria mapping to observable check cases.
- **A check:** `check` runs a deterministic script under `exercises/checks/` that prints one `PASS <case>` or `FAIL <case>: <why>` line per case and exits non-zero on any failure, with no network, no installs, and well under `timeoutMs`. Office and localized apps use `fileCheck`; state no saved file shows uses `visualCheck`. Without exercises, write rubric `steps` with `verifierKind: hybrid` instead.
- `exercise`: a starter file inside the workspace with TODO stubs the learner completes.
- `misconceptionRules`: the script prints `misconception:<tag>` only when the submission shows that wrong model. Guard each one so an untouched starter stub fails cleanly and stays silent.
- `hints`: exactly four rungs in order: nudge, concept, fragment, reveal.
- `twinRep`: a near-transfer task (same concept, different scenario or data shape). Put its stub in the same exercise file under a `// Twin rep:` comment and test it under `--twin` in the same script. Solving it must never break the main check.
- Steps done in an app add version-resilient metadata so the tutor can still guide a learner whose menus moved: `intent` (what the step achieves), `shortcuts` (`Ctrl+B`, or `{ win, mac, linux, default }`), `command` (a menu-search or CLI command), `locate: { labels: [...], roles?: [...], region? }` (accessible labels to look for, such as `[Bevel, Add Modifier]`, and a coarse area such as `properties panel`), and `versionRange` when this step's path holds only for some versions.
- `fileCheck: { path, assertions }` grades a saved file with `xlsx-cell` (`cell`, `sheet?`, `formulaContains?`, `formulaEquals?`, `valueEquals?`, `tolerance?`), `docx-heading` (`level`, `textContains`), `pptx-slide` (`index`, `titleContains?`, `minBullets?`), or `text-contains` assertions; a saved file reads the same in every language. `visualCheck: { predicates, rubric? }` grades `element`, `value`, and `title` predicates over the captured window, with a `rubric` telling the tutor what to look for.

## Capstone and side drills

- **Capstone:** `role: capstone`, `icon: trophy`, and 2 or more `prerequisites` from different branches or clusters. The brief may add an architecture `mermaid` diagram and a short acceptance list; 3 or 4 steps, one per milestone. Hints point back to the articles by `[Title](#learn/<slug>)`, and the `twinRep` is a small feature extension, never a rebuild.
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
