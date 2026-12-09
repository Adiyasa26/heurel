import type { LearnLearnerClass, LearnTargetSurface } from "@t3tools/contracts/learn";

import { getLearnAppFingerprint } from "./learnApps.ts";
import { LEARN_TREE_QUOTAS } from "./learnTree.ts";

/**
 * Mirrors `skills/t3-learn-author/` byte for byte (a test enforces it), so the skill, the web
 * client, the server, and evals all hand agents the same course-authoring rules.
 */
export const LEARN_AUTHORING_PACK = {
  "SKILL.md": `---
name: t3-learn-author
description: Author or expand a T3 Learn course (\`course/tree.json\` plus \`course/nodes/<slug>/material.md\`) as a deep, branching DAG of micro nodes in three kinds (article, quiz, hands-on) with deterministic checks. Use when asked to generate, expand, or restructure a T3 Learn course on any topic.
---

# T3 Learn course authoring

A T3 Learn course is plain files in the learner's workspace. T3 Learn reads \`course/tree.json\` for the graph and \`course/nodes/<slug>/material.md\` for each node, and keeps the learner's progress in \`.t3learn/\`. Never touch \`.t3learn/\`. Never touch \`AGENTS.md\`.

Every node is one of three kinds:

- \`article\`: one idea in 120 to 320 words of continuous prose. Never steps, checks, or exercises.
- \`quiz\`: 3 or 4 questions aimed at named misconceptions, where branches meet.
- \`hands-on\`: a 60 to 180 word brief, 2 to 4 steps, and a check, practising the article it names in \`companionOf\`.

Work in four phases. Finish each before starting the next.

## 1. Taste

Read \`LEARNING_TASTE.md\` in this pack, then study how practitioners of the topic actually work: its vocabulary, canonical tools, the mistakes beginners make, and how experts check their own work. Write \`course/LEARNING_TASTE.md\`: one short page tailored to this topic, the learner's level, and the tools installed on this machine. It records the clusters you chose, the misconceptions you will target, the verification strategy, and any Domain Adaptation Matrix row you follow. Every node you write later must agree with it.

## 2. Tree

Write \`course/tree.json\` by \`forms/tree.md\`, then check it before writing any node: the shape quotas for the course size (node count, depth, fan-outs, merges, longest run), 2 to 5 color clusters each opened by a \`landmark\` article, 1 or 2 roots, a transitively reduced DAG, every practice split into its own \`hands-on\` node, and a converging capstone. Fix the tree until it passes. Set a top-level \`target\` (\`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }\`) plus the legacy \`targetApp\` string naming the authentic tool learners use, and \`"handsOn": false\` for conceptual or reading-only courses.

## 3. Nodes

- Write \`course/nodes/<slug>/material.md\` for every node by the form matching its \`kind\`: \`forms/article.md\`, \`forms/quiz.md\`, or \`forms/hands-on.md\`. Keep each within its budget; when an article runs long, split it in the tree and write two.
- **First win in Tier 0:** for a \`beginner\` course or an \`explorer\` learner, the first Tier 0 hands-on node ends in a concrete thing the learner made (a formula that totals a column, a beveled cube, a passing test) within about 10 minutes, before any heavy reference material.
- **Version-resilient steps:** steps done in an app carry \`intent\` (what the step achieves, whatever the menu looks like) plus whichever of \`shortcuts\`, \`command\`, \`locate\`, and \`versionRange\` apply (see \`forms/hands-on.md\`), so the tutor can translate a control that moved or was renamed.
- **Glossary:** write \`course/glossary.md\`, one \`## Term\` section (or \`- **Term**: definition\` bullet) per term the course introduces. Articles link terms with \`[[term]]\`; a \`sheet\` is only a quick reference and never replaces the glossary.
- **Analogies:** when the learner's stated background maps cleanly onto a supported lens (a TypeScript developer learning Go, a Python or Excel user), add frontmatter \`analogies: { typescript?, python?, excel? }\` to articles whose idea has a true counterpart there: one line each, at most 240 characters, such as \`typescript: "Like a discriminated union narrowed by a switch."\`. Leave out lenses that would mislead.
- **Localized and Office apps:** menu labels differ by language and version, so grade the saved file with \`fileCheck\` rather than the UI. Use \`visualCheck\` (\`predicates\` plus a tutor \`rubric\`) only for state no saved file shows.
- Use \` \`\`\`html-interactive title="Widget Title" \` blocks for self-contained manipulatives (sliders, formula or matrix sandboxes, steppers) when direct manipulation clarifies a concept better than a static diagram.
- Set \`cognitiveType\` (\`memory\`, \`concept\`, \`procedure\`, or \`design\`) on quiz and hands-on nodes whose mastery is not a command check.
- When exercises are enabled, write hands-on nodes with a toolchain or inspectable asset format that fits the authentic domain, without installing anything globally.

## 4. Verify

- **Topology & domain fit:** every \`prerequisites\` slug exists, there are no cycles, the tree meets its size's quotas, no \`core\` or \`capstone\` node depends on a \`side\` node, \`recommendedGoal\` names the final capstone, \`target.surface\` and \`targetApp\` name the authentic domain tool (or \`concept\` with no app), and every \`step\` has a concrete \`detail\`. Call \`learn_read_node\` to see the tree as T3 Learn parsed it.
- **Kinds:** articles carry no \`steps\`, \`check\`, or \`exercise\` and stay under 420 words with at most 2 \`##\` headings; every hands-on node has 2 to 4 steps and a check; every quiz has 3 or 4 questions.
- **Frontmatter:** each \`material.md\` opens with YAML that parses. Quote strings containing \`: \` or starting with a backtick.
- **Glossary:** \`course/glossary.md\` exists and defines every \`[[term]]\` an article links.
- **Diagrams:** each \`mermaid\` block parses: quoted labels wherever they contain \`&\`, \`()\`, \`[]\`, or \`:\`, and no hardcoded fills or theme colors.
- **Interactive widgets:** every \` \`\`\`html-interactive title="..." \` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), uses T3 theme CSS variables, fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px).
- **Quizzes:** each \`quiz:\` block has \`passThreshold\`; every choice question has 2 or more \`options\` and in-range \`correctIndices\`; every question has an \`explanation\`.
- **Checks:** dry-run each check with \`learn_run_check\` and \`recordProgress: false\`. Untouched starter stubs fail cleanly, without crashing and without printing \`misconception:<tag>\`; a correct solution passes.

Reply with the course title, the node list grouped by cluster, what the toolchain check found, and anything the learner should install. Do not paste file contents.
`,
  "LEARNING_TASTE.md": `# Learning taste

How a T3 Learn course should feel, whatever the topic.

## Map: micro, deep, branching

- Group the graph into 2 to 5 **clusters**, each a sub-domain with its own color. A learner should name every cluster after one glance at the map.
- Open each cluster with a \`landmark\` article that says why this sub-domain matters and maps its nodes.
- Keep nodes **micro**: one idea per article, read in 1 to 3 minutes. Practice is never folded into an article; it is a \`hands-on\` node right after it. Many small nodes tame a complex topic better than a few long chapters.
- Grow the tree **deep and branching**, not long and single-file: siblings fan out from a landmark, quizzes and hands-on nodes merge branches, and clusters converge on a capstone. Put recipes in \`side\` articles that never block progress.

## Loop: diagnose, explain, practice, review

Every concept passes through this loop, spread across nodes rather than crammed into one:

1. **Diagnostic:** find out what the learner already believes. A quiz early in a cluster surfaces misconceptions before they harden.
2. **Explain:** a concrete problem first, then the rule that solves it, then one worked example.
3. **Feynman check:** the learner restates the idea. Use a \`<details>\` self-check or a short-answer quiz question.
4. **Practice:** a hands-on node whose check runs the learner's work.
5. **Error diagnosis:** a check that recognizes a specific wrong mental model prints \`misconception:<tag>\` and corrects it in one sentence.
6. **Review:** T3 Learn schedules owned nodes for spaced review. Write cues and sheets that make a 30-second review possible.

Tag each node's dominant cognitive type in \`course/LEARNING_TASTE.md\`, set it as \`cognitiveType\` in the frontmatter of the quiz or hands-on node that checks it (never on an article), and match the form to it:

| Type        | The learner must               | Best forms                                                  |
| ----------- | ------------------------------ | ----------------------------------------------------------- |
| \`memory\`    | recall facts, names, shortcuts | article with a tight \`sheet\`, quiz                          |
| \`concept\`   | predict behavior from a model  | article with a diagram, quiz with misconception distractors |
| \`procedure\` | carry out steps reliably       | hands-on, side recipe article                               |
| \`design\`    | choose between trade-offs      | capstone, short-answer quiz                                 |

## Mastery and load

- **First win in Tier 0:** a beginner or explorer makes something real before reading anything long. The first Tier 0 node is small enough to finish in about 10 minutes and ends in an output they can see: a total that appears, a cube that renders, a test that turns green. Reference tables, history, and tours of every option wait until after it.
- Climb Bloom's levels across the course: remember and understand in articles, apply in hands-on nodes, analyze in quizzes and debugging recipes, create in capstones.
- A node is done when its check passes, not when it has been read. Hints are a ladder (nudge, concept, fragment, reveal); a pass after the fragment rung still needs the twin rep.
- Respect cognitive load: introduce at most one new term per paragraph, never teach two new ideas in one example, and cut every sentence that does not change what the learner can do.
- Distractors come from real misconceptions, never from jokes or obviously wrong answers. Each wrong option should be what someone with a specific wrong model would pick, and its explanation names that model.

## Markdown craft

Articles render as editorial pages from T3 Code's Markdown.

- **Callouts:** GitHub alerts, never bold-prefixed blockquotes: \`> [!WARNING]\` for traps, \`> [!IMPORTANT]\` for invariants, \`> [!TIP]\` for idioms, \`> [!NOTE]\` for background, \`> [!CAUTION]\` for hazards.
- **Diagrams:** \`mermaid\` instead of ASCII boxes. Quote labels containing \`&\`, \`()\`, \`[]\`, or \`:\`, as in \`A["parse(input): Result"]\`. Never hardcode fills, colors, or themes: light and dark themes must both work.
- **Interactive widgets:** use \` \`\`\`html-interactive title="Widget Title" \` fenced blocks for intuition-building manipulatives (sliders, formula or matrix sandboxes, interactive steppers). Keep each widget self-contained inline HTML/CSS/JS with zero external network or CDN URLs (the sandbox CSP blocks all network access), styled with T3 theme CSS variables (\`--background\`, \`--foreground\`, \`--card\`, \`--muted\`, \`--muted-foreground\`, \`--border\`, \`--primary\`, \`--primary-foreground\`, \`--accent\`, \`--success\`, \`--warning\`, \`--destructive\`, \`--chart-1\`..\`--chart-6\`, \`--radius\`, \`--font-sans\`, \`--font-mono\`), fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px).
- **Code:** give every fence a title in its metadata (\`title="src/lib.rs"\`, \`title="Compile error: E0382"\`) and show fixes as \`diff\` fences.
- **Math:** \`$$\` blocks for formulas wherever a formula is the clearest statement.
- **Active recall:** \`<details><summary>Question</summary>Answer</details>\`, with blank lines around the Markdown inside.
- **References:** workspace files in inline code (\`exercises/<slug>.ts\`); images beside \`material.md\`, embedded by workspace path (\`course/nodes/<slug>/diagram.png\`); other nodes as \`[Title](#learn/<slug>)\`; external docs as \`[Label](https://...)\`, never bare URLs.
- **No duplicated chrome:** a hands-on node's frontmatter \`steps\` render as the checklist and the stepper handles navigation. Never repeat steps under \`## Your task\` and never end with \`Next:\` links.
- **Zoom layers:** \`cue\` is one recall sentence of about 12 words. \`sheet\` is optional: at most 80 words of scannable reference, written only when it beats the derived one, and usually left out of quizzes and hands-on nodes. Terms live in \`course/glossary.md\`.
- **Meet the learner where they are:** when their stated background maps onto a supported lens, an article's \`analogies\` frontmatter bridges each idea in one line (\`typescript\`, \`python\`, or \`excel\`).

## Domain Adaptation Matrix

| Domain                                                                | Workspace                                                                                                                                             | Traps to target                                                                                                      | Verification                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code and systems (Rust, TypeScript, Go, Python)                       | A real project the editor understands: \`Cargo.toml\`, \`tsconfig.json\` with \`strict\`, \`go.mod\`, or \`pyproject.toml\`, one module per node                | Ownership and lifetimes, narrowing, nil and error handling, mutable defaults, async ordering                         | Deterministic tests (\`cargo test --offline\`, \`node exercises/checks/<slug>.mjs\`, \`go test\`, \`python -m pytest -q\`) printing one \`PASS\`/\`FAIL\` line per case                                                                                                             |
| 3D and creative tools (Blender, Figma)                                | Inspectable starter assets and written specs: a \`.blend\` or exported scene spec, a Figma frame/variable spec, reference diagrams beside \`material.md\` | Unapplied scale, wrong pivot, modifier order, hotkeys that differ by mode, constraints and auto-layout surprises     | Set \`targetApp\` to the real app (\`Blender\`, \`Figma\`). Use \`verifierKind: hybrid\`, \`visual-uia\`, or \`file\` (for real exported specs/scripts when no app CLI is installed), plus diagnostic quizzes, and never disguise a GUI course as a generic TypeScript coding drill |
| Spreadsheets and analytics (Excel, Google Sheets, Google Analytics 4) | Realistic sample datasets: \`.csv\`, \`.xlsx\`, or exported GA4 \`.json\` payloads with messy rows, blanks, and duplicates                                  | Relative vs absolute references, \`VLOOKUP\` exact match, averages of averages, sessions vs users, attribution windows | Set \`targetApp\` to the real tool (\`Microsoft Excel / Google Sheets\`, \`Google Analytics 4\`). Use Node/Python scripts that inspect saved \`.xlsx\`/\`.csv\`/JSON payloads alongside quizzes and rubric steps (\`hybrid\` or \`file\`/\`shell\`)                                     |
| Math and conceptual theory (linear algebra, algorithms)               | Small numeric scripts and worked notebooks under \`exercises/\`                                                                                         | Order of matrix multiplication, basis confusion, off-by-one bounds, best vs worst case                               | \`$\` notation and geometric \`mermaid\` mental models in articles, diagnostic quizzes, and numeric verification scripts with tolerances                                                                                                                                    |

When a topic spans rows, pick the row of the activity the learner practices, not the subject's label.

A math or theory course with no app to practice in sets \`"target": { "surface": "concept" }\`. T3 Learn then attaches no window and offers no screen Snap until the learner attaches one themselves, such as a graphing calculator.
`,
  "forms/tree.md": `# Form: \`course/tree.json\`

Write \`course/tree.json\` first and check it against the quotas and rules below before you write any node. The example is a \`standard\` course: 19 nodes, 10 deep, 6 fan-outs, 5 merges, and no single-file run longer than 2.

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
    { "id": "ownership", "title": "Ownership", "color": "amber", "icon": "layers" },
    { "id": "borrowing", "title": "Borrowing", "color": "blue", "icon": "code" },
    { "id": "traits", "title": "Traits", "color": "violet", "icon": "box" },
    { "id": "craft", "title": "Craft", "color": "teal", "icon": "wrench" }
  ],
  "nodes": [
    {
      "slug": "ownership-map",
      "title": "Why ownership",
      "kind": "article",
      "landmark": true,
      "cluster": "ownership",
      "icon": "compass"
    },
    {
      "slug": "moves",
      "title": "Moves",
      "kind": "article",
      "cluster": "ownership",
      "prerequisites": ["ownership-map"]
    },
    {
      "slug": "copy-types",
      "title": "Copy types",
      "kind": "article",
      "cluster": "ownership",
      "prerequisites": ["ownership-map"]
    },
    {
      "slug": "fix-a-move",
      "title": "Fix a move",
      "kind": "hands-on",
      "companionOf": "moves",
      "cluster": "ownership",
      "prerequisites": ["moves"]
    },
    {
      "slug": "move-quiz",
      "title": "Ownership check-in",
      "kind": "quiz",
      "cluster": "ownership",
      "prerequisites": ["fix-a-move", "copy-types"]
    },
    {
      "slug": "borrowing-map",
      "title": "Why borrowing",
      "kind": "article",
      "landmark": true,
      "cluster": "borrowing",
      "icon": "compass",
      "prerequisites": ["move-quiz"]
    },
    {
      "slug": "shared-borrows",
      "title": "Shared borrows",
      "kind": "article",
      "cluster": "borrowing",
      "prerequisites": ["borrowing-map"]
    },
    {
      "slug": "mutable-borrows",
      "title": "Mutable borrows",
      "kind": "article",
      "cluster": "borrowing",
      "prerequisites": ["borrowing-map"]
    },
    {
      "slug": "borrow-quiz",
      "title": "Borrow check-in",
      "kind": "quiz",
      "cluster": "borrowing",
      "prerequisites": ["shared-borrows", "mutable-borrows"]
    },
    {
      "slug": "fix-a-borrow",
      "title": "Fix a borrow",
      "kind": "hands-on",
      "companionOf": "mutable-borrows",
      "cluster": "borrowing",
      "prerequisites": ["mutable-borrows"]
    },
    {
      "slug": "borrow-errors",
      "title": "Reading borrow errors",
      "kind": "article",
      "role": "side",
      "cluster": "craft",
      "icon": "bug",
      "prerequisites": ["mutable-borrows"]
    },
    {
      "slug": "lifetimes",
      "title": "Lifetimes",
      "kind": "article",
      "cluster": "borrowing",
      "prerequisites": ["borrow-quiz"]
    },
    {
      "slug": "traits-map",
      "title": "Why traits",
      "kind": "article",
      "landmark": true,
      "cluster": "traits",
      "icon": "compass",
      "prerequisites": ["move-quiz"]
    },
    {
      "slug": "display-trait",
      "title": "The Display trait",
      "kind": "article",
      "cluster": "traits",
      "prerequisites": ["traits-map"]
    },
    {
      "slug": "derive-macros",
      "title": "Derive macros",
      "kind": "article",
      "cluster": "traits",
      "prerequisites": ["traits-map"]
    },
    {
      "slug": "impl-display",
      "title": "Implement Display",
      "kind": "hands-on",
      "companionOf": "display-trait",
      "cluster": "traits",
      "prerequisites": ["display-trait"]
    },
    {
      "slug": "trait-quiz",
      "title": "Traits check-in",
      "kind": "quiz",
      "cluster": "traits",
      "prerequisites": ["derive-macros", "impl-display"]
    },
    {
      "slug": "trait-objects",
      "title": "Trait objects",
      "kind": "article",
      "cluster": "traits",
      "prerequisites": ["display-trait", "lifetimes"]
    },
    {
      "slug": "inventory-cli",
      "title": "Inventory CLI",
      "kind": "hands-on",
      "role": "capstone",
      "cluster": "craft",
      "icon": "trophy",
      "prerequisites": ["trait-objects", "trait-quiz", "fix-a-borrow"]
    }
  ]
}
\`\`\`

## Fields

- \`id\`: kebab-case course id. \`title\`: the course name. \`goal\`: one concrete sentence describing what the learner can build or do at the end. \`recommendedGoal\`: the final capstone's slug. \`targetApp\`: **required** course-level app or tool practitioners use (\`Blender\`, \`Figma\`, \`Microsoft Excel / Google Sheets\`, \`Google Analytics 4\`, \`VS Code\`); nodes inherit it unless overridden. Optional \`verifierKind\`: default verifier for hands-on nodes (\`shell\`, \`file\`, \`visual-uia\`, or \`hybrid\`). Optional \`handsOn\`: set \`"handsOn": false\` on conceptual or reading-only courses to opt out of hands-on workspace actions by default (a node can still opt in with \`handsOn: true\`).
- \`target\`: where the course is practiced, as \`{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }\`. \`surface\` is \`desktop-app\`, \`web-app\`, \`code\`, or \`concept\` (no app: T3 Learn attaches no window until the learner picks one). \`appId\` is a T3 Learn app registry id such as \`excel\`, \`blender\`, \`figma\`, \`vscode\`, or \`geogebra\`. \`versionRange\` names the app versions the steps were written for (\`>=4.0 <4.2\`, \`4.x\`, \`^4.2\`, \`~4.2\`, \`4.2\`, \`2024\`); when the learner runs another version, the tutor is told so it can translate moved controls. \`tier0: false\` keeps Tier 0 out of the app (a widget or quiz) for learners who have not opened it yet. Keep \`targetApp\` as well: older T3 Learn clients read only that string. A node may set its own \`target\` in frontmatter.
- \`clusters[]\`: \`id\` (kebab-case slug), \`title\` (at most 120 characters), \`color\`, and optional \`description\` (at most 300 characters) and \`icon\`.
- \`nodes[]\`, in topological order: \`slug\`, \`title\`, \`kind\`, \`cluster\`, \`prerequisites\` (direct ones only), and when they apply \`role\` (default \`core\`), \`landmark: true\`, \`companionOf\` (the article a \`hands-on\` node practices), \`icon\`, and \`handsOn\`.
- Slugs are lowercase kebab-case, at most 64 characters, and unique. No numeric prefixes such as \`01-\`: order comes from the array.

| Field   | Values                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| \`color\` | \`blue\`, \`amber\`, \`emerald\`, \`violet\`, \`rose\`, \`cyan\`, \`orange\`, \`teal\`                                                                                  |
| \`icon\`  | \`book\`, \`compass\`, \`help\`, \`flame\`, \`trophy\`, \`wrench\`, \`code\`, \`layers\`, \`terminal\`, \`table\`, \`chart\`, \`pen\`, \`box\`, \`sigma\`, \`git\`, \`bug\`, \`sparkles\` |
| \`role\`  | \`core\` (on the main path), \`side\` (optional, never blocks), \`capstone\` (a \`hands-on\` node that converges branches)                                      |
| \`kind\`  | \`article\` (read one idea), \`quiz\` (diagnose misconceptions), \`hands-on\` (practice with steps and a check)                                               |

Give each cluster a distinct color. Icons default by kind (\`article\` \`book\`, \`quiz\` \`help\`, \`hands-on\` \`flame\`); set \`compass\` on landmarks, \`trophy\` on the capstone, and a domain icon (\`terminal\`, \`table\`, \`sigma\`, \`git\`) when it says more.

## Names the map shows

- Titles appear under 44px tokens, at most two lines of about 22 characters. Aim for 24 characters or fewer.
- Articles are noun phrases ("Moves").
- Hands-on nodes are a verb plus the article's noun ("Fix a move").
- Quizzes are "<Cluster> check-in".
- Capstones are the thing built ("Inventory CLI").
- Every hands-on sets \`companionOf\`. Each article has at most one core companion; extra drills are \`role: side\`.
- \`recommendedGoal\` names the capstone. Its title completes "The way to …".
- \`goal\` is one learner-facing outcome sentence of at most 80 characters.
- A route to the capstone should alternate kinds: never more than 3 articles in a row without a quiz or hands-on.

## Shape quotas

| Size       | Nodes    | Depth | Fan-outs | Merges | Longest run |
| ---------- | -------- | ----- | -------- | ------ | ----------- |
| \`quick\`    | 8 to 14  | >= 4  | >= 2     | >= 1   | <= 3        |
| \`standard\` | 18 to 32 | >= 7  | >= 4     | >= 3   | <= 3        |
| \`deep\`     | 32 to 48 | >= 9  | >= 6     | >= 5   | <= 3        |

Depth counts the nodes on the longest prerequisite path. A fan-out is a node that two or more nodes list as a prerequisite; a merge is a node with two or more prerequisites. A run is a line of nodes where each is the only one built on the node before it.

## Rules

- **Micro nodes:** one idea per node. A title has at most 32 characters and never joins two ideas with "and" or "&": write two nodes.
- **Practice is its own node:** articles never carry steps, checks, or exercises. Each \`hands-on\` node lists the article or articles it practices in \`prerequisites\` and names the main one in \`companionOf\`.
- **Clusters:** 2 to 5 on \`standard\` and \`deep\` courses, 1 or 2 on \`quick\` ones. Every node names one. Each cluster opens with an \`article\` marked \`"landmark": true\`, except a single-cluster \`quick\` course.
- **Roots:** 1 entry node with no prerequisites, 2 only when two foundations are genuinely independent.
- **Transitive reduction:** each node lists only direct prerequisites, 1 to 3 of them. If C needs B and B needs A, C lists \`["B"]\`, not \`["A", "B"]\`. No cycles; every slug exists.
- **Branch and merge:** break any run before it passes 3 nodes with a sibling article, a hands-on drill, or a quiz that merges two branches. Aim for one \`quiz\` per teaching cluster, placed where its branches meet.
- **Convergence:** the course ends in a \`hands-on\` node with \`"role": "capstone"\` and 2 or more prerequisites from different branches or clusters. \`deep\` courses add an intermediate capstone.
- **Side nodes:** \`"role": "side"\` nodes (a recipe article or an optional drill) hang off one prerequisite and are never listed in any \`core\` or \`capstone\` node's \`prerequisites\`.
- **Older kinds:** courses written before these kinds use \`hub\`, \`lesson\`, \`challenge\`, \`capstone\`, and \`playbook\`. T3 Learn still reads them; write only \`article\`, \`quiz\`, and \`hands-on\`.
`,
  "forms/article.md": `# Form: \`article\`

One idea, read in 1 to 3 minutes as continuous prose.

## Contract

- \`kind: article\`, \`icon: book\` (or a domain icon). \`role: core\` by default.
- **Budget:** 120 to 320 words of body, never more than 420. At most 2 \`##\` headings, 2 code fences, and 1 diagram or widget. More than that is two ideas: split them into two articles.
- **Title:** at most 32 characters, 2 to 4 words, never two ideas joined by "and" or "&".
- Body in this order: the concrete problem, the rule that solves it, one worked example (titled fences, a \`mermaid\` diagram, a \`$$\` formula, or an \` \`\`\`html-interactive title="Widget Title" \` manipulative such as a slider or formula sandbox), one \`> [!WARNING]\` trap, and one \`<details><summary>\` self-check.
- **No practice here:** no \`steps\`, \`check\`, \`fileCheck\`, \`visualCheck\`, \`exercise\`, \`hints\`, \`twinRep\`, or \`quiz\`. Practice goes in a \`hands-on\` node that lists this article in \`prerequisites\` and \`companionOf\`; a check-in goes in a \`quiz\` node.
- \`summary\` (required): one sentence, at most 110 characters, naming what the learner can do or predict after reading. Write "Predict when assignment moves a value", not "This article covers moves". It is the lede under the title.
- \`cue\` (required): a different sentence from \`summary\`, about 12 words. It is the rule itself, shown at the end of the article as "Keep this".
- \`sheet\`: optional, at most 80 words, only when it beats the derived one.
- \`analogies\`: optional \`{ typescript?, python?, excel? }\`, one line each (at most 240 characters). Fill the lens that matches the learner's stated background when the idea has a true counterpart there, as for a TypeScript developer learning Go; leave out any lens that would mislead.
- Never set \`cognitiveType\` on an article. Put it on the quiz or hands-on node that checks the idea. An article with a cognitive type locks everything after it.
- Any \`html-interactive\` block is self-contained inline HTML/CSS/JS with zero external network or CDN URLs (CSP blocks network), styled with T3 theme CSS variables (\`--background\`, \`--foreground\`, \`--card\`, \`--muted\`, \`--muted-foreground\`, \`--border\`, \`--primary\`, \`--primary-foreground\`, \`--accent\`, \`--success\`, \`--warning\`, \`--destructive\`, \`--chart-1\`..\`--chart-6\`, \`--radius\`, \`--font-sans\`, \`--font-mono\`), fluid width, no \`100vh\` or \`height: 100%\`, and a compact vertical footprint (~220–440px). A self-grading widget posts \`window.parent.postMessage({ type: "t3-learn:result", passed, summary, criteria? }, "*")\`: \`passed\` is a boolean, \`summary\` one sentence of at most 500 characters, \`criteria\` optional \`{ label, passed, detail? }\` rows, and the whole message under 2 KB. The learner confirms it before it is recorded.

## Landmark and side articles

- \`landmark: true\` marks the article that opens a cluster: why the sub-domain matters, then three bullets starting "After this cluster you can…". The map already shows the nodes; do not draw them again. Use \`icon: compass\`.
- \`role: side\` marks an optional recipe off the main path: a debugging workflow, a toolchain idiom, or a lookup table (symptom, cause, fix). It has exactly 1 prerequisite and no core node depends on it.

## Beat lessons

Write continuous prose. Set \`format: beats\` only when the learner asks for it, or when a code listing must stay on screen while the prose walks through it line by line.

- Separate beats with a \`+++\` line. A beat opening with a \`#\` to \`###\` heading starts a new section.
- A \` \`\`\`stage <kind> \` fence puts \`code\` (add the language: \` \`\`\`stage code rust \`), \`formula\`, \`mermaid\`, \`image\`, or \`html-interactive\` on the stage. Later beats keep it until another stage fence replaces it.
- Modifiers go in the fence info: \`focus=L3-L5\` (or an identifier, \`focus=total\`) highlights lines or a symbol, \`dim\` fades everything outside the focus, and \`reveal=L1-L4\` shows only those parts so far.

\`[[term]]\` or \`[[term|label]]\` links a definition from \`course/glossary.md\`, shown without a model call.

## Template

\`\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Moves
kind: article
cluster: ownership
icon: book
summary: "Predict when assignment moves a value."
cue: "Assigning a non-Copy value moves it; the old binding becomes unusable."
---

# Moves

You hand a \`String\` to a function, then try to print it, and the compiler refuses. The value was **moved**: every value has one [[owner]], and \`let b = a;\` makes \`b\` the owner.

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

A diagnostic checkpoint where branches meet. T3 Learn renders the \`quiz:\` block as an interactive quiz, grades it in the client, and records the result as the node's check, so a quiz needs no \`exercise\`, no shell \`check\`, and no \`steps\`.

## Contract

- \`kind: quiz\`, \`icon: help\`, \`verifierKind: hybrid\`.
- \`quiz.passThreshold\`: \`0.75\` for 4 questions and \`0.66\` for 3, so one miss still passes. Memory nodes stay at \`0.9\`. A fraction; \`75\` also means 75%.
- 3 or 4 \`questions\`, each aimed at one named misconception from the articles before it, mixing \`single-choice\`, \`multi-choice\`, and \`short-answer\`. Each has a stable \`id\`, a \`prompt\`, and an \`explanation\`.
- \`explanation\`: start with why the right answer holds, then one sentence per distractor: "If you picked X, you were treating Y as Z." The UI shows one explanation for every pick.
- Choice questions: 2 to 5 \`options\` and \`correctIndices\` (zero-based; \`answer: 1\` and \`answers: [0, 2]\` are accepted shorthands). \`single-choice\` has exactly one correct index.
- Every distractor is what someone holding a specific wrong model would pick. Tag the question with \`misconceptionTag\` (kebab-case) so a miss lands in the Mistake Journal.
- \`short-answer\` questions carry a \`sampleAnswer\` the tutor compares against.
- Body: 1 or 2 sentences of framing. No new teaching, no \`sheet\`.

## Template

\`\`\`markdown title="course/nodes/<slug>/material.md"
---
title: Ownership check-in
kind: quiz
cluster: ownership
icon: help
verifierKind: hybrid
cue: "Moves, borrows, and Copy: can you predict what compiles?"
quiz:
  passThreshold: 0.66
  questions:
    - id: string-move
      kind: single-choice
      prompt: "After \`let b = a;\` where \`a: String\`, what is \`a\`?"
      options:
        - A deep copy of \`b\`
        - Moved and unusable
        - A borrowed reference to \`b\`
      correctIndices: [1]
      explanation: "\`String\` is not \`Copy\`, so assignment moves it. If you picked a deep copy, you were treating every type like an integer. If you picked a reference, you were treating assignment as a borrow."
      misconceptionTag: move-is-copy
    - id: copy-types
      kind: multi-choice
      prompt: Which of these types are \`Copy\`?
      options: ["i32", "String", "bool", "Vec<u8>"]
      correctIndices: [0, 2]
      explanation: "Scalars are \`Copy\`; types that own heap memory are not, whatever they contain. If you picked \`Vec<u8>\`, you were treating a container as \`Copy\` because its elements are."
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
  "forms/hands-on.md": `# Form: \`hands-on\`

Applied practice, split out of the article it practices: a short brief, 2 to 4 steps, and a check that runs the learner's work.

## Contract

- \`kind: hands-on\`, \`icon: flame\` (or a domain icon), \`targetApp\` (inherited from \`tree.json\` or set to the real domain tool), and \`verifierKind: shell\` (or \`hybrid\`, \`file\`, or \`visual-uia\` when verified through an app file or rubric). Hands-on nodes are practised in the target app by default; set \`handsOn: false\` to opt one out.
- \`prerequisites\`: the article or articles this practices. \`companionOf\`: the main one, so the map and reader pair them.
- **Brief:** 60 to 180 words stating the situation, the expected behavior, and one example input and output. Teaching belongs in the articles before it.
- 2 to 4 \`steps\`, EVERY step carrying \`id\`, \`title\`, and concrete \`detail\` acceptance criteria mapping to observable check cases.
- **A check:** \`check\` runs a deterministic script under \`exercises/checks/\` that prints one \`PASS <case>\` or \`FAIL <case>: <why>\` line per case and exits non-zero on any failure, with no network, no installs, and well under \`timeoutMs\`. Office and localized apps use \`fileCheck\`; state no saved file shows uses \`visualCheck\`. Without exercises, write rubric \`steps\` with \`verifierKind: hybrid\` instead.
- \`exercise\`: a starter file inside the workspace with TODO stubs the learner completes.
- \`misconceptionRules\`: the script prints \`misconception:<tag>\` only when the submission shows that wrong model. Guard each one so an untouched starter stub fails cleanly and stays silent.
- \`hints\`: exactly four rungs in order: nudge, concept, fragment, reveal.
- \`twinRep\`: a near-transfer task (same concept, different scenario or data shape). Put its stub in the same exercise file under a \`// Twin rep:\` comment and test it under \`--twin\` in the same script. Solving it must never break the main check.
- Steps done in an app add version-resilient metadata so the tutor can still guide a learner whose menus moved: \`intent\` (what the step achieves), \`shortcuts\` (\`Ctrl+B\`, or \`{ win, mac, linux, default }\`), \`command\` (a menu-search or CLI command), \`locate: { labels: [...], roles?: [...], region? }\` (accessible labels to look for, such as \`[Bevel, Add Modifier]\`, and a coarse area such as \`properties panel\`), and \`versionRange\` when this step's path holds only for some versions.
- \`fileCheck: { path, assertions }\` grades a saved file with \`xlsx-cell\` (\`cell\`, \`sheet?\`, \`formulaContains?\`, \`formulaEquals?\`, \`valueEquals?\`, \`tolerance?\`), \`docx-heading\` (\`level\`, \`textContains\`), \`pptx-slide\` (\`index\`, \`titleContains?\`, \`minBullets?\`), or \`text-contains\` assertions; a saved file reads the same in every language. \`visualCheck: { predicates, rubric? }\` grades \`element\`, \`value\`, and \`title\` predicates over the captured window, with a \`rubric\` telling the tutor what to look for.

## Capstone and side drills

- **Capstone:** \`role: capstone\`, \`icon: trophy\`, and 2 or more \`prerequisites\` from different branches or clusters. The brief may add an architecture \`mermaid\` diagram and a short acceptance list; 3 or 4 steps, one per milestone. Hints point back to the articles by \`[Title](#learn/<slug>)\`, and the \`twinRep\` is a small feature extension, never a rebuild.
- **Side drill:** \`role: side\` for an optional drill on one article. It has exactly 1 prerequisite and no core node depends on it.

## Template

\`\`\`markdown title="course/nodes/<slug>/material.md"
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

const SIZE_LAYOUT = {
  quick: "1 or 2 clusters, at least 1 `quiz` and 1 `hands-on` node, and a converging capstone",
  standard:
    "2 to 4 clusters, each opened by a `landmark` article, with a `quiz` where each cluster's branches meet, 3 or 4 `hands-on` nodes, 1 or 2 `side` recipes, and a converging capstone",
  deep: "3 to 5 clusters, each opened by a `landmark` article with its own `quiz` and `hands-on` nodes, 2 to 4 `side` nodes, an intermediate capstone, and a final converging capstone",
} satisfies Record<LearnGenerateCourseSpec["size"], string>;

const sizeGuidance = (size: LearnGenerateCourseSpec["size"]) => {
  const quota = LEARN_TREE_QUOTAS[size];
  return `\`${size}\`: ${quota.minNodes} to ${quota.maxNodes} nodes, at least ${quota.minDepth} deep, with at least ${quota.minFanOuts} fan-outs and ${quota.minMerges} merges and no run longer than ${quota.maxChain}, in ${SIZE_LAYOUT[size]}.`;
};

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
      ? `Size of the addition: ${sizeGuidance(spec.size)}`
      : `Size: ${sizeGuidance(spec.size)}`,
    spec.includeExercises
      ? "Exercises: on. Every `hands-on` node gets a starter `exercise` and a deterministic `check` (or authentic rubric steps with `verifierKind: hybrid`/`visual-uia`/`file` when practicing in a GUI app without a CLI)."
      : "Exercises: off. This course is reading material plus quizzes.",
    "",
    "Follow the `t3-learn-author` pack at the end of this message: its `SKILL.md` workflow, its `LEARNING_TASTE.md`, and the form for each node's `kind` (`article`, `quiz`, `hands-on`).",
    "",
    "## Before you write",
    expand
      ? "Read the existing `course/` folder, including `course/LEARNING_TASTE.md` when present, and call `learn_read_node` with this workspaceRoot to see the current tree. Keep existing nodes, slugs, clusters, and the course id. Attach new nodes to the existing DAG (inside an existing cluster, as a new cluster opened by a `landmark` article, as a `side` node, or as a new converging capstone), never as detached roots."
      : "If `course/` already exists, replace its tree and node files with the new course.",
    "Never touch `.t3learn/`: it holds the learner's progress and accepted patches. Never touch `AGENTS.md`.",
    "",
    "## Phase 1: taste",
    expand
      ? "Update `course/LEARNING_TASTE.md` for the new material, creating it if it is missing, before writing any node."
      : "Write `course/LEARNING_TASTE.md` for this topic, level, and toolchain before writing any node.",
    "",
    "## Phase 2: files T3 Learn reads",
    "- `course/tree.json` by `forms/tree.md`, written first and checked against the shape quotas for this size before any node. It wins over `course/LEARNING_TREE.md`; keep one tree. Set top-level `targetApp` to the real tool practitioners use. Slugs are lowercase kebab-case and unique. No numeric prefixes such as `01-`: order comes from the array.",
    "- For every node, `course/nodes/<slug>/material.md`: YAML frontmatter, then the body starting with `# <Node title>`, matching the form for its `kind`. Repeat `kind`, `cluster`, and `icon` in the frontmatter; it overrides `tree.json`. Give every item in `steps:` an `id`, `title`, and concrete `detail` acceptance criteria.",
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
          "Leave out `exercise`, `check`, `hints`, and `twinRep`. Keep `quiz` nodes: T3 Learn grades them itself. Write `hands-on` work as rubric `steps` with `verifierKind: hybrid`, for the tutor to verify.",
        ),
    "",
    "## Phase 3: verify, then report",
    `- Call \`learn_read_node\` with workspaceRoot \`${root}\` and confirm the graph is an acyclic DAG where every node appears, every \`prerequisites\` slug exists, \`recommendedGoal\` names a real capstone, no \`core\` or \`capstone\` node depends on a \`side\` node, every node shows the \`kind\` and \`cluster\` you intended, \`targetApp\` is set, and every step has a concrete \`detail\`. `.trimEnd(),
    "- Confirm every `quiz:` block has a `passThreshold` and 3 or 4 questions with in-range `correctIndices`, every article stays under 420 words with no `steps`, `check`, or `exercise`, and every `hands-on` node has 2 to 4 steps and a check.",
    spec.includeExercises
      ? "- Dry-run each main check with `learn_run_check` with `recordProgress: false`, and each `--twin` check; both must fail cleanly on the starter stubs without crashing or printing `misconception:<tag>`, leaving the learner's progress untouched. Fix anything that errors instead of failing."
      : null,
    "- Reply with a short summary: the course title, the nodes grouped by cluster, and anything I should know. Do not paste file contents.",
    "",
    "## Authoring pack",
    ...Object.entries(LEARN_AUTHORING_PACK).map(([file, contents]) => packSection(file, contents)),
  ).trimEnd();
}
