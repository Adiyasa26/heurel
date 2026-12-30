# Learning taste

How a Heurel / Heurel course should feel, whatever the topic.

## Five-layer separation

Never pretend hidden prompts protect mastery. Keep responsibilities cleanly separated across five layers:

1. **Policy:** tutoring hold-back rules and mastery gates live in host policy, not in hidden markdown tricks.
2. **Blueprint:** `course/` describes the graph, compiled concept cards, wagers, and visual primitives.
3. **Workspace:** `exercises/` holds the authentic files the learner edits.
4. **Isolated Assessment:** check commands and twin-rep verifiers run through `learn_run_check` with redacted command specs when isolated.
5. **Evidence:** `.heurel-learn/` (`.t3learn/` in an older course) stores append-only evidence (wagers, check outcomes, disputes, mastery state).

## Graph shape: Discriminability Rule & 4C/ID whole tasks

- **Discriminability Rule:** split concepts into separate nodes only when they have **independent failure signatures**, never to hit an arbitrary node-count quota. Keep leaf chains to **at most 3 nodes** without convergence or a whole-task milestone, and focus depth on **4 to 5 core generators** that unlock the rest of the domain.
- **4C/ID progressive whole tasks (`v0 -> v4`):** anchor every practice node to a real slice of the whole task (`parentQuestion` + `wholeTaskVersion`), growing from a 90-second `v0` slice to a realistic `v4` capstone (never disconnected toy problems and never Day-1 production overload).
- Group the graph into 1 to 5 **clusters**, each a sub-domain with its own color, opened by a `landmark` article on multi-cluster courses. Put optional recipes in `side` articles that never block progress.

## Loop: wager, concept card, practice, transfer, review

Every core generator passes through this loop:

1. **Prediction wager:** ask the learner to commit to a verifiable prediction before reading the rule. Wagers test verifiable claims only; never hypercorrect ungraded prose.
2. **Compiled Concept Card:** one diagram or declarative visual primitive (`state-memory-diff`, `execution-timeline`, `causal-parameter-explorer`, or `data-figure`), **3 crisp invariants**, and concise prose (120 to 320 words, never a 2,000-word essay).
3. **Whole-task practice (`v0 -> v4`):** a hands-on node whose isolated check grades the learner's work.
4. **Error diagnosis:** a check that recognizes a specific wrong mental model prints `misconception:<tag>` and corrects it in one sentence. Missing toolchains report `environment_blocked`, never a learner failure.
5. **Twin transfer & spaced review:** a pass after the fragment rung requires a distinct `twinRep` check (`variant: "twin"`). Write cues and sheets that support 30-second spaced reviews.

## Experience plan: environment and evidence per node

Plan backwards from the capstone: write what the learner does unaided in the real tool at `v4`, then for each prerequisite ask what they must already be able to do. Record one row per `quiz` and `hands-on` node under `## Experience plan` in `course/LEARNING_TASTE.md`; later stages read it to stay continuous.

| Node         | Objective                  | Environment (practice -> transfer; fallback)    | First action              | Evidence                | Wrong answers rejected             |
| ------------ | -------------------------- | ----------------------------------------------- | ------------------------- | ----------------------- | ---------------------------------- |
| `fix-a-move` | Pass owned data, no clones | starter file -> VS Code project; worked example | Predict the compile error | `cargo test` + `--twin` | `.clone()` everywhere, the starter |

- **Environments:** built-in first (`quiz`, `wager`, `visualPrimitives`, deterministic checks). A generated `html-interactive` widget only when its behavior can be computed and checked independently; it models the concept and never mocks the real app's UI. The real tool wherever operating it is the skill, and for every transfer and capstone.
- **Sited guidance and fallback:** real-tool steps say where the control is (`intent`, `locate`, `shortcuts`) and name a fallback for a missing tool (a sample file to inspect, a worked example), reporting `environment_blocked` instead of pretending.
- **Checkpoints connect:** each `wholeTaskVersion` starts from the artifact the previous one produced, so the capstone assembles work the learner already did.
- **Evidence, not claims:** only a check, quiz answer, wager, or saved file counts. "I did it", an opened app, or a read page is a claim and never passes a step.
- **Reject wrong answers:** every check fails the untouched starter and at least one named plausible wrong answer (a hardcoded result, a common misconception).
- **Levels:** a wager or quiz shows understood, a hands-on check practiced, a real-tool check applied, a passing `twinRep` transferred.

## Verification Tiers

Declare `verificationTier` honestly on every node:

| Tier                 | Backed by                                                                   | Counts toward formal ownership? |
| -------------------- | --------------------------------------------------------------------------- | ------------------------------- |
| `tier1-executable`   | Deterministic shell check, OOXML/file check, or deterministic UIA predicate | Yes                             |
| `tier2-causal-model` | Prediction wager, misconception quiz, or causal-parameter-explorer rules    | Yes (for concept/memory gates)  |
| `ungraded-study-aid` | Reading notes or open-ended reflection with no verifier                     | Never                           |

Tag each checked node's dominant cognitive type in `course/LEARNING_TASTE.md` and set `cognitiveType` on the quiz or hands-on node (never on an article):

| Type        | The learner must               | Best forms                                                 |
| ----------- | ------------------------------ | ---------------------------------------------------------- |
| `memory`    | recall facts, names, shortcuts | concept card with tight `sheet`, quiz                      |
| `concept`   | predict behavior from a model  | concept card + `wager` + visual primitive, diagnostic quiz |
| `procedure` | carry out steps reliably       | `v0 -> v4` hands-on with executable check + twin rep       |
| `design`    | choose between trade-offs      | `v4` audit/build capstone, counterfactual wager            |

