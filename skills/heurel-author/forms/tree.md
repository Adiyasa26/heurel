# Form: `course/tree.json`

Write `course/tree.json` first and validate it against the **Discriminability Rule** and **4C/ID progressive whole tasks (`v0 -> v4`)** before writing any node. The example below focuses on 4 core generators across 4 clusters, keeps every single-file chain at most 2 nodes long, and converges onto one `v4` capstone.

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

- `id`: kebab-case course id. `title`: the course name. `goal`: one concrete sentence describing what the learner can build, audit, or do at the end. `recommendedGoal`: the final capstone's slug. `targetApp`: **required** course-level app or tool practitioners use (`Blender`, `Figma`, `Microsoft Excel / Google Sheets`, `Google Analytics 4`, `VS Code`); nodes inherit it unless overridden. Optional `verifierKind`: default verifier for hands-on nodes (`shell`, `file`, `visual-uia`, or `hybrid`). Optional `handsOn`: set `"handsOn": false` on conceptual or reading-only courses.
- `target`: where the course is practiced, as `{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }`. `surface` is `desktop-app`, `web-app`, `code`, or `concept` (no app: Heurel attaches no window until the learner picks one). Keep `targetApp` as well for legacy clients.
- `clusters[]`: `id` (kebab-case slug), `title` (at most 120 characters), `color`, and optional `description` (at most 300 characters) and `icon`.
- `nodes[]`, in topological order: `slug`, `title`, `kind`, `cluster`, `prerequisites` (direct ones only), and when they apply `role` (default `core`), `landmark: true`, `companionOf` (the article a `hands-on` node practices), `icon`, `handsOn`, and `buildsOn` (at most 3 lesson codes from connected courses).
- Heurel adds an `id` to each node. It ties the learner's results to the lesson, so keep it when you rename or move the node, and never invent or copy one.
- Slugs are lowercase kebab-case, at most 64 characters, and unique. No numeric prefixes such as `01-`: order comes from the array.

| Field   | Values                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `color` | `blue`, `amber`, `emerald`, `violet`, `rose`, `cyan`, `orange`, `teal`                                                                                  |
| `icon`  | `book`, `compass`, `help`, `flame`, `trophy`, `wrench`, `code`, `layers`, `terminal`, `table`, `chart`, `pen`, `box`, `sigma`, `git`, `bug`, `sparkles` |
| `role`  | `core` (on the main path), `side` (optional, never blocks), `capstone` (a `hands-on` node that converges branches)                                      |
| `kind`  | `article` (compiled concept card), `quiz` (diagnose misconceptions), `hands-on` (whole-task practice with check)                                        |

## Names the map shows

- Titles appear under 44px tokens, at most two lines of about 22 characters. Aim for 24 characters or fewer (at most 32).
- Articles are noun phrases ("Moves").
- Hands-on nodes are a verb plus the article's noun ("Fix a move").
- Quizzes are "<Cluster> check-in".
- Capstones are the thing built or audited ("Inventory CLI").
- Every non-capstone hands-on sets `companionOf`. Each article has at most one core companion; extra drills are `role: side`.
- `recommendedGoal` names the capstone. `goal` is one learner-facing outcome sentence of at most 80 characters.

## Discriminability Rule & course scope

Do **not** pad graphs to hit rigid node-count, depth, or fan-out quotas. Size the graph by the domain's real failure signatures:

| Scope      | Generator focus              | Whole-task arc           | Leaf-chain cap           |
| ---------- | ---------------------------- | ------------------------ | ------------------------ |
| `quick`    | 2 to 3 core generators       | `v0 -> v2` + capstone    | <= 3 nodes without merge |
| `standard` | 4 to 5 core generators       | `v0 -> v4` + capstone    | <= 3 nodes without merge |
| `deep`     | 5 core generators + branches | `v0 -> v4` + 2 capstones | <= 3 nodes without merge |

## Rules

- **Discriminability Rule:** split concepts into separate nodes only when they produce **independent failure signatures** and need separate checks. Never split just to inflate node count, and never pack two distinct failure signatures into one title joined by "and" or "&".
- **4C/ID whole-task milestones:** every hands-on node connects to a progressive version (`v0 -> v4`) of one authentic task via `parentQuestion` and `wholeTaskVersion`.
- **Practice is its own node:** articles never carry steps, checks, or exercises. Each `hands-on` node lists the article or articles it practices in `prerequisites` and names the main one in `companionOf`.
- **Clusters:** 1 to 5 clusters, each opened by a `landmark: true` article on multi-cluster courses.
- **Roots & transitive reduction:** 1 entry node with no prerequisites (2 only when foundations are genuinely independent). List only direct prerequisites (1 to 3). No cycles; every slug exists.
- **Keep leaf chains <= 3:** never run more than 3 nodes single-file without branching, merging, or reaching a whole-task milestone (`wholeTaskVersion` or `capstone`).
- **Convergence:** end in a `hands-on` node with `"role": "capstone"` and 2 or more prerequisites from different branches or clusters.
- **Side nodes:** `"role": "side"` nodes hang off one prerequisite and are never listed in any `core` or `capstone` node's `prerequisites`.
- **Older kinds:** legacy courses used `hub`, `lesson`, `challenge`, `capstone`, and `playbook`. Heurel still reads them; author only `article`, `quiz`, and `hands-on`.
