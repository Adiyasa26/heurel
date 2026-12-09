import type { LearnLearnerClass, LearnTargetSurface } from "@t3tools/contracts/learn";

import { getLearnAppFingerprint } from "./learnApps.ts";

/**
 * Mirrors `skills/t3-learn-author/` byte for byte (a test enforces it), so the skill, the web
 * client, the server, and evals all hand agents the same course-authoring rules.
 */
export const LEARN_AUTHORING_PACK = {
  "SKILL.md": `---
name: t3-learn-author
description: Author or expand a T3 Learn course (\`course/tree.json\` plus \`course/nodes/<slug>/material.md\`) as a clustered DAG of varied node kinds (hub, lesson, quiz, challenge, capstone, playbook) with deterministic checks. Use when asked to generate, expand, or restructure a T3 Learn course on any topic.
---

# T3 Learn course authoring

A T3 Learn course is plain files in the learner's workspace. T3 Learn reads \`course/tree.json\` for the graph and \`course/nodes/<slug>/material.md\` for each node, and keeps the learner's progress in \`.t3learn/\`. Never touch \`.t3learn/\`. Never touch \`AGENTS.md\`.

Work in three phases. Finish each before starting the next.

## 1. Taste

Read \`LEARNING_TASTE.md\` in this pack, then study how practitioners of the topic actually work: its vocabulary, canonical tools, the mistakes beginners make, and how experts check their own work. Write \`course/LEARNING_TASTE.md\`: one short page tailored to this topic, the learner's level, and the tools installed on this machine. It records the clusters you chose, the misconceptions you will target, the verification strategy, and any Domain Adaptation Matrix row you follow. Every node you write later must agree with it.

## 2. Author

- Write \`course/tree.json\` by \`forms/tree.md\`: 2 to 5 color clusters on \`standard\` and \`deep\` courses, a top-level \`target\` (\`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }\`) plus the legacy \`targetApp\` string naming the authentic tool learners use, optional \`"handsOn": false\` for conceptual/reading-only courses (omitted defaults to auto-detection), 1 or 2 roots, a transitively reduced DAG, and a converging capstone.
- Write \`course/nodes/<slug>/material.md\` for every node by the form matching its \`kind\`: \`forms/hub.md\`, \`forms/lesson.md\`, \`forms/quiz.md\`, \`forms/challenge.md\`, \`forms/capstone.md\`, or \`forms/playbook.md\`. Include \`id\`, \`title\`, and concrete \`detail\` acceptance criteria on every step in \`steps:\`. Use optional \`handsOn: true | false\` in frontmatter only when overriding default eligibility.
- **First win in Tier 0:** for a \`beginner\` course or an \`explorer\` learner, the first Tier 0 node ends in a concrete thing the learner made (a formula that totals a column, a beveled cube, a passing test) within about 10 minutes, before any heavy reference material. Glossaries, history, and option tours come after that win.
- **Version-resilient steps:** steps done in an app carry \`intent\` (what the step achieves, whatever the menu looks like) plus whichever of \`shortcuts\`, \`command\`, \`locate\`, and \`versionRange\` apply (see \`forms/challenge.md\`), so the tutor can translate a control that moved or was renamed instead of leaving the learner stuck.
- **Glossary:** write \`course/glossary.md\`, one \`## Term\` section (or \`- **Term**: definition\` bullet) per term the course introduces. Lessons link terms with \`[[term]]\`; a hub \`sheet\` is only a quick reference and never replaces the glossary.
- **Analogies:** when the learner's stated background maps cleanly onto a supported lens (a TypeScript developer learning Go, a Python or Excel user), add frontmatter \`analogies: { typescript?, python?, excel? }\` to lessons whose idea has a true counterpart there: one line each, at most 240 characters, such as \`typescript: "Like a discriminated union narrowed by a switch."\`. Leave out lenses that would mislead.
- **Localized and Office apps:** menu labels differ by language and version, so grade the saved file with \`fileCheck\` (\`xlsx-cell\`, \`docx-heading\`, \`pptx-slide\`, \`text-contains\`) rather than the UI. Use \`visualCheck\` (\`predicates\` plus a tutor \`rubric\`) only for state no saved file shows.
- Use \` \`\`\`html-interactive title="Widget Title" \` fenced blocks for self-contained intuition-building manipulatives (sliders, formula/matrix sandboxes, interactive steppers) when direct manipulation clarifies a concept better than a static diagram. A widget may grade itself with the \`t3-learn:result\` message in \`forms/lesson.md\`.
- Write a step-by-step explanation as a beat lesson (\`format: beats\` in \`forms/lesson.md\`) when a code listing, formula, or diagram should stay on screen while the prose walks through it. Set \`cognitiveType\` (\`memory\`, \`concept\`, \`procedure\`, or \`design\`) on nodes whose mastery is not a command check.
- When exercises are enabled, include about one hands-on exercise per cluster (3 to 4 total across \`challenge\` and \`capstone\` nodes on \`standard\` courses) using a toolchain or inspectable asset format that fits the authentic domain, without installing anything globally.

## 3. Verify

- **Topology & domain fit:** every \`prerequisites\` slug exists, there are no cycles, no \`core\` or \`capstone\` node depends on a \`side\` node, \`recommendedGoal\` names the final capstone, \`target.surface\` and \`targetApp\` name the authentic domain tool (or \`concept\` with no app), and every \`step\` has a concrete \`detail\`. Call \`learn_read_node\` to see the tree as T3 Learn parsed it.
- **Frontmatter:** each \`material.md\` opens with YAML that parses. Quote strings containing \`: \` or starting with a backtick.
- **Glossary:** \`course/glossary.md\` exists and defines every \`[[term]]\` a lesson links.
- **Diagrams:** each \`mermaid\` block parses: quoted labels wherever they contain \`&\`, \`()\`, \`[]\`, or \`:\`, and no hardcoded fills or theme colors.
- **Interactive widgets:** every \` \`\`\`html-interactive title="..." \` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), uses T3 theme CSS variables, fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px).
- **Quizzes:** each \`quiz:\` block has \`passThreshold\` and 3 to 5 questions; every choice question has 2 or more \`options\` and in-range \`correctIndices\`; every question has an \`explanation\`.
- **Checks:** dry-run each check with \`learn_run_check\` and \`recordProgress: false\`. Untouched starter stubs fail cleanly, without crashing and without printing \`misconception:<tag>\`; a correct solution passes.

Reply with the course title, the node list grouped by cluster, what the toolchain check found, and anything the learner should install. Do not paste file contents.
`,
  "LEARNING_TASTE.md": `# Learning taste

How a T3 Learn course should feel, whatever the topic.

## Map: clusters and landmarks

- Group the graph into 2 to 5 **clusters**, each a sub-domain with its own color. A learner should name every cluster after one glance at the map.
- Open each cluster with a \`hub\` node: a landmark that says why this sub-domain matters and maps its nodes. Hubs are short and carry no heavy exercise.
- Keep nodes **atomic**: one idea, 3 to 7 minutes of reading plus its practice. Split anything longer. Many small nodes tame a complex graph better than a few long chapters.
- Vary the rhythm. A cluster usually runs hub, then 2 to 4 lessons, then a quiz or challenge, and clusters converge on a capstone. Put practical recipes in \`side\` playbooks that never block progress.

## Loop: diagnose, explain, practice, review

Every concept passes through this loop, spread across nodes rather than crammed into one:

1. **Diagnostic:** find out what the learner already believes. A quiz early in a cluster surfaces misconceptions before they harden.
2. **Explain:** a concrete problem first, then the rule that solves it, then one worked example.
3. **Feynman check:** the learner restates the idea. Use a \`<details>\` self-check or a short-answer quiz question.
4. **Practice:** a challenge whose check runs the learner's work.
5. **Error diagnosis:** a check that recognizes a specific wrong mental model prints \`misconception:<tag>\` and corrects it in one sentence.
6. **Review:** T3 Learn schedules owned nodes for spaced review. Write cues and sheets that make a 30-second review possible.

Tag each node's dominant cognitive type in \`course/LEARNING_TASTE.md\`, set it as \`cognitiveType\` in the node's frontmatter, and match the form to it:

| Type        | The learner must               | Best forms                                                 |
| ----------- | ------------------------------ | ---------------------------------------------------------- |
| \`memory\`    | recall facts, names, shortcuts | lesson with a tight \`sheet\`, quiz                          |
| \`concept\`   | predict behavior from a model  | lesson with a diagram, quiz with misconception distractors |
| \`procedure\` | carry out steps reliably       | challenge, playbook                                        |
| \`design\`    | choose between trade-offs      | capstone, short-answer quiz                                |

## Mastery and load

- **First win in Tier 0:** a beginner or explorer makes something real before reading anything long. The first Tier 0 node is small enough to finish in about 10 minutes and ends in an output they can see: a total that appears, a cube that renders, a test that turns green. Reference tables, history, and tours of every option wait until after it.
- Climb Bloom's levels across the course: remember and understand in lessons, apply in challenges, analyze in quizzes and debugging playbooks, create in capstones.
- A node is done when its check passes, not when it has been read. Hints are a ladder (nudge, concept, fragment, reveal); a pass after the fragment rung still needs the twin rep.
- Respect cognitive load: introduce at most one new term per paragraph, never teach two new ideas in one example, and cut every sentence that does not change what the learner can do.
- Distractors come from real misconceptions, never from jokes or obviously wrong answers. Each wrong option should be what someone with a specific wrong model would pick, and its explanation names that model.

## Markdown craft

Lessons render with T3 Code's chat Markdown.

- **Callouts:** GitHub alerts, never bold-prefixed blockquotes: \`> [!WARNING]\` for traps, \`> [!IMPORTANT]\` for invariants, \`> [!TIP]\` for idioms, \`> [!NOTE]\` for background, \`> [!CAUTION]\` for hazards.
- **Diagrams:** \`mermaid\` instead of ASCII boxes. Quote labels containing \`&\`, \`()\`, \`[]\`, or \`:\`, as in \`A["parse(input): Result"]\`. Never hardcode fills, colors, or themes: light and dark themes must both work.
- **Interactive widgets:** use \` \`\`\`html-interactive title="Widget Title" \` fenced blocks for intuition-building manipulatives (sliders, formula or matrix sandboxes, interactive steppers). Keep each widget self-contained inline HTML/CSS/JS with zero external network or CDN URLs (the sandbox CSP blocks all network access), styled with T3 theme CSS variables (\`--background\`, \`--foreground\`, \`--card\`, \`--muted\`, \`--muted-foreground\`, \`--border\`, \`--primary\`, \`--primary-foreground\`, \`--accent\`, \`--success\`, \`--warning\`, \`--destructive\`, \`--chart-1\`..\`--chart-6\`, \`--radius\`, \`--font-sans\`, \`--font-mono\`), fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px).
- **Code:** give every fence a title in its metadata (\`title="src/lib.rs"\`, \`title="Compile error: E0382"\`) and show fixes as \`diff\` fences.
- **Math:** \`$$\` blocks for formulas wherever a formula is the clearest statement.
- **Active recall:** \`<details><summary>Question</summary>Answer</details>\`, with blank lines around the Markdown inside.
- **References:** workspace files in inline code (\`exercises/<slug>.ts\`); images beside \`material.md\`, embedded by workspace path (\`course/nodes/<slug>/diagram.png\`); other nodes as \`[Title](#learn/<slug>)\`; external docs as \`[Label](https://...)\`, never bare URLs.
- **No duplicated chrome:** frontmatter \`steps\` render as the checklist and the stepper handles navigation. Never repeat steps under \`## Your task\` and never end with \`Next:\` links.
- **Zoom layers:** \`cue\` is one recall sentence of about 12 words. \`sheet\` is optional: at most 80 words of scannable reference, written only when it beats the derived one, and usually left out of quizzes and challenges. Terms live in \`course/glossary.md\`.
- **Meet the learner where they are:** when their stated background maps onto a supported lens, a lesson's \`analogies\` frontmatter bridges each idea in one line (\`typescript\`, \`python\`, or \`excel\`).

## Domain Adaptation Matrix

| Domain                                                                | Workspace                                                                                                                                             | Traps to target                                                                                                      | Verification                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code and systems (Rust, TypeScript, Go, Python)                       | A real project the editor understands: \`Cargo.toml\`, \`tsconfig.json\` with \`strict\`, \`go.mod\`, or \`pyproject.toml\`, one module per node                | Ownership and lifetimes, narrowing, nil and error handling, mutable defaults, async ordering                         | Deterministic tests (\`cargo test --offline\`, \`node exercises/checks/<slug>.mjs\`, \`go test\`, \`python -m pytest -q\`) printing one \`PASS\`/\`FAIL\` line per case                                                                                                             |
| 3D and creative tools (Blender, Figma)                                | Inspectable starter assets and written specs: a \`.blend\` or exported scene spec, a Figma frame/variable spec, reference diagrams beside \`material.md\` | Unapplied scale, wrong pivot, modifier order, hotkeys that differ by mode, constraints and auto-layout surprises     | Set \`targetApp\` to the real app (\`Blender\`, \`Figma\`). Use \`verifierKind: hybrid\`, \`visual-uia\`, or \`file\` (for real exported specs/scripts when no app CLI is installed), plus diagnostic quizzes, and never disguise a GUI course as a generic TypeScript coding drill |
| Spreadsheets and analytics (Excel, Google Sheets, Google Analytics 4) | Realistic sample datasets: \`.csv\`, \`.xlsx\`, or exported GA4 \`.json\` payloads with messy rows, blanks, and duplicates                                  | Relative vs absolute references, \`VLOOKUP\` exact match, averages of averages, sessions vs users, attribution windows | Set \`targetApp\` to the real tool (\`Microsoft Excel / Google Sheets\`, \`Google Analytics 4\`). Use Node/Python scripts that inspect saved \`.xlsx\`/\`.csv\`/JSON payloads alongside quizzes and rubric steps (\`hybrid\` or \`file\`/\`shell\`)                                     |
| Math and conceptual theory (linear algebra, algorithms)               | Small numeric scripts and worked notebooks under \`exercises/\`                                                                                         | Order of matrix multiplication, basis confusion, off-by-one bounds, best vs worst case                               | \`$$\` notation and geometric \`mermaid\` mental models in lessons, diagnostic quizzes, and numeric verification scripts with tolerances                                                                                                                                    |

When a topic spans rows, pick the row of the activity the learner practices, not the subject's label.

A math or theory course with no app to practice in sets \`"target": { "surface": "concept" }\`. T3 Learn then attaches no window and offers no screen Snap until the learner attaches one themselves, such as a graphing calculator.
`,
  "forms/tree.md": `# Form: \`course/tree.json\`

\`\`\`json title="course/tree.json"
{
  "id": "rust-ownership",
  "title": "Rust Ownership",
  "goal": "Build a small CLI that parses, transforms, and reports on owned data without clones.",
  "recommendedGoal": "inventory-cli",
  "targetApp": "VS Code",
  "target": { "surface": "code", "appId": "vscode", "displayName": "VS Code", "tier0": true },
  "verifierKind": "shell",
  "clusters": [
    {
      "id": "ownership",
      "title": "Ownership",
      "color": "amber",
      "icon": "layers",
      "description": "Moves, borrows, and lifetimes."
    },
    { "id": "traits", "title": "Traits", "color": "violet", "icon": "code" },
    { "id": "craft", "title": "Craft", "color": "teal", "icon": "wrench" }
  ],
  "nodes": [
    {
      "slug": "ownership-map",
      "title": "Why ownership",
      "role": "core",
      "kind": "hub",
      "cluster": "ownership",
      "icon": "compass"
    },
    {
      "slug": "moves",
      "title": "Moves",
      "role": "core",
      "kind": "lesson",
      "cluster": "ownership",
      "icon": "book",
      "prerequisites": ["ownership-map"]
    },
    {
      "slug": "borrowing",
      "title": "Borrowing",
      "role": "core",
      "kind": "lesson",
      "cluster": "ownership",
      "icon": "book",
      "prerequisites": ["moves"]
    },
    {
      "slug": "ownership-quiz",
      "title": "Ownership check-in",
      "role": "core",
      "kind": "quiz",
      "cluster": "ownership",
      "icon": "help",
      "prerequisites": ["borrowing"]
    },
    {
      "slug": "traits-map",
      "title": "Why traits",
      "role": "core",
      "kind": "hub",
      "cluster": "traits",
      "icon": "compass",
      "prerequisites": ["moves"]
    },
    {
      "slug": "display-trait",
      "title": "Implement Display",
      "role": "core",
      "kind": "challenge",
      "cluster": "traits",
      "icon": "flame",
      "prerequisites": ["traits-map"]
    },
    {
      "slug": "borrowck-errors",
      "title": "Reading borrow errors",
      "role": "side",
      "kind": "playbook",
      "cluster": "craft",
      "icon": "bug",
      "prerequisites": ["borrowing"]
    },
    {
      "slug": "inventory-cli",
      "title": "Inventory CLI",
      "role": "capstone",
      "kind": "capstone",
      "cluster": "craft",
      "icon": "trophy",
      "prerequisites": ["ownership-quiz", "display-trait"]
    }
  ]
}
\`\`\`

## Fields

- \`id\`: kebab-case course id. \`title\`: the course name. \`goal\`: one concrete sentence describing what the learner can build or do at the end. \`recommendedGoal\`: the final capstone's slug. \`targetApp\`: **required** course-level app or tool practitioners use (\`Blender\`, \`Figma\`, \`Microsoft Excel / Google Sheets\`, \`Google Analytics 4\`, \`VS Code\`); nodes inherit it unless overridden. Optional \`verifierKind\`: default verifier mode (\`shell\`, \`file\`, \`visual-uia\`, or \`hybrid\`). Optional \`handsOn\`: set \`"handsOn": false\` on conceptual or reading-only courses to opt out of hands-on workspace actions by default (omitted defaults to auto-detection; a node can still opt in with \`handsOn: true\`).
- \`target\`: where the course is practiced, as \`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }\`. \`surface\` is \`desktop-app\`, \`web-app\`, \`code\`, or \`concept\` (no app: T3 Learn attaches no window until the learner picks one). \`appId\` is a T3 Learn app registry id such as \`excel\`, \`blender\`, \`figma\`, \`vscode\`, or \`geogebra\`. \`versionRange\` names the app versions the steps were written for (\`>=4.0 <4.2\`, \`4.x\`, \`^4.2\`, \`~4.2\`, \`4.2\`, \`2024\`); when the learner runs another version, the tutor is told so it can translate moved controls. \`tier0: false\` keeps Tier 0 out of the app (a widget or quiz) for learners who have not opened it yet. Keep \`targetApp\` as well: older T3 Learn clients read only that string, and T3 Learn derives \`target\` from it when \`target\` is missing. A node may set its own \`target\` in frontmatter.
- \`clusters[]\`: \`id\` (kebab-case slug), \`title\` (at most 120 characters), \`color\`, and optional \`description\` (at most 300 characters) and \`icon\`.
- \`nodes[]\`, listed in topological order: \`slug\`, \`title\`, \`role\`, \`kind\`, \`cluster\`, \`icon\`, \`prerequisites\` (direct ones only), and optional \`handsOn\` (\`true\` | \`false\`) to override eligibility for that node.
- **Hands-on eligibility defaults:** per-node \`handsOn\` (in \`material.md\` frontmatter, then \`tree.json\`) always wins; otherwise course-level \`"handsOn": false\` disables hands-on; otherwise \`quiz\` is \`false\`, \`challenge\` / \`capstone\` and any node with an \`exercise\`, command \`check\`, or \`verifierKind\` (\`shell\`, \`file\`, \`visual-uia\`, \`hybrid\`) are \`true\`, and reading \`hub\` / conceptual \`lesson\` / conceptual \`playbook\` nodes are \`false\`.
- Slugs are lowercase kebab-case, at most 64 characters, and unique. No numeric prefixes such as \`01-\`: order comes from the array.

| Field   | Values                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| \`color\` | \`blue\`, \`amber\`, \`emerald\`, \`violet\`, \`rose\`, \`cyan\`, \`orange\`, \`teal\`                                                                                  |
| \`icon\`  | \`book\`, \`compass\`, \`help\`, \`flame\`, \`trophy\`, \`wrench\`, \`code\`, \`layers\`, \`terminal\`, \`table\`, \`chart\`, \`pen\`, \`box\`, \`sigma\`, \`git\`, \`bug\`, \`sparkles\` |
| \`role\`  | \`core\` (on the main path), \`side\` (optional, never blocks), \`capstone\` (converges branches)                                                             |
| \`kind\`  | \`hub\`, \`lesson\`, \`quiz\`, \`challenge\`, \`capstone\`, \`playbook\`                                                                                            |

Give each cluster a distinct color. Default icons by kind: \`hub\` uses \`compass\`, \`lesson\` uses \`book\`, \`quiz\` uses \`help\`, \`challenge\` uses \`flame\`, \`capstone\` uses \`trophy\`, and \`playbook\` uses \`wrench\`; pick a domain icon (\`terminal\`, \`table\`, \`sigma\`, \`git\`) when it says more.

## Rules

- **Clusters:** 2 to 5 on \`standard\` and \`deep\` courses; 1 or 2 on \`quick\` ones. Every node names one. Each cluster opens with a \`hub\`, except a single-cluster \`quick\` course.
- **Roots:** 1 entry node with no prerequisites, 2 only when two foundations are genuinely independent. Never a row of disconnected pillars.
- **Transitive reduction:** each node lists only direct prerequisites, 1 to 3 of them. If C needs B and B needs A, C lists \`["B"]\`, not \`["A", "B"]\`. No cycles; every slug exists.
- **Convergence:** the course ends in a \`capstone\` with 2 or more prerequisites drawn from different branches or clusters. \`deep\` courses add an intermediate capstone.
- **Side nodes:** \`role: "side"\` nodes (usually \`playbook\`) hang off one prerequisite and are never listed in any \`core\` or \`capstone\` node's \`prerequisites\`.
- **Variety:** \`standard\` and \`deep\` courses use at least 4 different kinds, and when exercises are enabled \`standard\` courses include 3 to 4 hands-on exercises (~1 per cluster across \`challenge\`, \`capstone\`, and optional drills) plus at least 1 \`quiz\`. Never run three \`lesson\` nodes in a row without a \`quiz\` or \`challenge\`.
- **Kind and role agree:** \`kind: "capstone"\` pairs with \`role: "capstone"\`, \`kind: "playbook"\` with \`role: "side"\`, and every other kind with \`role: "core"\`.
`,
  "forms/hub.md": `# Form: \`hub\`

A cluster's landmark. It answers "why does this sub-domain matter, and what is in it?" in under three minutes, then sends the learner into the cluster.

## Contract

- \`kind: hub\`, \`role: core\`, \`icon: compass\` (or a domain icon).
- Body: the problem this sub-domain solves, a \`mermaid\` map of the cluster's nodes, and what the learner can do after finishing it.
- 1 or 2 lightweight \`steps\` (open the workspace, skim a file, run one command). No heavy exercise and no \`check\`; a hub without a check is a reading node, never blocks its dependents, and defaults to non-hands-on (\`handsOn: false\` unless explicitly opted in with \`handsOn: true\` or given an exercise/check/verifier).
- \`cue\` required. \`sheet\` optional: a 3 to 5 item quick reference of the cluster's terms. Define those terms in \`course/glossary.md\` too; the sheet never replaces it.

## Template

\`\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Why ownership
kind: hub
cluster: ownership
icon: compass
cue: "Every value has one owner; ownership decides when memory is freed."
steps:
  - id: open-workspace
    title: Open \`exercises/src/lib.rs\`
    detail: Skim the stubs you will fill in across this cluster.
---

# Why ownership

Rust frees memory without a garbage collector. The compiler must know, at every line, who is responsible for each value. That rule is ownership.

\`\`\`mermaid
flowchart LR
  map["Why ownership"] --> moves["Moves"]
  moves --> borrowing["Borrowing"]
  borrowing --> quiz["Check-in quiz"]
\`\`\`

> [!NOTE]
> You will hit borrow-checker errors in this cluster. They are the compiler explaining ownership, not failing at it.

By the end of this cluster you can pass data between functions without cloning it, and read the compiler's ownership errors.
\`\`\`\`
`,
  "forms/lesson.md": `# Form: \`lesson\`

One micro-concept, read and practiced in 3 to 7 minutes.

## Contract

- \`kind: lesson\`, \`role: core\`, \`icon: book\` (or a domain icon).
- Body in this order: the concrete problem, a visual (\`mermaid\` diagram, \`$$\` formula, or an inline \` \`\`\`html-interactive title="Widget Title" \` manipulative such as a slider, formula/matrix sandbox, or interactive stepper), one worked example in titled fences, one \`> [!WARNING]\` trap, and one \`<details><summary>\` active-recall check.
- Any \`html-interactive\` block must be self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with T3 theme CSS variables (\`--background\`, \`--foreground\`, \`--card\`, \`--muted\`, \`--muted-foreground\`, \`--border\`, \`--primary\`, \`--primary-foreground\`, \`--accent\`, \`--success\`, \`--warning\`, \`--destructive\`, \`--chart-1\`..\`--chart-6\`, \`--radius\`, \`--font-sans\`, \`--font-mono\`), fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px).
- \`cue\`: about 12 words. \`sheet\`: optional, at most 80 words, only when it beats the derived one.
- \`analogies\`: optional \`{ typescript?, python?, excel? }\`, one line each (at most 240 characters). Fill the lens that matches the learner's stated background when the idea has a true counterpart there, as for a TypeScript developer learning Go; leave out any lens that would mislead.
- 1 to 3 \`steps\`. Conceptual lessons without an \`exercise\`, \`check\`, or \`verifierKind\` default to non-hands-on; with exercises enabled, a lesson may carry a small \`exercise\` and \`check\` (which makes it hands-on by default); anything larger is a \`challenge\`. Use optional \`handsOn: true | false\` in frontmatter to override.
- \`cognitiveType\`: optional \`memory\`, \`concept\`, \`procedure\`, or \`design\`, matching the table in \`LEARNING_TASTE.md\`. A node with one is graded by its quiz or an external check, so it needs no command.
- A self-grading widget posts \`window.parent.postMessage({ type: "t3-learn:result", passed, summary, criteria? }, "*")\`: \`passed\` is a boolean, \`summary\` one sentence of at most 500 characters, \`criteria\` optional \`{ label, passed, detail? }\` rows, and the whole message under 2 KB. The learner confirms it before it is recorded. A host with exercise parameters posts \`{ type: "t3-learn:seed", seed }\` to the widget after it loads; a widget listens for it but works without it.

## Beat lessons

Set \`format: beats\` to step a lesson beside a sticky stage instead of one long scroll.

- Separate beats with a \`+++\` line. A beat opening with a \`#\` to \`###\` heading starts a new section.
- A \` \`\`\`stage <kind> \` fence puts \`code\` (add the language: \` \`\`\`stage code rust \`), \`formula\`, \`mermaid\`, \`image\`, or \`html-interactive\` on the stage. Later beats keep it until another stage fence replaces it.
- Modifiers go in the fence info: \`focus=L3-L5\` (or an identifier, \`focus=total\`) highlights lines or a symbol, \`dim\` fades everything outside the focus, and \`reveal=L1-L4\` shows only those parts so far. A stage fence with no body (\` \`\`\`stage focus=L8 dim \`) keeps the current stage and changes only its modifiers.
- \`[[term]]\` or \`[[term|label]]\` links a definition from \`course/glossary.md\`, written as \`## Term\` sections or \`- **Term**: definition\` bullets, shown without a model call.

## Template

\`\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Moves
kind: lesson
cluster: ownership
icon: book
cue: "Assigning a non-Copy value moves it; the old binding becomes unusable."
sheet: |
  - \`let b = a;\` moves \`a\` unless its type is \`Copy\`.
  - Scalars (\`i32\`, \`bool\`, \`char\`) are \`Copy\`; \`String\` and \`Vec\` are not.
  - Passing by value moves too; pass \`&a\` to lend instead.
steps:
  - id: predict
    title: Predict which line fails to compile
    detail: Read the example before running it.
---

# Moves

You hand a \`String\` to a function, then try to print it, and the compiler refuses. The value was **moved**.

\`\`\`mermaid
flowchart LR
  a["a: String"] -- "let b = a;" --> b["b: String"]
  a -. "unusable after move" .-> x["a"]
\`\`\`

\`\`\`rust title="src/main.rs"
let a = String::from("crate");
let b = a;
println!("{a}");
\`\`\`

\`\`\`diff title="Fix: borrow instead of moving"
-let b = a;
+let b = &a;
 println!("{a}");
\`\`\`

> [!WARNING]
> \`Copy\` types never move, so the same code with \`i32\` compiles. Do not generalize from integers.

<details><summary>Does <code>let v2 = v;</code> move a <code>Vec&lt;i32&gt;</code>?</summary>

Yes. \`Vec\` owns heap memory and is not \`Copy\`, even though its elements are.

</details>
\`\`\`\`
`,
  "forms/quiz.md": `# Form: \`quiz\`

A diagnostic checkpoint. T3 Learn renders the \`quiz:\` block as an interactive quiz, grades it in the client, and records the result as the node's check, so a quiz needs no \`exercise\` and no shell \`check\`.

## Contract

- \`kind: quiz\`, \`role: core\`, \`icon: help\`, \`verifierKind: hybrid\`.
- \`quiz.passThreshold: 0.8\` (a fraction; \`80\` also means 80%).
- 3 to 5 \`questions\` mixing \`single-choice\`, \`multi-choice\`, and \`short-answer\`. Each has a stable \`id\`, a \`prompt\`, and an \`explanation\` saying why the answer is right and what the wrong options reveal.
- Choice questions: 2 to 5 \`options\` and \`correctIndices\` (zero-based; \`answer: 1\` and \`answers: [0, 2]\` are accepted shorthands). \`single-choice\` has exactly one correct index.
- Every distractor is a real misconception. Tag the question with \`misconceptionTag\` (kebab-case) so a miss lands in the Mistake Journal.
- \`short-answer\` questions carry a \`sampleAnswer\` the tutor compares against.
- \`steps\` follow the quiz itself (each with \`id\`, \`title\`, and concrete \`detail\`): take it, then review the explanations of anything missed.
- Body: 2 or 3 sentences of framing. No new teaching, no \`sheet\`.

## Template

\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Ownership check-in
kind: quiz
cluster: ownership
icon: help
verifierKind: hybrid
cue: "Moves, borrows, and Copy: can you predict what compiles?"
steps:
  - id: take-quiz
    title: Answer every question without running code
    detail: Complete all choice and short-answer items and submit to score at least 80%.
  - id: review
    title: Read the explanation of each question you missed
    detail: Re-read any linked misconception note in \`material.md\` before unlocking the capstone.
quiz:
  passThreshold: 0.8
  questions:
    - id: string-move
      kind: single-choice
      prompt: "After \`let b = a;\` where \`a: String\`, what is \`a\`?"
      options:
        - A deep copy of \`b\`
        - Moved and unusable
        - A borrowed reference to \`b\`
      correctIndices: [1]
      explanation: "\`String\` is not \`Copy\`, so assignment moves it. Picking a copy means treating every type like an integer."
      misconceptionTag: move-is-copy
    - id: copy-types
      kind: multi-choice
      prompt: Which of these types are \`Copy\`?
      options: ["i32", "String", "bool", "Vec<u8>"]
      correctIndices: [0, 2]
      explanation: Scalars are \`Copy\`. Types that own heap memory are not, whatever they contain.
      misconceptionTag: copy-by-contents
    - id: two-mut
      kind: short-answer
      prompt: Why does Rust reject two simultaneous \`&mut\` borrows of one value?
      sampleAnswer: Two writers could change the value underneath each other, so Rust allows one writer or many readers.
      explanation: Exclusive mutable access rules out data races at compile time.
      misconceptionTag: mut-borrow-aliasing
---

# Ownership check-in

Answer from your mental model, not by running code. A miss here is cheap; it shows exactly which idea to revisit.
\`\`\`
`,
  "forms/challenge.md": `# Form: \`challenge\`

Applied practice: a short brief, a starter file, and a check that runs the learner's work.

## Contract

- \`kind: challenge\`, \`role: core\`, \`icon: flame\`, \`targetApp\` (inherited from \`tree.json\` or explicitly set to the real domain tool), \`verifierKind: shell\` (or \`hybrid\` / \`file\` / \`visual-uia\` when verified through an app file or rubric). Challenges are hands-on by default (\`handsOn: true\`); set \`handsOn: false\` in frontmatter (or \`"handsOn": false\` in \`course/tree.json\`) to opt out, or \`handsOn: true\` in frontmatter to opt a specific challenge back in on a conceptual course.
- Body: a 3 to 6 sentence brief stating the situation, the expected behavior, and one example input and output. Teaching belongs in the lessons before it.
- \`exercise\`: a starter file inside the workspace with TODO stubs the learner completes.
- \`check\`: a deterministic script under \`exercises/checks/\` that prints one \`PASS <case>\` or \`FAIL <case>: <why>\` line per case and exits non-zero on any failure. No network, no installs, well under \`timeoutMs\`. Without exercises, use rubric \`steps\` with \`verifierKind: hybrid\` instead.
- \`misconceptionRules\`: the script prints \`misconception:<tag>\` only when the submission shows that wrong model. Guard each one so an untouched starter stub fails cleanly and stays silent.
- \`hints\`: exactly four rungs in order: nudge, concept, fragment, reveal.
- \`twinRep\`: a near-transfer task (same concept, different scenario or data shape). Put its stub in the same exercise file under a \`// Twin rep:\` comment and test it under \`--twin\` in the same script. Solving it must never break the main check.
- 2 to 4 \`steps\`, EVERY step carrying \`id\`, \`title\`, and concrete \`detail\` acceptance criteria mapping to observable check cases.
- Steps done in an app add version-resilient metadata so the tutor can still guide a learner whose menus moved: \`intent\` (what the step achieves), \`shortcuts\` (\`Ctrl+B\`, or \`{ win, mac, linux, default }\`), \`command\` (a menu-search or CLI command), \`locate: { labels: [...], roles?: [...], region? }\` (accessible labels to look for, such as \`[Bevel, Add Modifier]\`, and a coarse area such as \`properties panel\`), and \`versionRange\` when this step's path holds only for some versions.
- Office and localized apps: prefer \`fileCheck: { path, assertions }\` with \`xlsx-cell\` (\`cell\`, \`sheet?\`, \`formulaContains?\`, \`formulaEquals?\`, \`valueEquals?\`, \`tolerance?\`), \`docx-heading\` (\`level\`, \`textContains\`), \`pptx-slide\` (\`index\`, \`titleContains?\`, \`minBullets?\`), or \`text-contains\` assertions; a saved file reads the same in every language. Use \`visualCheck: { predicates, rubric? }\` (\`element\`, \`value\`, and \`title\` predicates over the captured window) only for state no file shows, with a \`rubric\` that tells the tutor what to look for.

## Template

\`\`\`markdown title="course/nodes/<slug>/material.md"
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
      feedback: "\`{:?}\` uses Debug; \`{}\` needs a Display impl written for humans."
steps:
  - id: impl-display
    title: Implement \`Display\` for \`Item\`
    detail: '\`Item { name: "bolt", qty: 3 }\` prints \`bolt x3\`.'
  - id: run-check
    title: Run the check until every case passes
    detail: Ensure both main formatting cases and \`--twin\` order formatting report \`PASS\` with exit 0.
hints:
  - "What does the \`{}\` placeholder call on your type?"
  - "\`impl fmt::Display for Item\` with \`fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result\`."
  - '\`write!(f, "{} x{}", self.name, self.qty)\`'
  - "Write the impl with \`write!\`, return its result, and keep formatting out of \`main\`."
twinRep:
  prompt: "Implement \`Display\` for \`Order\` so it prints \`#42 (3 items)\`, reusing the same pattern."
  conceptTag: display-trait
  check: cargo test --offline --quiet display -- --twin
---

# Implement Display

Your inventory report prints \`Item { name: "bolt", qty: 3 }\`, which is Debug output for developers. Customers should see \`bolt x3\`. Implement \`Display\` for \`Item\` in \`exercises/src/display.rs\` so \`format!("{item}")\` produces that line.
\`\`\`
`,
  "forms/capstone.md": `# Form: \`capstone\`

Synthesis: a cohesive project that composes two or more prerequisites from different branches into one realistic artifact.

## Contract

- \`kind: capstone\`, \`role: capstone\`, \`icon: trophy\`, \`targetApp\` (inherited or explicit), and 2 or more \`prerequisites\` from different branches or clusters.
- Body, kept brief: the goal in one paragraph, an architecture \`mermaid\` diagram, a crisp specification, and acceptance criteria as a short list. No new teaching.
- \`exercise\` and a deterministic (or \`hybrid\`) \`check\` covering every acceptance criterion, one \`PASS\`/\`FAIL\` line each. Build or warm the toolchain while authoring so the check stays well under \`timeoutMs\`.
- \`hints\`: four rungs, pointing back to the prerequisite nodes by \`[Title](#learn/<slug>)\`.
- \`twinRep\`: a small, unassisted feature extension of the same project, never a rebuild.
- 3 to 5 \`steps\`, EVERY step carrying \`id\`, \`title\`, and concrete \`detail\` acceptance criteria (one per milestone).

## Template

\`\`\`\`markdown title="course/nodes/<slug>/material.md"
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
    title: Parse \`data/inventory.csv\` into \`Vec<Item>\`
    detail: Valid rows produce typed \`Item\` values while malformed lines warn and continue.
  - id: restock
    title: Restock items below their threshold, borrowing mutably
    detail: "\`restock(&mut items, 5)\` updates quantities in place with zero \`.clone()\` calls."
  - id: report
    title: Print the report through \`Display\`
    detail: Output is sorted ascending by name with one \`name xqty\` line per item.
hints:
  - "Which function owns the items, and which ones only need to look?"
  - "Parse into owned \`Item\`s once; pass \`&[Item]\` to readers and \`&mut [Item]\` to \`restock\`. See [Borrowing](#learn/borrowing)."
  - "\`fn restock(items: &mut [Item], min: u32) { for item in items.iter_mut() { /* ... */ } }\`"
  - 'Parse, then \`restock(&mut items, 5)\`, then \`for item in &items { println!("{item}") }\`.'
twinRep:
  prompt: "Add a \`--low-only\` flag that prints only items still below threshold after restocking."
  conceptTag: inventory-cli
  check: cargo test --offline --quiet inventory -- --twin
---

# Inventory CLI

Build the command-line report your warehouse team asked for: read a CSV, restock what is low, and print a clean report.

\`\`\`mermaid
flowchart LR
  csv["data/inventory.csv"] --> parse["parse(): Vec of Item"]
  parse --> restock["restock(&mut [Item])"]
  restock --> report["report(&[Item]) via Display"]
\`\`\`

**Acceptance criteria**

- Parses every valid row and skips malformed ones with a warning.
- Restocks to the threshold without cloning any \`Item\`.
- Prints one \`name xqty\` line per item, sorted by name.
\`\`\`\`
`,
  "forms/playbook.md": `# Form: \`playbook\`

A practical recipe off the main path: a debugging workflow, a toolchain idiom, or a lookup the learner returns to. Optional, rewarding, and never blocking.

## Contract

- \`kind: playbook\`, \`role: side\`, \`icon: wrench\` (or \`bug\`, \`terminal\`, \`git\`), exactly 1 prerequisite.
- Never listed in any \`core\` or \`capstone\` node's \`prerequisites\`.
- Body: when to reach for this recipe, the numbered workflow, and a quick lookup table (symptom, cause, fix).
- An optional standalone drill: with exercises enabled, a small \`exercise\` and \`check\`; otherwise 1 or 2 \`steps\` the learner performs (each step with \`id\`, \`title\`, and concrete \`detail\`).
- A \`sheet\` is welcome here: the lookup table, condensed to at most 80 words.

## Template

\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Reading borrow errors
kind: playbook
role: side
cluster: craft
icon: bug
cue: "Read the two spans: where the borrow starts, and where it conflicts."
sheet: |
  - E0382 use after move: borrow with \`&\` or clone deliberately.
  - E0499 two \`&mut\`: shrink the first borrow's scope.
  - E0502 \`&\` and \`&mut\`: finish reading before writing.
steps:
  - id: reproduce
    title: Trigger E0502 in \`exercises/src/scratch.rs\` and fix it
    detail: Observe the two conflicting borrow spans reported by rustc, shorten the shared borrow, and re-check cleanly.
---

# Reading borrow errors

Reach for this when \`cargo build\` shows a wall of red mentioning borrows.

1. Find the **first** error; later ones often cascade from it.
2. Read the labeled spans: where the borrow begins and where the conflicting use is.
3. Shrink a borrow's lifetime before reaching for \`clone()\`.

| Code  | Symptom                          | Usual fix                              |
| ----- | -------------------------------- | -------------------------------------- |
| E0382 | use of moved value               | borrow with \`&\`, or clone deliberately |
| E0499 | two mutable borrows              | end the first borrow before the second |
| E0502 | mutable while immutably borrowed | finish reading, then write             |

> [!TIP]
> \`cargo build --message-format short\` fits each error on one line when you are scanning many.
\`\`\`
`,
};

