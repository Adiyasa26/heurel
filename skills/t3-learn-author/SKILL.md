---
name: t3-learn-author
description: Author or expand a T3 Learn course (`course/tree.json` plus `course/nodes/<slug>/material.md`) as a deep, branching DAG of micro nodes in three kinds (article, quiz, hands-on) with deterministic checks. Use when asked to generate, expand, or restructure a T3 Learn course on any topic.
---

# T3 Learn course authoring

A T3 Learn course is plain files in the learner's workspace. T3 Learn reads `course/tree.json` for the graph and `course/nodes/<slug>/material.md` for each node, and keeps the learner's progress in `.t3learn/`. Never touch `.t3learn/`. Never touch `AGENTS.md`.

Every node is one of three kinds:

- `article`: one idea in 120 to 320 words of continuous prose. Never steps, checks, or exercises.
- `quiz`: 3 or 4 questions aimed at named misconceptions, where branches meet.
- `hands-on`: a 60 to 180 word brief, 2 to 4 steps, and a check, practising the article it names in `companionOf`.

Work in four phases. Finish each before starting the next.

## 1. Taste

Read `LEARNING_TASTE.md` in this pack, then study how practitioners of the topic actually work: its vocabulary, canonical tools, the mistakes beginners make, and how experts check their own work. Write `course/LEARNING_TASTE.md`: one short page tailored to this topic, the learner's level, and the tools installed on this machine. It records the clusters you chose, the misconceptions you will target, the verification strategy, and any Domain Adaptation Matrix row you follow. Every node you write later must agree with it.

## 2. Tree

Write `course/tree.json` by `forms/tree.md`, then check it before writing any node: the shape quotas for the course size (node count, depth, fan-outs, merges, longest run), 2 to 5 color clusters each opened by a `landmark` article, 1 or 2 roots, a transitively reduced DAG, every practice split into its own `hands-on` node, and a converging capstone. Fix the tree until it passes. Set a top-level `target` (`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }`) plus the legacy `targetApp` string naming the authentic tool learners use, and `"handsOn": false` for conceptual or reading-only courses.

## 3. Nodes

- Write `course/nodes/<slug>/material.md` for every node by the form matching its `kind`: `forms/article.md`, `forms/quiz.md`, or `forms/hands-on.md`. Keep each within its budget; when an article runs long, split it in the tree and write two.
- **First win in Tier 0:** for a `beginner` course or an `explorer` learner, the first Tier 0 hands-on node ends in a concrete thing the learner made (a formula that totals a column, a beveled cube, a passing test) within about 10 minutes, before any heavy reference material.
- **Version-resilient steps:** steps done in an app carry `intent` (what the step achieves, whatever the menu looks like) plus whichever of `shortcuts`, `command`, `locate`, and `versionRange` apply (see `forms/hands-on.md`), so the tutor can translate a control that moved or was renamed.
- **Glossary:** write `course/glossary.md`, one `## Term` section (or `- **Term**: definition` bullet) per term the course introduces. Articles link terms with `[[term]]`; a `sheet` is only a quick reference and never replaces the glossary.
- **Analogies:** when the learner's stated background maps cleanly onto a supported lens (a TypeScript developer learning Go, a Python or Excel user), add frontmatter `analogies: { typescript?, python?, excel? }` to articles whose idea has a true counterpart there: one line each, at most 240 characters, such as `typescript: "Like a discriminated union narrowed by a switch."`. Leave out lenses that would mislead.
- **Localized and Office apps:** menu labels differ by language and version, so grade the saved file with `fileCheck` rather than the UI. Use `visualCheck` (`predicates` plus a tutor `rubric`) only for state no saved file shows.
- Use ` ```html-interactive title="Widget Title" ` blocks for self-contained manipulatives (sliders, formula or matrix sandboxes, steppers) when direct manipulation clarifies a concept better than a static diagram.
- Set `cognitiveType` (`memory`, `concept`, `procedure`, or `design`) on quiz and hands-on nodes whose mastery is not a command check.
- When exercises are enabled, write hands-on nodes with a toolchain or inspectable asset format that fits the authentic domain, without installing anything globally.

## 4. Verify

- **Topology & domain fit:** every `prerequisites` slug exists, there are no cycles, the tree meets its size's quotas, no `core` or `capstone` node depends on a `side` node, `recommendedGoal` names the final capstone, `target.surface` and `targetApp` name the authentic domain tool (or `concept` with no app), and every `step` has a concrete `detail`. Call `learn_read_node` to see the tree as T3 Learn parsed it.
- **Kinds:** articles carry no `steps`, `check`, or `exercise` and stay under 420 words with at most 2 `##` headings; every hands-on node has 2 to 4 steps and a check; every quiz has 3 or 4 questions.
- **Frontmatter:** each `material.md` opens with YAML that parses. Quote strings containing `: ` or starting with a backtick.
- **Glossary:** `course/glossary.md` exists and defines every `[[term]]` an article links.
- **Diagrams:** each `mermaid` block parses: quoted labels wherever they contain `&`, `()`, `[]`, or `:`, and no hardcoded fills or theme colors.
- **Interactive widgets:** every ` ```html-interactive title="..." ` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), uses T3 theme CSS variables, fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).
- **Quizzes:** each `quiz:` block has `passThreshold`; every choice question has 2 or more `options` and in-range `correctIndices`; every question has an `explanation`.
- **Checks:** dry-run each check with `learn_run_check` and `recordProgress: false`. Untouched starter stubs fail cleanly, without crashing and without printing `misconception:<tag>`; a correct solution passes.

Reply with the course title, the node list grouped by cluster, what the toolchain check found, and anything the learner should install. Do not paste file contents.