## Markdown craft

Articles render as editorial pages from Heurel's Markdown.

- **Callouts:** GitHub alerts, never bold-prefixed blockquotes: `> [!WARNING]` for traps, `> [!IMPORTANT]` for invariants, `> [!TIP]` for idioms, `> [!NOTE]` for background, `> [!CAUTION]` for hazards.
- **Pick the visual by its content:** numbers the learner compares go in a `data-figure`; flow, structure, or sequence goes in `mermaid`, never a Mermaid chart (`xychart-beta`, `pie`); memory, step-by-step execution, or a parameter threshold goes in `state-memory-diff`, `execution-timeline`, or `causal-parameter-explorer`; `html-interactive` is only for something the learner must manipulate. Never use ASCII boxes. Quote mermaid labels containing `&`, `()`, `[]`, or `:`. Never hardcode fills, colors, or themes.
- **Data figures (`data-figure`, Iris rules):** use `chartType` `bars`, `points`, or `paired` for real comparisons: (1) one question per figure, title states the comparison; (2) name what was measured, `unit`, and denominator (`n`); (3) place direct labels at marks rather than a distant colour-only legend; (4) never encode groups by colour alone (pair with shape, position, or label); (5) bar charts always include zero; (6) set `schematic: true` on illustrative drawings; (7) recompute numbers from the source and never invent precision; (8) always write `altText`, and add `readFirstPrompt` + `takeaway` when the learner should read the marks before seeing the explanation.
- **Interactive widgets:** use ` ```html-interactive title="Widget Title" ` only when a custom manipulative adds clarity beyond `visualPrimitives`. Keep each widget self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with Heurel theme CSS variables (`--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--accent`, `--success`, `--warning`, `--destructive`, `--chart-1`..`--chart-6`, `--radius`, `--font-sans`, `--font-mono`), fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).
- **Code:** give every fence a title in its metadata (`title="v0/stock.go"`) and show fixes as `diff` fences.
- **Math:** `$$` blocks for formulas wherever a formula is the clearest statement.
- **Active recall:** `<details><summary>Question</summary>Answer</details>`, with blank lines around the Markdown inside.
- **References:** workspace files in inline code (`exercises/<slug>.ts`); images beside `material.md`, embedded by workspace path; other nodes as `[Title](#learn/<slug>)`; external docs as `[Label](https://...)`, never bare URLs.
- **No duplicated chrome:** frontmatter `steps` render as the checklist and the stepper handles navigation. Never repeat steps under `## Your task` and never end with `Next:` links.
- **Zoom layers:** `cue` is one recall sentence of about 12 words. `sheet` is optional (at most 80 words). Terms live in `course/glossary.md`.
- **Meet the learner where they are:** use `analogies` frontmatter (`typescript`, `python`, `excel`) to bridge directly from the learner's prior background.

## Domain Adaptation Matrix

| Domain                                                                | Workspace                                                                                                                                  | Traps to target                                                                                                    | Verification                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code and systems (Go, Rust, TypeScript, Python)                       | Authentic project (`go.mod`, `Cargo.toml`, `tsconfig.json` with `strict`, `pyproject.toml`) organized as a `v0 -> v4` progression          | Zero-value absence, slice/reference aliasing, swallowed errors, map ordering, ownership, narrowing                 | `tier1-executable` single-command checks (`node exercises/checks/<slug>.mjs`, `go test`, `cargo test --offline`, `python -m pytest -q`) with distinct `--twin` transfer checks and no shell chaining                                                                       |
| 3D and creative tools (Blender, Figma)                                | **File/API-first** starter assets and structured specs: `.blend` + `bpy` inspection scripts, `keyconfigs.user` maps, Figma plugin API JSON | Unapplied scale, wrong pivot, modifier order, mode-dependent keymaps, auto-layout & constraint drift               | **File/API-first** (`bpy`, `keyconfigs.user`, Figma plugin API, OOXML) plus **Intent Rosetta** step metadata (`intent`, `shortcuts`, `command`, `locate`) for cross-tool/version migrations, never pixel-scraping; use `visualCheck` only for state no file or API exposes |
| Spreadsheets and analytics (Excel, Google Sheets, Google Analytics 4) | Realistic sample workbooks/datasets: `.xlsx`, `.csv`, or GA4 `.json` payloads with blanks, zeros, and duplicates                           | Relative vs absolute references, exact-match lookups, averages of averages, sessions vs users                      | OOXML `fileCheck` (`xlsx-cell`) and deterministic dataset scripts alongside misconception quizzes; set `targetApp` to the authentic app                                                                                                                                    |
| Math and conceptual theory (linear algebra, algorithms, architecture) | Formal causal models, worked numeric scripts, and quoted reference excerpts                                                                | Matrix multiplication order, basis confusion, off-by-one bounds, concurrency/buffer thresholds, causal confounding | **Counterfactual Perturbation Wagers** against formal causal models (`causal-parameter-explorer` with deterministic `rules`, `tier2-causal-model`) plus quoted retrieval and numeric checks; never certify formal mastery from open-ended prose                            |

When a topic spans rows, pick the row of the activity the learner practices, not the subject's label.

A math or theory course with no app to practice in sets `"target": { "surface": "concept" }`. Heurel then attaches no window and offers no screen Snap until the learner attaches one themselves.