/** What to author: the learner's topic plus the optional context outcome-first onboarding adds. */
export interface LearnGenerateCourseSpec {
  /** The learner's own words for what to learn, sent to the agent as written. */
  readonly topic: string;
  /** How much the course assumes the learner already knows. */
  readonly level: "beginner" | "intermediate" | "advanced";
  /** How many nodes and clusters to write. */
  readonly size: "quick" | "standard" | "deep";
  /** What the learner says they already know, when they said anything. */
  readonly background?: string | undefined;
  /** Whether challenges and capstones get starter exercises with deterministic checks. */
  readonly includeExercises: boolean;
  /** Write a new course, or add to the workspace's existing one. */
  readonly mode: "create" | "expand";
  /** The folder the course is written into. */
  readonly workspaceRoot: string;
  /** What the learner wants to be able to do once the course is done, in their words. */
  readonly outcome?: string | undefined;
  /** How the learner did on the starter challenge, used to pace the first cluster. */
  readonly learnerClass?: LearnLearnerClass | undefined;
  /** Where the skill is practiced. */
  readonly surface?: LearnTargetSurface | undefined;
  /** The `LEARN_APP_REGISTRY` id of the app the course teaches, when one was picked. */
  readonly appId?: string | undefined;
  /** The installed version of that app, so steps match its UI. */
  readonly version?: string | undefined;
}

