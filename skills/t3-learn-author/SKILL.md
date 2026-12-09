---
name: t3-learn-author
description: Author or expand a T3 Learn course (`course/tree.json` plus `course/nodes/<slug>/material.md`) as a clustered DAG of varied node kinds (hub, lesson, quiz, challenge, capstone, playbook) with deterministic checks. Use when asked to generate, expand, or restructure a T3 Learn course on any topic.
---

# T3 Learn course authoring

A T3 Learn course is plain files in the learner's workspace. T3 Learn reads `course/tree.json` for the graph and `course/nodes/<slug>/material.md` for each node, and keeps the learner's progress in `.t3learn/`. Never touch `.t3learn/`. Never touch `AGENTS.md`.

Work in three phases. Finish each before starting the next.

## 1. Taste

Read `LEARNING_TASTE.md` in this pack, then study how practitioners of the topic actually work: its vocabulary, canonical tools, the mistakes beginners make, and how experts check their own work. Write `course/LEARNING_TASTE.md`: one short page tailored to this topic, the learner's level, and the tools installed on this machine. It records the clusters you chose, the misconceptions you will target, the verification strategy, and any Domain Adaptation Matrix row you follow. Every node you write later must agree with it.

## 2. Author

- Write `course/tree.json` by `forms/tree.md`: 2 to 5 color clusters on `standard` and `deep` courses, a top-level `target` (`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }`) plus the legacy `targetApp` string naming the authentic tool learners use, optional `"handsOn": false` for conceptual/reading-only courses (omitted defaults to auto-detection), 1 or 2 roots, a transitively reduced DAG, and a converging capstone.
- Write `course/nodes/<slug>/material.md` for every node by the form matching its `kind`: `forms/hub.md`, `forms/lesson.md`, `forms/quiz.md`, `forms/challenge.md`, `forms/capstone.md`, or `forms/playbook.md`. Include `id`, `title`, and concrete `detail` acceptance criteria on every step in `steps:`. Use optional `handsOn: true | false` in frontmatter only when overriding default eligibility.
- **First win in Tier 0:** for a `beginner` course or an `explorer` learner, the first Tier 0 node ends in a concrete thing the learner made (a formula that totals a column, a beveled cube, a passing test) within about 10 minutes, before any heavy reference material. Glossaries, history, and option tours come after that win.
- **Version-resilient steps:** steps done in an app carry `intent` (what the step achieves, whatever the menu looks like) plus whichever of `shortcuts`, `command`, `locate`, and `versionRange` apply (see `forms/challenge.md`), so the tutor can translate a control that moved or was renamed instead of leaving the learner stuck.
- **Glossary:** write `course/glossary.md`, one `## Term` section (or `- **Term**: definition` bullet) per term the course introduces. Lessons link terms with `[[term]]`; a hub `sheet` is only a quick reference and never replaces the glossary.
- **Analogies:** when the learner's stated background maps cleanly onto a supported lens (a TypeScript developer learning Go, a Python or Excel user), add frontmatter `analogies: { typescript?, python?, excel? }` to lessons whose idea has a true counterpart there: one line each, at most 240 characters, such as `typescript: "Like a discriminated union narrowed by a switch."`. Leave out lenses that would mislead.
- **Localized and Office apps:** menu labels differ by language and version, so grade the saved file with `fileCheck` (`xlsx-cell`, `docx-heading`, `pptx-slide`, `text-contains`) rather than the UI. Use `visualCheck` (`predicates` plus a tutor `rubric`) only for state no saved file shows.
- Use ` ```html-interactive title="Widget Title" ` fenced blocks for self-contained intuition-building manipulatives (sliders, formula/matrix sandboxes, interactive steppers) when direct manipulation clarifies a concept better than a static diagram. A widget may grade itself with the `t3-learn:result` message in `forms/lesson.md`.
- Write a step-by-step explanation as a beat lesson (`format: beats` in `forms/lesson.md`) when a code listing, formula, or diagram should stay on screen while the prose walks through it. Set `cognitiveType` (`memory`, `concept`, `procedure`, or `design`) on nodes whose mastery is not a command check.
- When exercises are enabled, include about one hands-on exercise per cluster (3 to 4 total across `challenge` and `capstone` nodes on `standard` courses) using a toolchain or inspectable asset format that fits the authentic domain, without installing anything globally.

## 3. Verify

- **Topology & domain fit:** every `prerequisites` slug exists, there are no cycles, no `core` or `capstone` node depends on a `side` node, `recommendedGoal` names the final capstone, `target.surface` and `targetApp` name the authentic domain tool (or `concept` with no app), and every `step` has a concrete `detail`. Call `learn_read_node` to see the tree as T3 Learn parsed it.
- **Frontmatter:** each `material.md` opens with YAML that parses. Quote strings containing `: ` or starting with a backtick.
- **Glossary:** `course/glossary.md` exists and defines every `[[term]]` a lesson links.
- **Diagrams:** each `mermaid` block parses: quoted labels wherever they contain `&`, `()`, `[]`, or `:`, and no hardcoded fills or theme colors.
- **Interactive widgets:** every ` ```html-interactive title="..." ` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), uses T3 theme CSS variables, fluid width, no `100vh` or `height: 100%`, and a compact vertical footprint (~220–440px).
- **Quizzes:** each `quiz:` block has `passThreshold` and 3 to 5 questions; every choice question has 2 or more `options` and in-range `correctIndices`; every question has an `explanation`.
- **Checks:** dry-run each check with `learn_run_check` and `recordProgress: false`. Untouched starter stubs fail cleanly, without crashing and without printing `misconception:<tag>`; a correct solution passes.

Reply with the course title, the node list grouped by cluster, what the toolchain check found, and anything the learner should install. Do not paste file contents.
