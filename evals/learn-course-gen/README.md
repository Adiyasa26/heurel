# Learn Course Generation Eval

Deterministically grades generated Heurel Mode course workspaces on a **100-point** rubric across 8 quality dimensions (114 raw points, scaled to 100). A run passes when `totalScore >= 90` and `criticalFailures.length === 0`.

## Benchmark Domains

`cases.ts` defines 8 `standard` courses (`includeExercises: true`). The two `*-first-win` cases are absolute beginners, whose first Tier 0 node should end in something they made before any heavy reference material:

| Case ID             | Topic                                                                          | Level        | Requires Math | Min Exercises |
| ------------------- | ------------------------------------------------------------------------------ | ------------ | ------------- | ------------: |
| `blender`           | Blender Hard-Surface Modeling & Procedural Shading                             | beginner     | no            |             3 |
| `spreadsheet`       | Spreadsheet Financial Modeling & Formula Mastery (Excel & Google Sheets)       | intermediate | no            |             4 |
| `google-analytics`  | Google Analytics 4 (GA4): Event Tracking, Funnels & Attribution                | intermediate | no            |             3 |
| `figma`             | Figma UI Systems: Auto Layout, Components & Design Tokens                      | intermediate | no            |             3 |
| `math`              | Linear Algebra for Builders: Vectors, Matrices & Eigenvalues                   | beginner     | yes           |             4 |
| `excel-first-win`   | Excel from Zero: Your First Monthly Budget                                     | beginner     | no            |             3 |
| `blender-first-win` | Blender from Zero: Your First Rendered Scene                                   | beginner     | no            |             3 |
| `go-for-typescript` | I want to learn Go (a TypeScript developer, graded for `typescript` analogies) | intermediate | no            |             3 |

## 100-Point Rubric

1. **Schema & Parser Integrity (20 pts)** — `course/LEARNING_TASTE.md` (>= 150 words, domain-adapted), clean workspace root (no `AGENTS.md`; the app itself creates `.heurel-learn/`), valid `course/tree.json` (`id`, `title`, `goal`, `recommendedGoal`, allowed cluster colors), strict YAML frontmatter in every `course/nodes/<slug>/material.md`, and an H1 heading per node.
2. **DAG & NixMap Graph Quality (20 pts)** — acyclic prerequisite graph, valid prerequisite slugs, 1–2 root nodes, zero transitive-reduction redundancies, zero `side` nodes in `core`/`capstone` prerequisites, cluster coverage, non-linear branching converging into a capstone, and a clean `compileLearnCourseBlueprint` report: every practice node verifiable, safe check commands, valid quizzes, distinct twin reps, and no long uncheckable chains or shared check commands. Node count is not graded.
3. **Node Kind Variety & Pacing (18 pts)** — all three kinds (`article | quiz | hands-on`; older kinds read through `normalizeLearnNodeKind` but cost purity points), type purity (articles and quizzes carry no `steps`, `check`, or `exercise`; `hands-on` nodes have 2–4 steps and a check or `hybrid` rubric), quizzes with 3–4 questions, `hands-on` steps with detail + 4-rung hints + a `twinRep` wherever the node has a check to rerun + a 40–250 word brief, article pacing (median 120–320 words, penalizing stubs `< 60` and anything over 420), and one idea per node (titles of at most 32 characters without "and", at most 2 `##` sections per article).
4. **Rich Formatting & Visual Craft (15 pts)** — GFM alerts with 0 plain `> **...:**` trap blockquotes, `>= 2` valid Mermaid diagrams verified via `pele` plus syntax hygiene (no HTML tags, no hardcoded hex colors, no unquoted special characters in node labels), 0 ASCII box-drawing diagrams, titled code fences (`title="..."`), balanced `<details><summary>` quick-checks on articles, `$$` math blocks when `requiresMath` is true, and 0 chrome-duplication anti-patterns (`Next: [` footers, verbatim `## Your task`, bare/broken URLs).
5. **Pedagogical Depth & Domain Fidelity (15 pts)** — domain-authentic `targetApp` and `verifierKind`, deep domain keyword coverage, misconception-specific `[!WARNING]` traps and diagnostic tags/rules, progressive 4-rung hints, and distinct near-transfer `twinRep` prompts.
6. **Interactive Quiz Quality (10 pts)** — at least 1 `quiz` node with `>= 3` schema-valid questions (`id`, `kind|type`, `prompt`, valid `options` + in-bounds answer indices or `sampleAnswer`, `explanation`, `misconceptionTag`), valid `passThreshold`, and question kind variety.
7. **Verifier & Execution Hygiene (10 pts)** — declared `exercise` paths exist inside `courseRoot` without traversal, shell check commands reference existing files (and with `--dry-run-checks`, starter stubs fail cleanly within a bounded timeout without crashes or premature `misconception:` output; dry runs start one allowlisted program with no shell and none of the grader's environment, as the app does), and non-shell `hands-on` nodes define concrete step acceptance criteria.
8. **Learn v3 Mechanics (6 pts)** — `course/glossary.md` with >= 3 terms defining every `[[term]]` link, `analogies` on >= 2 nodes for a case with an `analogyLens`, and a `## Experience plan` in `course/LEARNING_TASTE.md` naming every `quiz` and `hands-on` node (its environment, evidence, and the wrong answers its check rejects).

## Run

From `evals/`:

```sh
# Grade a single generated course workspace
pnpm learn-course-gen --course /path/to/generated-course --case math --dry-run-checks

# Grade a batch of generated courses (<caseId>__<modelSlug>/ or */eval-meta.json)
pnpm learn-course-gen --runs-dir runs/my-batch --out runs/my-batch-report --dry-run-checks

# Compare against a previous baseline results.json
pnpm learn-course-gen --runs-dir runs/candidate --baseline runs/baseline/results.json --out runs/candidate-report
```

- `--out <dir>` writes `results.json` (structured report + deltas) and `summary.md` (tables + findings). Both list folders that name no known case, which are not graded.
- Cost: **$0** for grading itself (deterministic local evaluation; no LLM calls).

## Add a Case

Add an entry to `LEARN_COURSE_GEN_CASES` in `cases.ts` with the topic, level, background, domain keywords, expected `targetApp` patterns, expected `verifierKind` values, `requiresMath`, and `minExercises`. Keep grader invariants covered in `run.test.ts`.
