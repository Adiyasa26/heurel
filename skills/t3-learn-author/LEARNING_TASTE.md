# Learning taste

How a T3 Learn course should feel, whatever the topic.

## Map: micro, deep, branching

- Group the graph into 2 to 5 **clusters**, each a sub-domain with its own color. A learner should name every cluster after one glance at the map.
- Open each cluster with a `landmark` article that says why this sub-domain matters and maps its nodes.
- Keep nodes **micro**: one idea per article, read in 1 to 3 minutes. Practice is never folded into an article; it is a `hands-on` node right after it. Many small nodes tame a complex topic better than a few long chapters.
- Grow the tree **deep and branching**, not long and single-file: siblings fan out from a landmark, quizzes and hands-on nodes merge branches, and clusters converge on a capstone. Put recipes in `side` articles that never block progress.

## Loop: diagnose, explain, practice, review

Every concept passes through this loop, spread across nodes rather than crammed into one:

1. **Diagnostic:** find out what the learner already believes. A quiz early in a cluster surfaces misconceptions before they harden.
2. **Explain:** a concrete problem first, then the rule that solves it, then one worked example.
3. **Feynman check:** the learner restates the idea. Use a `<details>` self-check or a short-answer quiz question.
4. **Practice:** a hands-on node whose check runs the learner's work.
5. **Error diagnosis:** a check that recognizes a specific wrong mental model prints `misconception:<tag>` and corrects it in one sentence.
6. **Review:** T3 Learn schedules owned nodes for spaced review. Write cues and sheets that make a 30-second review possible.

Tag each node's dominant cognitive type in `course/LEARNING_TASTE.md`, set it as `cognitiveType` in the frontmatter of the quiz or hands-on node that checks it (never on an article), and match the form to it:

| Type        | The learner must               | Best forms                                                  |
| ----------- | ------------------------------ | ----------------------------------------------------------- |
| `memory`    | recall facts, names, shortcuts | article with a tight `sheet`, quiz                          |
| `concept`   | predict behavior from a model  | article with a diagram, quiz with misconception distractors |
| `procedure` | carry out steps reliably       | hands-on, side recipe article                               |
| `design`    | choose between trade-offs      | capstone, short-answer quiz                                 |

## Mastery and load

- **First win in Tier 0:** a beginner or explorer makes something real before reading anything long. The first Tier 0 node is small enough to finish in about 10 minutes and ends in an output they can see: a total that appears, a cube that renders, a test that turns green. Reference tables, history, and tours of every option wait until after it.
- Climb Bloom's levels across the course: remember and understand in articles, apply in hands-on nodes, analyze in quizzes and debugging recipes, create in capstones.
- A node is done when its check passes, not when it has been read. Hints are a ladder (nudge, concept, fragment, reveal); a pass after the fragment rung still needs the twin rep.
- Respect cognitive load: introduce at most one new term per paragraph, never teach two new ideas in one example, and cut every sentence that does not change what the learner can do.
- Distractors come from real misconceptions, never from jokes or obviously wrong answers. Each wrong option should be what someone with a specific wrong model would pick, and its explanation names that model.

## Markdown craft

Articles render as editorial pages from T3 Code's Markdown.

