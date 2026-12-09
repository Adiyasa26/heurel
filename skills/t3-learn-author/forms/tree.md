# Form: `course/tree.json`

Write `course/tree.json` first and check it against the quotas and rules below before you write any node. The example is a `standard` course: 19 nodes, 10 deep, 6 fan-outs, 5 merges, and no single-file run longer than 2.

```json title="course/tree.json"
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
```

## Fields

- `id`: kebab-case course id. `title`: the course name. `goal`: one concrete sentence describing what the learner can build or do at the end. `recommendedGoal`: the final capstone's slug. `targetApp`: **required** course-level app or tool practitioners use (`Blender`, `Figma`, `Microsoft Excel / Google Sheets`, `Google Analytics 4`, `VS Code`); nodes inherit it unless overridden. Optional `verifierKind`: default verifier for hands-on nodes (`shell`, `file`, `visual-uia`, or `hybrid`). Optional `handsOn`: set `"handsOn": false` on conceptual or reading-only courses to opt out of hands-on workspace actions by default (a node can still opt in with `handsOn: true`).
- `target`: where the course is practiced, as `{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }`. `surface` is `desktop-app`, `web-app`, `code`, or `concept` (no app: T3 Learn attaches no window until the learner picks one). `appId` is a T3 Learn app registry id such as `excel`, `blender`, `figma`, `vscode`, or `geogebra`. `versionRange` names the app versions the steps were written for (`>=4.0 <4.2`, `4.x`, `^4.2`, `~4.2`, `4.2`, `2024`); when the learner runs another version, the tutor is told so it can translate moved controls. `tier0: false` keeps Tier 0 out of the app (a widget or quiz) for learners who have not opened it yet. Keep `targetApp` as well: older T3 Learn clients read only that string. A node may set its own `target` in frontmatter.
- `clusters[]`: `id` (kebab-case slug), `title` (at most 120 characters), `color`, and optional `description` (at most 300 characters) and `icon`.
- `nodes[]`, in topological order: `slug`, `title`, `kind`, `cluster`, `prerequisites` (direct ones only), and when they apply `role` (default `core`), `landmark: true`, `companionOf` (the article a `hands-on` node practices), `icon`, and `handsOn`.
- Slugs are lowercase kebab-case, at most 64 characters, and unique. No numeric prefixes such as `01-`: order comes from the array.

| Field   | Values                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `color` | `blue`, `amber`, `emerald`, `violet`, `rose`, `cyan`, `orange`, `teal`                                                                                  |
| `icon`  | `book`, `compass`, `help`, `flame`, `trophy`, `wrench`, `code`, `layers`, `terminal`, `table`, `chart`, `pen`, `box`, `sigma`, `git`, `bug`, `sparkles` |
| `role`  | `core` (on the main path), `side` (optional, never blocks), `capstone` (a `hands-on` node that converges branches)                                      |
| `kind`  | `article` (read one idea), `quiz` (diagnose misconceptions), `hands-on` (practice with steps and a check)                                               |

Give each cluster a distinct color. Icons default by kind (`article` `book`, `quiz` `help`, `hands-on` `flame`); set `compass` on landmarks, `trophy` on the capstone, and a domain icon (`terminal`, `table`, `sigma`, `git`) when it says more.

## Names the map shows

- Titles appear under 44px tokens, at most two lines of about 22 characters. Aim for 24 characters or fewer.
- Articles are noun phrases ("Moves").
- Hands-on nodes are a verb plus the article's noun ("Fix a move").
- Quizzes are "<Cluster> check-in".
- Capstones are the thing built ("Inventory CLI").
- Every hands-on sets `companionOf`. Each article has at most one core companion; extra drills are `role: side`.
- `recommendedGoal` names the capstone. Its title completes "The way to …".
- `goal` is one learner-facing outcome sentence of at most 80 characters.
- A route to the capstone should alternate kinds: never more than 3 articles in a row without a quiz or hands-on.

## Shape quotas

| Size       | Nodes    | Depth | Fan-outs | Merges | Longest run |
| ---------- | -------- | ----- | -------- | ------ | ----------- |
| `quick`    | 8 to 14  | >= 4  | >= 2     | >= 1   | <= 3        |
| `standard` | 18 to 32 | >= 7  | >= 4     | >= 3   | <= 3        |
| `deep`     | 32 to 48 | >= 9  | >= 6     | >= 5   | <= 3        |

Depth counts the nodes on the longest prerequisite path. A fan-out is a node that two or more nodes list as a prerequisite; a merge is a node with two or more prerequisites. A run is a line of nodes where each is the only one built on the node before it.

## Rules

- **Micro nodes:** one idea per node. A title has at most 32 characters and never joins two ideas with "and" or "&": write two nodes.
- **Practice is its own node:** articles never carry steps, checks, or exercises. Each `hands-on` node lists the article or articles it practices in `prerequisites` and names the main one in `companionOf`.
- **Clusters:** 2 to 5 on `standard` and `deep` courses, 1 or 2 on `quick` ones. Every node names one. Each cluster opens with an `article` marked `"landmark": true`, except a single-cluster `quick` course.
- **Roots:** 1 entry node with no prerequisites, 2 only when two foundations are genuinely independent.
- **Transitive reduction:** each node lists only direct prerequisites, 1 to 3 of them. If C needs B and B needs A, C lists `["B"]`, not `["A", "B"]`. No cycles; every slug exists.
- **Branch and merge:** break any run before it passes 3 nodes with a sibling article, a hands-on drill, or a quiz that merges two branches. Aim for one `quiz` per teaching cluster, placed where its branches meet.
- **Convergence:** the course ends in a `hands-on` node with `"role": "capstone"` and 2 or more prerequisites from different branches or clusters. `deep` courses add an intermediate capstone.
- **Side nodes:** `"role": "side"` nodes (a recipe article or an optional drill) hang off one prerequisite and are never listed in any `core` or `capstone` node's `prerequisites`.
- **Older kinds:** courses written before these kinds use `hub`, `lesson`, `challenge`, `capstone`, and `playbook`. T3 Learn still reads them; write only `article`, `quiz`, and `hands-on`.