const LEARNER_CLASS_GUIDANCE = {
  explorer:
    "an explorer who is new to this idea: open with a hands-on win before any theory and keep every step small",
  switcher:
    "a switcher who knows a neighbouring tool: map new terms onto what they already use and move faster through basics",
  practitioner:
    "a practitioner who already does this: offer a test-out early and spend the course on depth and real projects",
} satisfies Record<LearnLearnerClass, string>;

const SURFACE_GUIDANCE = {
  "desktop-app": "a desktop app",
  "web-app": "a web app in the browser",
  concept: "no particular app: pure concepts, practiced with interactive widgets and quizzes",
  code: "code in an editor and terminal",
} satisfies Record<LearnTargetSurface, string>;

/** Onboarding context lines, or nothing for a spec without it, so older prompts stay unchanged. */
function onboardingContextLines(spec: LearnGenerateCourseSpec): ReadonlyArray<string> {
  const outcome = spec.outcome?.trim();
  const app = spec.appId === undefined ? undefined : getLearnAppFingerprint(spec.appId);
  const version = spec.version?.trim();
  return [
    outcome ? `Their goal: ${outcome}` : null,
    spec.learnerClass ? `Starter challenge: ${LEARNER_CLASS_GUIDANCE[spec.learnerClass]}.` : null,
    spec.surface ? `Practiced in: ${SURFACE_GUIDANCE[spec.surface]}.` : null,
    app
      ? `App: ${app.displayName}${version ? ` ${version}` : ""}. Set \`targetApp\` to it, \`target.appId\` to \`${app.appId}\`, and teach intent and shortcuts that hold across versions.`
      : null,
  ].filter((line): line is string => line !== null);
}

