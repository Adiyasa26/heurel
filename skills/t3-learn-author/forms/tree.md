# Form: `course/tree.json`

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
```

## Fields

- `id`: kebab-case course id. `title`: the course name. `goal`: one concrete sentence describing what the learner can build or do at the end. `recommendedGoal`: the final capstone's slug. `targetApp`: **required** course-level app or tool practitioners use (`Blender`, `Figma`, `Microsoft Excel / Google Sheets`, `Google Analytics 4`, `VS Code`); nodes inherit it unless overridden. Optional `verifierKind`: default verifier mode (`shell`, `file`, `visual-uia`, or `hybrid`). Optional `handsOn`: set `"handsOn": false` on conceptual or reading-only courses to opt out of hands-on workspace actions by default (omitted defaults to auto-detection; a node can still opt in with `handsOn: true`).
- `target`: where the course is practiced, as `{ "surface", "appId"?, "displayName"?, "versionRange"?, "tier0"? }`. `surface` is `desktop-app`, `web-app`, `code`, or `concept` (no app: T3 Learn attaches no window until the learner picks one). `appId` is a T3 Learn app registry id such as `excel`, `blender`, `figma`, `vscode`, or `geogebra`. `versionRange` names the app versions the steps were written for (`>=4.0 <4.2`, `4.x`, `^4.2`, `~4.2`, `4.2`, `2024`); when the learner runs another version, the tutor is told so it can translate moved controls. `tier0: false` keeps Tier 0 out of the app (a widget or quiz) for learners who have not opened it yet. Keep `targetApp` as well: older T3 Learn clients read only that string, and T3 Learn derives `target` from it when `target` is missing. A node may set its own `target` in frontmatter.
- `clusters[]`: `id` (kebab-case slug), `title` (at most 120 characters), `color`, and optional `description` (at most 300 characters) and `icon`.
- `nodes[]`, listed in topological order: `slug`, `title`, `role`, `kind`, `cluster`, `icon`, `prerequisites` (direct ones only), and optional `handsOn` (`true` | `false`) to override eligibility for that node.
- **Hands-on eligibility defaults:** per-node `handsOn` (in `material.md` frontmatter, then `tree.json`) always wins; otherwise course-level `"handsOn": false` disables hands-on; otherwise `quiz` is `false`, `challenge` / `capstone` and any node with an `exercise`, command `check`, or `verifierKind` (`shell`, `file`, `visual-uia`, `hybrid`) are `true`, and reading `hub` / conceptual `lesson` / conceptual `playbook` nodes are `false`.
- Slugs are lowercase kebab-case, at most 64 characters, and unique. No numeric prefixes such as `01-`: order comes from the array.

| Field   | Values                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `color` | `blue`, `amber`, `emerald`, `violet`, `rose`, `cyan`, `orange`, `teal`                                                                                  |
| `icon`  | `book`, `compass`, `help`, `flame`, `trophy`, `wrench`, `code`, `layers`, `terminal`, `table`, `chart`, `pen`, `box`, `sigma`, `git`, `bug`, `sparkles` |
| `role`  | `core` (on the main path), `side` (optional, never blocks), `capstone` (converges branches)                                                             |
| `kind`  | `hub`, `lesson`, `quiz`, `challenge`, `capstone`, `playbook`                                                                                            |

Give each cluster a distinct color. Default icons by kind: `hub` uses `compass`, `lesson` uses `book`, `quiz` uses `help`, `challenge` uses `flame`, `capstone` uses `trophy`, and `playbook` uses `wrench`; pick a domain icon (`terminal`, `table`, `sigma`, `git`) when it says more.

## Rules

- **Clusters:** 2 to 5 on `standard` and `deep` courses; 1 or 2 on `quick` ones. Every node names one. Each cluster opens with a `hub`, except a single-cluster `quick` course.
- **Roots:** 1 entry node with no prerequisites, 2 only when two foundations are genuinely independent. Never a row of disconnected pillars.
- **Transitive reduction:** each node lists only direct prerequisites, 1 to 3 of them. If C needs B and B needs A, C lists `["B"]`, not `["A", "B"]`. No cycles; every slug exists.
- **Convergence:** the course ends in a `capstone` with 2 or more prerequisites drawn from different branches or clusters. `deep` courses add an intermediate capstone.
- **Side nodes:** `role: "side"` nodes (usually `playbook`) hang off one prerequisite and are never listed in any `core` or `capstone` node's `prerequisites`.
- **Variety:** `standard` and `deep` courses use at least 4 different kinds, and when exercises are enabled `standard` courses include 3 to 4 hands-on exercises (~1 per cluster across `challenge`, `capstone`, and optional drills) plus at least 1 `quiz`. Never run three `lesson` nodes in a row without a `quiz` or `challenge`.
- **Kind and role agree:** `kind: "capstone"` pairs with `role: "capstone"`, `kind: "playbook"` with `role: "side"`, and every other kind with `role: "core"`.