- **Callouts:** GitHub alerts, never bold-prefixed blockquotes: `> [!WARNING]` for traps, `> [!IMPORTANT]` for invariants, `> [!TIP]` for idioms, `> [!NOTE]` for background, `> [!CAUTION]` for hazards.
- **Diagrams:** `mermaid` instead of ASCII boxes. Quote labels containing `&`, `()`, `[]`, or `:`, as in `A["parse(input): Result"]`. Never hardcode fills, colors, or themes: light and dark themes must both work.
- **Interactive widgets:** use ` ```html-interactive title="Widget Title" ` fenced blocks for intuition-building manipulatives (sliders, formula or matrix sandboxes, interactive steppers). Keep each widget self-contained inline HTML/CSS/JS with zero external network or CDN URLs (the sandbox CSP blocks all network access), styled with T3 theme CSS variables (`--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--accent`, `--success`, `--warning`, `--destructive`, `--chart-1`..`--chart-6`, `--radius`, `--font-sans`, `--font-mono`), fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).
- **Code:** give every fence a title in its metadata (`title="src/lib.rs"`, `title="Compile error: E0382"`) and show fixes as `diff` fences.
- **Math:** `$$` blocks for formulas wherever a formula is the clearest statement.
- **Active recall:** `<details><summary>Question</summary>Answer</details>`, with blank lines around the Markdown inside.
- **References:** workspace files in inline code (`exercises/<slug>.ts`); images beside `material.md`, embedded by workspace path (`course/nodes/<slug>/diagram.png`); other nodes as `[Title](#learn/<slug>)`; external docs as `[Label](https://...)`, never bare URLs.
- **No duplicated chrome:** a hands-on node's frontmatter `steps` render as the checklist and the stepper handles navigation. Never repeat steps under `## Your task` and never end with `Next:` links.
- **Zoom layers:** `cue` is one recall sentence of about 12 words. `sheet` is optional: at most 80 words of scannable reference, written only when it beats the derived one, and usually left out of quizzes and hands-on nodes. Terms live in `course/glossary.md`.
- **Meet the learner where they are:** when their stated background maps onto a supported lens, an article's `analogies` frontmatter bridges each idea in one line (`typescript`, `python`, or `excel`).

## Domain Adaptation Matrix

| Domain                                                                | Workspace                                                                                                                                             | Traps to target                                                                                                      | Verification                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code and systems (Rust, TypeScript, Go, Python)                       | A real project the editor understands: `Cargo.toml`, `tsconfig.json` with `strict`, `go.mod`, or `pyproject.toml`, one module per node                | Ownership and lifetimes, narrowing, nil and error handling, mutable defaults, async ordering                         | Deterministic tests (`cargo test --offline`, `node exercises/checks/<slug>.mjs`, `go test`, `python -m pytest -q`) printing one `PASS`/`FAIL` line per case                                                                                                             |
| 3D and creative tools (Blender, Figma)                                | Inspectable starter assets and written specs: a `.blend` or exported scene spec, a Figma frame/variable spec, reference diagrams beside `material.md` | Unapplied scale, wrong pivot, modifier order, hotkeys that differ by mode, constraints and auto-layout surprises     | Set `targetApp` to the real app (`Blender`, `Figma`). Use `verifierKind: hybrid`, `visual-uia`, or `file` (for real exported specs/scripts when no app CLI is installed), plus diagnostic quizzes, and never disguise a GUI course as a generic TypeScript coding drill |
| Spreadsheets and analytics (Excel, Google Sheets, Google Analytics 4) | Realistic sample datasets: `.csv`, `.xlsx`, or exported GA4 `.json` payloads with messy rows, blanks, and duplicates                                  | Relative vs absolute references, `VLOOKUP` exact match, averages of averages, sessions vs users, attribution windows | Set `targetApp` to the real tool (`Microsoft Excel / Google Sheets`, `Google Analytics 4`). Use Node/Python scripts that inspect saved `.xlsx`/`.csv`/JSON payloads alongside quizzes and rubric steps (`hybrid` or `file`/`shell`)                                     |
| Math and conceptual theory (linear algebra, algorithms)               | Small numeric scripts and worked notebooks under `exercises/`                                                                                         | Order of matrix multiplication, basis confusion, off-by-one bounds, best vs worst case                               | `$` notation and geometric `mermaid` mental models in articles, diagnostic quizzes, and numeric verification scripts with tolerances                                                                                                                                    |

When a topic spans rows, pick the row of the activity the learner practices, not the subject's label.

A math or theory course with no app to practice in sets `"target": { "surface": "concept" }`. T3 Learn then attaches no window and offers no screen Snap until the learner attaches one themselves, such as a graphing calculator.