const LEVEL_GUIDANCE = {
  beginner:
    "a beginner: define every term, go slowly, favor small concrete examples, and land a first win in Tier 0",
  intermediate:
    "an intermediate learner: assume the basics, focus on how and why, and include common pitfalls",
  advanced:
    "an advanced learner: be dense and precise, cover edge cases, trade-offs, and internals",
} satisfies Record<LearnGenerateCourseSpec["level"], string>;

const SIZE_GUIDANCE = {
  quick:
    "`quick`: 4 to 6 nodes in 1 or 2 clusters: an entry `hub` or `lesson`, 2 or 3 `lesson` nodes, at least 1 `quiz` or `challenge`, 0 or 1 `playbook`, and 1 converging `capstone` with 2 or more prerequisites. Use at least 3 kinds.",
  standard:
    "`standard`: 8 to 12 nodes in 2 to 4 clusters, each opened by a `hub`: lessons interleaved with at least 1 `quiz` and 2 or 3 `challenge` nodes (3 to 4 total exercises across challenges, capstone, and optional drills, about 1 per cluster), 1 or 2 `side` playbooks, and a converging `capstone`. Use at least 4 kinds.",
  deep: "`deep`: 14 to 20 nodes in 3 to 5 clusters, each opened by a `hub`: a `quiz` and a `challenge` in every cluster, 2 to 4 `side` playbooks, an intermediate `capstone`, and a final converging `capstone`. Use all 6 kinds.",
} satisfies Record<LearnGenerateCourseSpec["size"], string>;

const lines = (...parts: ReadonlyArray<string | false | null | undefined>) =>
  parts.filter((part): part is string => typeof part === "string").join("\n");

const packSection = (file: string, contents: string) =>
  lines(`<t3-learn-author file="${file}">`, contents.trimEnd(), "</t3-learn-author>", "");

/** The one course-generation prompt, embedding the authoring pack so no caller drifts from it. */
export function buildLearnCourseAuthoringPrompt(spec: LearnGenerateCourseSpec): string {
  const topic = spec.topic.trim();
  const background = spec.background?.trim();
  const expand = spec.mode === "expand";
  const root = spec.workspaceRoot;
  return lines(
    expand
      ? `Expand the T3 Learn course in \`${root}\` with new material on: ${topic}`
      : `Author a T3 Learn course in \`${root}\` on: ${topic}`,
    "",
    `Learner: ${LEVEL_GUIDANCE[spec.level]}.`,
    background ? `What they already know: ${background}` : null,
    ...onboardingContextLines(spec),
    expand
      ? `Size of the addition: ${SIZE_GUIDANCE[spec.size]}`
      : `Size: ${SIZE_GUIDANCE[spec.size]}`,
    spec.includeExercises
      ? "Exercises: on. Every `challenge` and `capstone` gets a starter `exercise` and a deterministic `check` (or authentic rubric steps with `verifierKind: hybrid`/`visual-uia`/`file` when practicing in a GUI app without a CLI)."
      : "Exercises: off. This course is reading material plus quizzes.",
    "",
    "Follow the `t3-learn-author` pack at the end of this message: its `SKILL.md` workflow, its `LEARNING_TASTE.md`, and the form for each node's `kind` (`hub`, `lesson`, `quiz`, `challenge`, `capstone`, `playbook`).",
    "",
    "## Before you write",
    expand
      ? "Read the existing `course/` folder, including `course/LEARNING_TASTE.md` when present, and call `learn_read_node` with this workspaceRoot to see the current tree. Keep existing nodes, slugs, clusters, and the course id. Attach new nodes to the existing DAG (inside an existing cluster, as a new cluster opened by a `hub`, as a `side` playbook, or as a new converging `capstone`), never as detached roots."
      : "If `course/` already exists, replace its tree and node files with the new course.",
    "Never touch `.t3learn/`: it holds the learner's progress and accepted patches. Never touch `AGENTS.md`.",
    "",
    "## Phase 1: taste",
    expand
      ? "Update `course/LEARNING_TASTE.md` for the new material, creating it if it is missing, before writing any node."
      : "Write `course/LEARNING_TASTE.md` for this topic, level, and toolchain before writing any node.",
    "",
    "## Phase 2: files T3 Learn reads",
    "- `course/tree.json` by `forms/tree.md`. It wins over `course/LEARNING_TREE.md`; keep one tree. Set top-level `targetApp` to the real tool practitioners use. Slugs are lowercase kebab-case and unique. No numeric prefixes such as `01-`: order comes from the array.",
    "- For every node, `course/nodes/<slug>/material.md`: YAML frontmatter, then the lesson starting with `# <Node title>`, matching the form for its `kind`. Repeat `kind`, `cluster`, and `icon` in the frontmatter; it overrides `tree.json`. Give every item in `steps:` an `id`, `title`, and concrete `detail` acceptance criteria.",
    "- `course/glossary.md` defining every term the course introduces, as `## Term` sections.",
    "- Keep `cue` and the optional `sheet` inline in `material.md` YAML frontmatter. Sibling `course/nodes/<slug>/sheet.md` and `course/nodes/<slug>/cue.md` files are optional overrides and not needed by default.",
    spec.includeExercises
      ? lines(
          "",
          "### Toolchain first",
          "Before writing exercises, check what this machine can run: the language tools the topic needs (`node`, `npx --no-install tsc`, `go`, `cargo`, `python` with `pytest`) or the app the skill is practiced in (`blender --version`, `soffice --version`). Build on what is installed and never install anything globally.",
          "Set up an authentic workspace: `exercises/package.json` and a `strict` `exercises/tsconfig.json` for TypeScript, `exercises/go.mod` for Go, `exercises/Cargo.toml` for Rust (build it once so checks stay fast), `exercises/pyproject.toml` with tests under `exercises/tests/` for Python, real sample workbooks/datasets (`.xlsx`, `.csv`, JSON event payloads) for spreadsheet and analytics courses, or exported scene/design specs (`.blend`/`.py` or token/frame specs alongside `verifierKind: hybrid`/`visual-uia`/`file`) for Blender and Figma. Never disguise a creative GUI app course as generic TypeScript coding, and always set `targetApp` to the authentic app.",
          "",
          "### Exercises and checks",
          "- Starter files live under `exercises/` with TODO stubs, named by the node's `exercise` frontmatter. Checks live under `exercises/checks/`, print one `PASS <case>` or `FAIL <case>: <why>` line per case, and exit non-zero on any failure, with no network and well under `timeoutMs`.",
          "- Guard every `misconception:<tag>` line so untouched starter stubs fail cleanly without printing it.",
          "- `hints` has exactly four rungs: nudge, concept, fragment, reveal. The `twinRep` stub sits in the same exercise file under a `// Twin rep:` comment and is tested under `--twin` by the same check script.",
          "- `quiz` nodes need no exercise or check: T3 Learn grades the `quiz:` block itself.",
        )
      : lines(
          "",
          "### No exercises",
          "Leave out `exercise`, `check`, `hints`, and `twinRep`. Keep `quiz` nodes: T3 Learn grades them itself. Write `challenge` and `capstone` work as rubric `steps` with `verifierKind: hybrid`, for the tutor to verify.",
        ),
    "",
    "## Phase 3: verify, then report",
    `- Call \`learn_read_node\` with workspaceRoot \`${root}\` and confirm the graph is an acyclic DAG where every node appears, every \`prerequisites\` slug exists, \`recommendedGoal\` names a real capstone, no \`core\` or \`capstone\` node depends on a \`side\` node, every node shows the \`kind\` and \`cluster\` you intended, \`targetApp\` is set, and every step has a concrete \`detail\`. `.trimEnd(),
    "- Confirm every `quiz:` block has a `passThreshold` and 3 to 5 questions with in-range `correctIndices`.",
    spec.includeExercises
      ? "- Dry-run each main check with `learn_run_check` with `recordProgress: false`, and each `--twin` check; both must fail cleanly on the starter stubs without crashing or printing `misconception:<tag>`, leaving the learner's progress untouched. Fix anything that errors instead of failing."
      : null,
    "- Reply with a short summary: the course title, the nodes grouped by cluster, and anything I should know. Do not paste file contents.",
    "",
    "## Authoring pack",
    ...Object.entries(LEARN_AUTHORING_PACK).map(([file, contents]) => packSection(file, contents)),
  ).trimEnd();
}
