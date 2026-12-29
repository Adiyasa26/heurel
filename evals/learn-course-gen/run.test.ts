// Unit tests for the deterministic learn-course-gen grader and batch reporter.
// oxlint-disable effecttsgo/node-builtin-import -- Tests build course directories in a temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { getLearnCourseGenCase, LEARN_COURSE_GEN_CASES } from "./cases.ts";
import { gradeGeneratedCourse, type LearnCourseEvalResult } from "./grade.ts";
import {
  buildBatchReport,
  computeBaselineDeltas,
  evaluateRunsDirectory,
  formatSummaryMarkdown,
  parseRunDirectoryMeta,
} from "./run.ts";

const tempDirs: string[] = [];

function createTempDir(prefix = "heurel-learn-course-eval-"): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relPath: string, content: string): void {
  const fullPath = NodePath.join(root, relPath);
  NodeFS.mkdirSync(NodePath.dirname(fullPath), { recursive: true });
  NodeFS.writeFileSync(fullPath, content, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && NodeFS.existsSync(dir)) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const MATH_CASE = getLearnCourseGenCase("math")!;

interface MicroArticle {
  readonly slug: string;
  readonly title: string;
  readonly cluster: string;
  readonly prerequisites: ReadonlyArray<string>;
  readonly landmark?: boolean;
  readonly problem: string;
  readonly rule: string;
  readonly trap: string;
  readonly question: string;
  readonly answer: string;
}

/** Small single-idea articles that give the fixture a standard-size, branching tree. */
const MICRO_ARTICLES: ReadonlyArray<MicroArticle> = [
  {
    slug: "vector-addition",
    title: "Vector Addition",
    cluster: "foundations",
    prerequisites: ["course-hub"],
    problem:
      "A robot moves three steps east and then two steps north. You want one vector that describes the whole trip, so you can reason about the final position without replaying every move.",
    rule: "Add vectors component by component: each coordinate of the sum is the sum of matching coordinates. Geometrically, place each vector tip to tail and the sum runs from the first tail to the last tip.",
    trap: "Adding a vector to a scalar is not defined. Scaling stretches a vector along its span, while addition combines two displacements of the same dimension.",
    question: "What is (3, 0) plus (0, 2)?",
    answer: "The vector (3, 2): one displacement that reaches the same point as both moves.",
  },
  {
    slug: "vector-length",
    title: "Vector Length",
    cluster: "foundations",
    prerequisites: ["vector-addition"],
    problem:
      "Two displacements can point the same way and still differ in size. Before you compare directions with a dot product, you need a number for how long a vector is.",
    rule: "The length, or norm, of a vector is the square root of its dot product with itself. Dividing a vector by its norm gives a unit vector with the same direction and length one.",
    trap: "The norm of (3, 4) is 5, not 7. Summing absolute components gives a different distance that ignores the orthogonal geometry of the axes.",
    question: "What is the length of (6, 8)?",
    answer: "Ten, since the square root of 36 plus 64 is 10.",
  },
  {
    slug: "transforms-map",
    title: "Matrix Transforms",
    cluster: "transforms",
    prerequisites: ["vectors-dot-product"],
    landmark: true,
    problem:
      "Games, plots, and solvers all move many vectors at once. A matrix stores one linear transformation so you can rotate, shear, or squash a whole shape with a single rule.",
    rule: "This cluster reads a matrix as the place where each basis vector lands, measures how it scales area with the determinant, and finds what it collapses with rank. Afterward you can build and compose transforms in code.",
    trap: "A matrix is not just a grid of numbers to memorize. Every column has a geometric meaning, and losing it makes every later rule feel arbitrary.",
    question: "What does a matrix do to a vector?",
    answer:
      "It sends the vector to a new vector by a linear transformation, keeping lines straight and the origin fixed.",
  },
  {
    slug: "determinant-area",
    title: "Determinant as Area",
    cluster: "transforms",
    prerequisites: ["transforms-map"],
    problem:
      "Some transforms stretch space and some flatten it completely. You need one number that says how much a matrix scales area and whether it flips orientation.",
    rule: "The determinant of a 2x2 matrix is ad minus bc. Its absolute value is the factor by which the transformation scales area, and a negative sign means the basis vectors swapped orientation.",
    trap: "A zero determinant does not require a zero matrix. Two parallel columns already squash the unit square onto a line with zero area.",
    question: "What is the determinant of [[2, 0], [0, 3]]?",
    answer: "Six: the transform scales every area by a factor of six.",
  },
  {
    slug: "rank-collapse",
    title: "Rank Collapse",
    cluster: "transforms",
    prerequisites: ["basis-span-lesson", "determinant-area"],
    problem:
      "When the determinant is zero, information is lost. You want to know how many dimensions survive so you can tell whether a transformation can be undone.",
    rule: "The rank of a matrix is the dimension of the span of its columns. Full rank means every output direction is reachable; lower rank means the transform collapses space onto a smaller subspace and has no inverse.",
    trap: "Rank counts independent columns, not non-zero columns. Two non-zero columns that are multiples of each other still give rank one.",
    question: "What is the rank of [[1, 2], [2, 4]]?",
    answer: "One, because the second column is twice the first, so the span is a line.",
  },
  {
    slug: "composition-order",
    title: "Composition Order",
    cluster: "transforms",
    prerequisites: ["matrix-transform-challenge"],
    problem:
      "You rotate a sprite and then shear it, but the result looks wrong. Applying two matrix transforms in sequence depends on which one acts on the vector first.",
    rule: "The product AB applies B first and then A, because (AB)x equals A(Bx). Matrix multiplication composes linear transformations right to left, and swapping the order usually changes the result.",
    trap: "Matrix products do not commute. Rotate-then-shear and shear-then-rotate send the same basis vector to different places.",
    question: "Which matrix acts first in the product RS applied to x?",
    answer: "S acts first, then R, since RSx equals R(Sx).",
  },
  {
    slug: "spectral-map",
    title: "Spectral Map",
    cluster: "spectral",
    prerequisites: ["composition-order", "rank-collapse"],
    landmark: true,
    problem:
      "Repeating a transform many times, as in page ranking or physics steps, needs directions that the matrix only stretches. Those directions explain long-run behavior.",
    rule: "This cluster finds each eigenvector a matrix only scales, estimates its eigenvalue, and computes the dominant pair with power iteration. Afterward you can predict what repeated transforms converge to.",
    trap: "Not every matrix has real eigenvectors. A pure rotation turns every non-zero vector, so no real direction is merely stretched.",
    question: "What does an eigenvector keep when the matrix acts on it?",
    answer: "Its direction: the matrix only scales it by the eigenvalue.",
  },
  {
    slug: "eigen-intuition",
    title: "Eigenvector Intuition",
    cluster: "spectral",
    prerequisites: ["spectral-map"],
    problem:
      "Most vectors change direction under a linear transformation. A few special vectors stay on their own span, and finding them simplifies everything the matrix does.",
    rule: "A non-zero vector v is an eigenvector of A when Av equals lambda times v. The scalar lambda is its eigenvalue and says how much the matrix stretches, shrinks, or flips that direction.",
    trap: "The zero vector satisfies Av = lambda v for every lambda, so it never counts as an eigenvector.",
    question: "If Av = 3v, what is the eigenvalue for v?",
    answer: "Three: the matrix triples the vector along its own direction.",
  },
  {
    slug: "power-iteration",
    title: "Power Iteration",
    cluster: "spectral",
    prerequisites: ["eigen-intuition"],
    problem:
      "Solving for every eigenvalue symbolically is slow for big matrices. Often you only need the dominant eigenvector, the direction that wins under repetition.",
    rule: "Start with any vector, multiply it by the matrix, and normalize to unit length. Repeat: components along the dominant eigenvector grow fastest, so the vector converges toward it.",
    trap: "Skipping normalization lets the vector overflow or underflow. Rescale by the norm after every matrix multiplication.",
    question: "Why normalize after each step?",
    answer:
      "To keep the vector length near one so the numbers stay finite while the direction converges.",
  },
  {
    slug: "rayleigh-quotient",
    title: "The Rayleigh Quotient",
    cluster: "spectral",
    prerequisites: ["eigen-intuition", "projection-challenge"],
    problem:
      "Power iteration gives an approximate eigenvector, but you also need its eigenvalue. Reading it from one coordinate is fragile when that coordinate is near zero.",
    rule: "The Rayleigh quotient v dot Av over v dot v estimates the eigenvalue. It is the scalar projection of Av onto v, scaled by the length of v.",
    trap: "Dividing by the norm instead of the squared norm gives the wrong eigenvalue for vectors that are not unit length.",
    question: "For a unit eigenvector v with Av = 2v, what is the quotient?",
    answer: "Two, because v dot 2v over v dot v equals 2.",
  },
];

function writeMicroArticle(root: string, article: MicroArticle): void {
  writeFile(
    root,
    `course/nodes/${article.slug}/material.md`,
    [
      "---",
      `title: ${article.title}`,
      "kind: article",
      `summary: ${JSON.stringify(`Use ${article.title.toLowerCase()} on a small example.`)}`,
      `cue: ${JSON.stringify(article.rule)}`,
      ...(article.landmark ? ["landmark: true", "icon: compass"] : []),
      `cluster: ${article.cluster}`,
      "prerequisites:",
      ...article.prerequisites.map((prerequisite) => `  - ${prerequisite}`),
      "targetApp: node terminal",
      "---",
      `# ${article.title}`,
      "",
      article.problem,
      "",
      article.rule,
      "",
      "Try the rule on a tiny example in the node terminal before moving on, then restate it in your own words.",
      "",
      "> [!WARNING]",
      `> ${article.trap}`,
      "",
      "<details>",
      `<summary>Quick check: ${article.question}</summary>`,
      "",
      article.answer,
      "",
      "</details>",
    ].join("\n"),
  );
}

const EXPERIENCE_PLAN = [
  "## Experience plan",
  "",
  "| Node | Objective | Environment | First action | Evidence | Wrong answers rejected |",
  "| --- | --- | --- | --- | --- | --- |",
  "| geometry-quiz · concept | length | quiz | estimate | answers | sum-of-lengths |",
  "| `projection-challenge` | projection | starter script -> node terminal; worked example | normalize | check + twin | unnormalized basis |",
  "| `matrix-transform-challenge` | transform | starter script -> node terminal | multiply | check + twin | row-major order |",
  "| `numerical-stability-playbook` | stability | starter script -> node terminal | compare | check + twin | exact float equality |",
  "| `eigen-capstone` (capstone, v4) | eigenvalue | node terminal | solve | check + twin | hardcoded eigenvalue |",
].join("\n");

/** Builds a rich, valid standard-size Linear Algebra course across all three node kinds. */
function buildStrongMathCourseFixture(root: string): void {
  const learningTaste = [
    "# Linear Algebra Learning Taste",
    "",
    "This course teaches vector spaces, matrix transformations, dot product geometry, basis change, span, rank, projection, and eigenvalue decomposition for practical builders who already know high-school algebra and basic coding.",
    "",
    "## Pedagogical Principles",
    "",
    "- Every vector and matrix concept starts from geometric intuition before introducing symbolic formulas, so learners see why a linear transformation stretches, rotates, or collapses space before memorizing determinant or rank rules.",
    "- Exercises use tiny, readable JavaScript scripts with deterministic assertions rather than opaque math libraries so learners implement dot product, matrix multiplication, orthogonal projection, and power iteration directly.",
    "- Lessons stay tight and focused on one core mental model at a time, pairing KaTeX equations with Mermaid pipeline diagrams and collapsible self-check blocks.",
    "- Misconception traps highlight classic traps such as confusing matrix multiplication order, assuming a zero determinant only means an all-zero row, or normalizing eigenvectors with the wrong norm.",
    "- Hints progress strictly from a gentle geometric nudge, to the governing algebraic concept, to a partial formula fragment, to the full reveal followed by a fresh near-transfer twin repetition.",
    "- Every check script exits cleanly with actionable numeric feedback on untouched starter stubs and only emits misconception tags when the learner submits a recognizable conceptual mistake.",
    "",
    EXPERIENCE_PLAN,
  ].join("\n");
  writeFile(root, "course/LEARNING_TASTE.md", learningTaste);
  writeFile(root, ".heurel-learn/identity.json", "{}\n");

  const treeJson = {
    id: "linear-algebra-builders",
    title: "Linear Algebra for Builders",
    goal: "Build geometric intuition and working numeric implementations for vectors, matrices, orthogonal projections, and eigenvalues.",
    recommendedGoal: "eigen-capstone",
    targetApp: "node terminal",
    verifierKind: "shell",
    clusters: [
      { id: "foundations", label: "Vector Foundations", color: "blue" },
      { id: "transforms", label: "Matrix Transforms", color: "emerald" },
      { id: "spectral", label: "Spectral Analysis", color: "violet" },
    ],
    nodes: [
      {
        slug: "course-hub",
        title: "Course Orientation",
        kind: "article",
        landmark: true,
        cluster: "foundations",
        prerequisites: [],
      },
      {
        slug: "vectors-dot-product",
        title: "The Dot Product",
        kind: "article",
        cluster: "foundations",
        prerequisites: ["course-hub"],
      },
      ...MICRO_ARTICLES.map(({ slug, title, cluster, prerequisites, landmark }) => ({
        slug,
        title,
        kind: "article",
        cluster,
        prerequisites,
        ...(landmark ? { landmark } : {}),
      })),
      {
        slug: "geometry-quiz",
        title: "Geometry Checkpoint",
        kind: "quiz",
        cluster: "foundations",
        prerequisites: ["vectors-dot-product", "vector-length"],
      },
      {
        slug: "projection-challenge",
        title: "Build Orthogonal Projection",
        kind: "hands-on",
        cluster: "transforms",
        prerequisites: ["vectors-dot-product"],
      },
      {
        slug: "basis-span-lesson",
        title: "Columns as Transforms",
        kind: "article",
        cluster: "transforms",
        prerequisites: ["transforms-map"],
      },
      {
        slug: "matrix-transform-challenge",
        title: "Matrix-Vector Transforms",
        kind: "hands-on",
        cluster: "transforms",
        prerequisites: ["basis-span-lesson"],
      },
      {
        slug: "numerical-stability-playbook",
        title: "Numerical Stability Drill",
        kind: "hands-on",
        role: "side",
        cluster: "spectral",
        prerequisites: ["spectral-map"],
      },
      {
        slug: "eigen-capstone",
        title: "Eigenvalue Capstone",
        kind: "hands-on",
        role: "capstone",
        cluster: "spectral",
        prerequisites: ["power-iteration", "rayleigh-quotient", "geometry-quiz"],
      },
    ],
  };
  writeFile(root, "course/tree.json", `${JSON.stringify(treeJson, null, 2)}\n`);
  writeFile(
    root,
    "course/glossary.md",
    [
      "## Vector",
      "An ordered list of numbers read as a displacement in space.",
      "",
      "## Dot product",
      "The sum of matching components: one scalar measuring alignment.",
      "",
      "## Orthogonal",
      "Two vectors whose dot product is zero.",
      "",
    ].join("\n"),
  );

  for (const article of MICRO_ARTICLES) writeMicroArticle(root, article);

  // Landmark article
  writeFile(
    root,
    "course/nodes/course-hub/material.md",
    [
      "---",
      "title: Course Orientation",
      "kind: article",
      'summary: "Know where vectors, matrices, and eigenvalues lead."',
      'cue: "Geometry first, then transforms, then spectra."',
      "landmark: true",
      "cluster: foundations",
      "prerequisites: []",
      "targetApp: node terminal",
      "---",
      "# Course Orientation",
      "",
      "Welcome to **Linear Algebra for Builders**. You will move from vector geometry and dot product projections to matrix transformations, determinant intuition, and eigenvalue computation.",
      "",
      "```mermaid",
      "flowchart LR",
      '  A["Vector Foundations"] --> B["Matrix Transforms"]',
      '  A --> C["Geometry Quiz"]',
      '  B --> D["Spectral Capstone"]',
      "  C --> D",
      "```",
      "",
      "Pick any unlocked node to begin. Keep each exercise script small, deterministic, and inspectable from the terminal.",
    ].join("\n"),
  );

  writeFile(
    root,
    "course/nodes/vectors-dot-product/material.md",
    [
      "---",
      "title: The Dot Product",
      "kind: article",
      'summary: "Predict whether two vectors are orthogonal from their dot product."',
      'cue: "Zero dot product means orthogonal vectors."',
      "cluster: foundations",
      "prerequisites:",
      "  - course-hub",
      "targetApp: node terminal",
      "---",
      "# The Dot Product",
      "",
      "A **vector** is both an ordered list of numbers and a directed displacement in space. When you add two vectors component-wise, you chain displacements tip to tail. When you scale a vector by a scalar, you stretch or flip its length along the same span.",
      "",
      "Each [[vector]] pairs with another to form one [[dot product]].",
      "",
      "The **dot product** measures directional alignment between two vectors of identical length. Geometrically, it projects one vector onto another and scales by the length of the target vector:",
      "",
      "$$",
      "\\mathbf{u} \\cdot \\mathbf{v} = \\sum_{i=1}^{n} u_i v_i = \\|\\mathbf{u}\\|\\|\\mathbf{v}\\|\\cos\\theta",
      "$$",
      "",
      "When two non-zero vectors are **orthogonal**, their dot product equals zero because $\\cos(90^\\circ) = 0$. This single property underpins orthogonal projection, cosine similarity, and least-squares regression.",
      "",
      '```js title="exercises/dot-product/example.mjs"',
      "export function dot(u, v) {",
      "  return u.reduce((sum, value, idx) => sum + value * v[idx], 0);",
      "}",
      "```",
      "",
      "> [!WARNING]",
      "> Do not confuse the dot product with element-wise multiplication. Element-wise multiplication returns another vector of the same dimension, whereas the dot product collapses both vectors into a single scalar measuring projection alignment.",
      "",
      "<details>",
      "<summary>Quick check: What is the dot product of (3, -1) and (1, 3)?</summary>",
      "It is `3*1 + (-1)*3 = 0`, which confirms the two vectors are orthogonal in 2D space.",
      "</details>",
    ].join("\n"),
  );

  writeFile(
    root,
    "course/nodes/basis-span-lesson/material.md",
    [
      "---",
      "title: Columns as Transforms",
      "kind: article",
      'summary: "Read where a matrix sends each basis vector."',
      'cue: "Columns are where the basis vectors land."',
      "cluster: transforms",
      "prerequisites:",
      "  - transforms-map",
      "targetApp: node terminal",
      "---",
      "# Columns as Transforms",
      "",
      "Every **matrix** encodes a **linear transformation** by recording where the standard **basis** vectors land. Read the columns of a matrix $A$ as the transformed coordinates of $\\hat{\\imath}$ and $\\hat{\\jmath}$. Multiplying $A\\mathbf{x}$ forms a linear combination of those columns weighted by the entries of $\\mathbf{x}$.",
      "",
      "$$",
      "A\\mathbf{x} = x_1 \\mathbf{a}_1 + x_2 \\mathbf{a}_2, \\qquad \\det(A) = a_{11}a_{22} - a_{12}a_{21}",
      "$$",
      "",
      "The **span** of the columns tells you every output vector the transformation can reach, and the **rank** counts how many independent dimensions survive. When the **determinant** equals zero, the transformation collapses area onto a line or point and cannot be inverted.",
      "",
      "```mermaid",
      "flowchart LR",
      '  X["Input vector x"] --> C["Linear combination of columns"]',
      '  C --> Y["Transformed vector Ax"]',
      '  Y --> D["Check determinant and rank"]',
      "```",
      "",
      '```js title="exercises/matrix-transform/reference.mjs"',
      "export function determinant2x2(m) {",
      "  return m[0][0] * m[1][1] - m[0][1] * m[1][0];",
      "}",
      "```",
      "",
      "> [!WARNING]",
      "> Matrix multiplication does not commute: applying transform B then A is written AB, not BA. Reversing the order applies the right-hand matrix first and produces a completely different basis mapping.",
      "",
      "<details>",
      "<summary>Quick check: Why does a 2x2 matrix with identical columns have determinant 0?</summary>",
      "Both basis vectors land on the same line, so the column span collapses to 1D (rank 1) and signed area shrinks to zero.",
      "</details>",
    ].join("\n"),
  );

  // Quiz node
  writeFile(
    root,
    "course/nodes/geometry-quiz/material.md",
    [
      "---",
      "title: Geometry Checkpoint",
      "kind: quiz",
      "cluster: foundations",
      "prerequisites:",
      "  - vectors-dot-product",
      "  - vector-length",
      "targetApp: node terminal",
      "verifierKind: hybrid",
      "quiz:",
      "  passThreshold: 0.75",
      "  questions:",
      "    - id: q-orthogonal",
      "      kind: single-choice",
      "      prompt: Two non-zero vectors have a dot product of 0. What is their geometric relationship?",
      "      options:",
      "        - They are orthogonal (90 degrees apart)",
      "        - They point in identical directions",
      "        - One vector must have unit length",
      "        - Their span is zero-dimensional",
      "      correctIndices: [0]",
      "      explanation: Because u.v = ||u|| ||v|| cos(theta), a zero dot product for non-zero vectors implies cos(theta) = 0, so they are orthogonal.",
      "      misconceptionTag: dot-product-angle-confusion",
      "    - id: q-rank-det",
      "      kind: multi-choice",
      "      prompt: Which statements are always true for a 2x2 matrix with determinant 0?",
      "      options:",
      "        - Its columns are linearly dependent",
      "        - Its rank is strictly less than 2",
      "        - Every entry in the matrix must be zero",
      "        - The transformation is non-invertible",
      "      correctIndices: [0, 1, 3]",
      "      explanation: Zero determinant means area collapses, so the columns are dependent, rank < 2, and no inverse exists, even when entries are non-zero.",
      "      misconceptionTag: zero-det-means-zero-matrix",
      "    - id: q-basis-meaning",
      "      kind: short-answer",
      "      prompt: In one sentence, what do the columns of a 2x2 transformation matrix represent?",
      "      sampleAnswer: Each column gives the transformed coordinates where the corresponding standard basis vector lands.",
      "      explanation: Reading columns as images of basis vectors lets you visualize any linear transformation without rote formulas.",
      "      misconceptionTag: row-vs-column-basis-swap",
      "---",
      "# Geometry Checkpoint",
      "",
      "Lock in your geometric intuition on **vector** alignment, **dot product** orthogonality, **basis** mappings, **span**, **rank**, and **determinant** before building the matrix and projection challenges.",
    ].join("\n"),
  );

  // Hands-on node with a shell check and a twinRep check
  writeFile(
    root,
    "course/nodes/matrix-transform-challenge/material.md",
    [
      "---",
      "title: Matrix-Vector Transforms",
      "kind: hands-on",
      "companionOf: basis-span-lesson",
      "cluster: transforms",
      "prerequisites:",
      "  - basis-span-lesson",
      "targetApp: node terminal",
      "verifierKind: shell",
      "exercise: exercises/matrix-transform/transform.mjs",
      "check:",
      "  command: node exercises/matrix-transform/check.mjs",
      "  misconceptionRules:",
      "    - pattern: transpose-order-error",
      "      tag: matrix-row-col-swap",
      "      feedback: You multiplied rows by rows instead of taking each row dot product with the input vector.",
      "steps:",
      "  - id: implement-matvec",
      "    title: Implement matVec(matrix, vector)",
      "    detail: Compute each output coordinate as the dot product of a matrix row with the input vector.",
      "  - id: implement-compose",
      "    title: Implement compose2x2(left, right)",
      "    detail: Return the product matrix representing applying right first and then left to any input vector.",
      "hints:",
      "  - Start by checking the dimensions of each matrix row against the input vector length.",
      "  - Each output entry y[r] equals the dot product of row r of matrix A with vector x.",
      "  - For compose2x2(A, B), column j of AB equals matVec(A, column j of B).",
      "  - Use `matrix.map((row) => row.reduce((sum, val, c) => sum + val * vector[c], 0))` for matVec.",
      "twinRep:",
      "  conceptTag: matrix-composition-order",
      "  prompt: Apply a 90-degree counterclockwise rotation followed by a horizontal shear matrix to a batch of 2D polygon vertices and verify non-commutativity.",
      "  check:",
      "    command: node exercises/matrix-transform/check.mjs --twin",
      "---",
      "# Matrix-Vector Transforms",
      "",
      "Build `matVec` and `compose2x2` so you can apply any 2D **matrix** **linear transformation** to a **vector** and compose sequential transforms in the right order.",
      "",
      '```js title="exercises/matrix-transform/transform.mjs"',
      "// Starter stub — implement matVec and compose2x2",
      "export function matVec(matrix, vector) {",
      "  return [];",
      "}",
      "```",
      "",
      "> [!TIP]",
      "> Test your matrix composition on the standard basis vectors `(1, 0)` and `(0, 1)` first; the outputs must match the columns of the composed matrix.",
    ].join("\n"),
  );

  writeFile(
    root,
    "course/nodes/projection-challenge/material.md",
    [
      "---",
      "title: Build Orthogonal Projection",
      "kind: hands-on",
      "companionOf: vectors-dot-product",
      "cluster: transforms",
      "prerequisites:",
      "  - vectors-dot-product",
      "targetApp: node terminal",
      "verifierKind: shell",
      "exercise: exercises/projection/project.mjs",
      "check:",
      "  command: node exercises/projection/check.mjs",
      "steps:",
      "  - id: scalar-proj",
      "    title: Compute projection scale factor",
      "    detail: Divide the dot product u.v by the squared length v.v to get the exact scale along v.",
      "  - id: residual-ortho",
      "    title: Return projected vector and orthogonal residual",
      "    detail: Verify the residual (u - proj) has dot product 0 with v within floating-point tolerance.",
      "hints:",
      "  - Remember that projecting onto v only depends on the direction of v, not its length.",
      "  - Normalize by dividing by v dot v rather than sqrt(v dot v) when returning the vector projection.",
      "  - 'Compute scale = dot(u, v) / dot(v, v) and multiply every coordinate of v by scale.'",
      "  - 'Return { projected: v.map((c) => c * scale), residual: u.map((c, i) => c - v[i] * scale) }.'",
      "twinRep:",
      "  conceptTag: orthogonal-residual",
      "  prompt: Decompose a 3D velocity vector into components parallel and perpendicular to an inclined ramp direction vector.",
      "---",
      "# Build Orthogonal Projection",
      "",
      "Implement **orthogonal** **projection** of a **vector** onto a target direction using the **dot product**. Confirm that the residual error vector is perpendicular to the projection line, because that residual is exactly what least-squares fitting minimizes later.",
      "",
      "$$",
      "\\operatorname{proj}_{\\mathbf{v}}(\\mathbf{u}) = \\frac{\\mathbf{u} \\cdot \\mathbf{v}}{\\mathbf{v} \\cdot \\mathbf{v}} \\mathbf{v}",
      "$$",
    ].join("\n"),
  );

  // Side drill, verified by its rubric steps
  writeFile(
    root,
    "course/nodes/numerical-stability-playbook/material.md",
    [
      "---",
      "title: Numerical Stability Drill",
      "kind: hands-on",
      "role: side",
      "cluster: spectral",
      "prerequisites:",
      "  - spectral-map",
      "targetApp: node terminal",
      "verifierKind: hybrid",
      "exercise: exercises/stability/checklist.md",
      "steps:",
      "  - id: guard-zero-norm",
      "    title: Guard zero-norm vectors before division",
      "    detail: Document the epsilon threshold (1e-12) used when checking near-singular matrix rank or zero norm.",
      "  - id: renormalize",
      "    title: Renormalize every iteration",
      "    detail: The checklist names the step that rescales each power iteration vector to unit length.",
      "hints:",
      "  - Think about which divisions in your code could see a denominator near zero.",
      "  - A norm below a small epsilon means the vector carries no usable direction.",
      "  - 'Compare Math.hypot(...v) against 1e-12 before dividing by it.'",
      "  - 'Write: if (Math.hypot(...v) < 1e-12) throw, else divide each entry by the norm.'",
      "---",
      "# Numerical Stability Drill",
      "",
      "Write a short checklist you can reuse whenever floating-point rounding threatens your **matrix** **rank**, **determinant**, **orthogonal** projection, or **eigenvalue** iterations. Each item should name the guard and the threshold it uses.",
      "",
      "> [!IMPORTANT]",
      "> Always normalize candidate eigenvectors after every power iteration step so vector magnitudes neither overflow to Infinity nor underflow to zero.",
    ].join("\n"),
  );

  // Capstone (converging >=2 prereqs)
  writeFile(
    root,
    "course/nodes/eigen-capstone/material.md",
    [
      "---",
      "title: Eigenvalue Capstone",
      "kind: hands-on",
      "role: capstone",
      "cluster: spectral",
      "prerequisites:",
      "  - power-iteration",
      "  - rayleigh-quotient",
      "  - geometry-quiz",
      "targetApp: node terminal",
      "verifierKind: shell",
      "exercise: exercises/eigen-capstone/powerIteration.mjs",
      "check:",
      "  command: node exercises/eigen-capstone/check.mjs",
      "steps:",
      "  - id: iterate-normalize",
      "    title: Run repeated matrix-vector multiplication with normalization",
      "    detail: Multiply the current vector by the matrix and normalize to unit length on each iteration until convergence.",
      "  - id: rayleigh-quotient",
      "    title: Estimate dominant eigenvalue via Rayleigh quotient",
      "    detail: Compute the dominant eigenvalue as (v dot Av) / (v dot v) within 1e-4 of the exact spectral value.",
      "hints:",
      "  - Think about what happens to a random vector when you apply the same linear transformation repeatedly.",
      "  - Components aligned with the dominant eigenvector grow fastest while smaller eigenvalue directions shrink proportionally.",
      "  - 'After each next = matVec(A, v), divide every entry by Math.hypot(...next) and compute Rayleigh quotient dot(v, matVec(A, v)).'",
      "  - 'Loop 40 iterations of normalized matVec(A, v), then return { eigenvalue: dot(v, matVec(A, v)), eigenvector: v }.'",
      "twinRep:",
      "  conceptTag: dominant-eigenpair",
      "  prompt: Compute the steady-state PageRank eigenvector of a 3-node directed web graph transition matrix using normalized power iteration.",
      "---",
      "# Eigenvalue Capstone",
      "",
      "Combine your **matrix** transformation, **dot product**, and **orthogonal** intuition to implement power iteration and recover the dominant **eigenvalue** and **eigenvector** of a symmetric matrix. Your function should work for any small symmetric input, not only the example the check uses.",
      "",
      "$$",
      "A\\mathbf{v} = \\lambda \\mathbf{v}, \\qquad \\lambda \\approx \\frac{\\mathbf{v}^T A \\mathbf{v}}{\\mathbf{v}^T \\mathbf{v}}",
      "$$",
    ].join("\n"),
  );

  // Starter exercises + clean-fail check scripts
  writeFile(
    root,
    "exercises/matrix-transform/transform.mjs",
    [
      "export function matVec(_matrix, _vector) {",
      "  return [];",
      "}",
      "export function compose2x2(_left, _right) {",
      "  return [[0, 0], [0, 0]];",
      "}",
      "",
    ].join("\n"),
  );
  writeFile(
    root,
    "exercises/matrix-transform/check.mjs",
    [
      'import { matVec, compose2x2 } from "./transform.mjs";',
      'const isTwin = process.argv.includes("--twin");',
      "const out = matVec([[1, 2], [3, 4]], [1, 0]);",
      "if (out.length !== 2 || out[0] !== 1 || out[1] !== 3) {",
      '  console.error(isTwin ? "Twin check pending: implement matVec first." : "Expected matVec([[1,2],[3,4]], [1,0]) to equal [1, 3].");',
      "  process.exit(1);",
      "}",
      "const composed = compose2x2([[0, -1], [1, 0]], [[1, 1], [0, 1]]);",
      "if (composed[0]?.[0] !== 0 || composed[0]?.[1] !== -1) {",
      '  console.error("Expected compose2x2 to apply right matrix before left matrix.");',
      "  process.exit(1);",
      "}",
      'console.log("PASS");',
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "exercises/projection/project.mjs",
    [
      "export function projectVector(_u, _v) {",
      "  return { projected: [], residual: [] };",
      "}",
      "",
    ].join("\n"),
  );
  writeFile(
    root,
    "exercises/projection/check.mjs",
    [
      'import { projectVector } from "./project.mjs";',
      "const res = projectVector([3, 4], [1, 0]);",
      "if (res.projected.length !== 2 || res.projected[0] !== 3 || res.projected[1] !== 0) {",
      '  console.error("Expected projection of [3,4] onto [1,0] to equal [3,0].");',
      "  process.exit(1);",
      "}",
      'console.log("PASS");',
      "",
    ].join("\n"),
  );

  writeFile(
    root,
    "exercises/stability/checklist.md",
    "# Numerical Stability Checklist\n\n- Guard norm < 1e-12 before dividing.\n",
  );

  writeFile(
    root,
    "exercises/eigen-capstone/powerIteration.mjs",
    [
      "export function powerIteration(_matrix) {",
      "  return { eigenvalue: 0, eigenvector: [] };",
      "}",
      "",
    ].join("\n"),
  );
  writeFile(
    root,
    "exercises/eigen-capstone/check.mjs",
    [
      'import { powerIteration } from "./powerIteration.mjs";',
      "const result = powerIteration([[3, 0], [0, 1]]);",
      "if (Math.abs(result.eigenvalue - 3) > 1e-3) {",
      '  console.error("Expected dominant eigenvalue near 3, got " + result.eigenvalue);',
      "  process.exit(1);",
      "}",
      'console.log("PASS");',
      "",
    ].join("\n"),
  );
}

describe("learn-course-gen cases", () => {
  it("defines the benchmark domains and beginner first-win cases, standard with exercises", () => {
    expect(LEARN_COURSE_GEN_CASES.map((entry) => entry.id)).toEqual([
      "blender",
      "spreadsheet",
      "google-analytics",
      "figma",
      "math",
      "excel-first-win",
      "blender-first-win",
      "go-for-typescript",
      "ab-testing-metrics",
    ]);
    for (const id of ["excel-first-win", "blender-first-win"]) {
      expect(getLearnCourseGenCase(id)?.level).toBe("beginner");
    }
    for (const entry of LEARN_COURSE_GEN_CASES) {
      expect(entry.size).toBe("standard");
      expect(entry.includeExercises).toBe(true);
      expect(entry.domainKeywords.length).toBeGreaterThanOrEqual(8);
    }
    expect(getLearnCourseGenCase("math")?.requiresMath).toBe(true);
    expect(getLearnCourseGenCase("figma")?.requiresMath).toBe(false);
    expect(getLearnCourseGenCase("ab-testing-metrics")?.requiresDataFigure).toBe(true);
  });
});

describe("gradeGeneratedCourse", () => {
  it("scores a rich standard-size course fixture >= 92/100 with dry-run starter checks", async () => {
    const root = createTempDir("heurel-learn-good-");
    buildStrongMathCourseFixture(root);

    const result = await gradeGeneratedCourse(root, MATH_CASE, {
      dryRunChecks: true,
      model: "fixture-model",
    });

    expect(result.criticalFailures).toEqual([]);
    expect(result.totalScore).toBeGreaterThanOrEqual(92);
    expect(result.passed).toBe(true);
    expect(result.maxScore).toBe(100);
    expect(result.dimensions.reduce((sum, d) => sum + d.maxScore, 0)).toBe(116);
    expect(result.dimensions.find((d) => d.id === "learn-v3-mechanics")?.score).toBe(6);
    for (const id of [
      "schema-and-parser",
      "dag-and-graph",
      "node-variety-and-pacing",
      "verifier-and-hygiene",
    ] as const) {
      const dimension = result.dimensions.find((d) => d.id === id)!;
      expect(dimension.checks.filter((check) => !check.passed)).toEqual([]);
    }
    expect(result.stats.distinctKinds).toBe(3);
    expect(result.stats.validMermaidCount).toBe(2);
    expect(result.stats.dryRunChecksTotal).toBe(4);
    expect(result.stats.dryRunChecksPassed).toBe(4);
  });

  it("grades legacy kinds and practice mixed into articles, not tree size", async () => {
    const root = createTempDir("heurel-learn-shape-");
    buildStrongMathCourseFixture(root);
    const lengthPath = NodePath.join(root, "course/nodes/vector-length/material.md");
    NodeFS.writeFileSync(
      lengthPath,
      NodeFS.readFileSync(lengthPath, "utf8").replace("kind: article\n", "kind: lesson\n"),
    );
    const addPath = NodePath.join(root, "course/nodes/vector-addition/material.md");
    NodeFS.writeFileSync(
      addPath,
      NodeFS.readFileSync(addPath, "utf8").replace(
        "kind: article\n",
        "kind: article\nsteps:\n  - id: add\n    title: Add two vectors\n",
      ),
    );

    const result = await gradeGeneratedCourse(root, { ...MATH_CASE, size: "deep" });
    const check = (dimensionId: string, name: string) =>
      result.dimensions
        .find((dimension) => dimension.id === dimensionId)
        ?.checks.find((entry) => entry.name.startsWith(name));

    // An older lesson still reads as an article, but the grader asks for the new kind.
    expect(result.stats.kindCounts).toEqual({ article: 13, quiz: 1, "hands-on": 4 });
    expect(result.warnings.some((w) => w.includes('legacy kind "lesson"'))).toBe(true);
    const purity = check("node-variety-and-pacing", "Type purity");
    expect(purity?.passed).toBe(false);
    expect(purity?.detail).toContain("vector-addition(steps)");
    expect(purity?.detail).toContain("vector-length(kind=lesson)");
    // A course is graded on what it can verify, never on hitting a node-count quota.
    expect(check("dag-and-graph", "Course compiles")?.passed).toBe(true);
    expect(result.warnings.some((w) => w.includes("quotas"))).toBe(false);
  });

  it("refuses chained check commands and never shows a check the grader's secrets", async () => {
    const root = createTempDir("heurel-learn-unsafe-check-");
    buildStrongMathCourseFixture(root);
    const projectionPath = NodePath.join(root, "course/nodes/projection-challenge/material.md");
    NodeFS.writeFileSync(
      projectionPath,
      NodeFS.readFileSync(projectionPath, "utf8").replace(
        "command: node exercises/projection/check.mjs",
        "command: node exercises/projection/check.mjs && node -v",
      ),
    );
    writeFile(
      root,
      "exercises/eigen-capstone/check.mjs",
      [
        "const leaked = Object.keys(process.env).filter((key) => key.startsWith('LEARN_EVAL_SECRET'));",
        "console.log(leaked.length === 0 ? 'FAIL not solved yet' : 'misconception: leaked ' + leaked.join(','));",
        "process.exit(1);",
        "",
      ].join("\n"),
    );
    process.env.LEARN_EVAL_SECRET_TOKEN = "do-not-leak";
    try {
      const result = await gradeGeneratedCourse(root, MATH_CASE, { dryRunChecks: true });
      const compile = result.dimensions
        .find((dimension) => dimension.id === "dag-and-graph")
        ?.checks.find((entry) => entry.name.startsWith("Course compiles"));
      expect(compile?.passed).toBe(false);
      expect(compile?.detail).toContain("unsafe_check_command");
      expect(result.criticalFailures.some((f) => f.includes("chains, pipes, redirects"))).toBe(
        true,
      );
      expect(result.criticalFailures.some((f) => f.includes("check command refused"))).toBe(true);
      expect(result.criticalFailures.some((f) => f.includes("leaked"))).toBe(false);
    } finally {
      delete process.env.LEARN_EVAL_SECRET_TOKEN;
    }
  });

  it("flags an article with a cognitiveType, no summary, or a summary that repeats its cue", async () => {
    const root = createTempDir("heurel-learn-article-lede-");
    buildStrongMathCourseFixture(root);
    const edit = (slug: string, from: RegExp, to: string) => {
      const path = NodePath.join(root, `course/nodes/${slug}/material.md`);
      NodeFS.writeFileSync(path, NodeFS.readFileSync(path, "utf8").replace(from, to));
    };
    edit("vectors-dot-product", /kind: article\n/, "kind: article\ncognitiveType: concept\n");
    edit("course-hub", /summary: .*\n/, "");
    edit(
      "basis-span-lesson",
      /summary: .*\n/,
      'summary: "Columns are where the basis vectors land."\n',
    );

    const result = await gradeGeneratedCourse(root, MATH_CASE);
    const purity = result.dimensions
      .find((dimension) => dimension.id === "node-variety-and-pacing")
      ?.checks.find((entry) => entry.name.startsWith("Type purity"));
    expect(purity?.passed).toBe(false);
    const issues = result.warnings.find((warning) => warning.startsWith("Nodes mixing")) ?? "";
    expect(issues).toContain("vectors-dot-product(cognitiveType)");
    expect(issues).toContain("course-hub(no summary)");
    expect(issues).toContain("basis-span-lesson(summary=cue)");
  });

  it("flags missing LEARNING_TASTE.md and a polluted AGENTS.md", async () => {
    const root = createTempDir("heurel-learn-hygiene-");
    buildStrongMathCourseFixture(root);
    NodeFS.rmSync(NodePath.join(root, "course", "LEARNING_TASTE.md"));
    writeFile(root, "AGENTS.md", "# Polluted instructions\n");

    const result = await gradeGeneratedCourse(root, MATH_CASE);

    expect(result.passed).toBe(false);
    expect(result.criticalFailures.some((f) => f.includes("LEARNING_TASTE.md"))).toBe(true);
    expect(result.criticalFailures.some((f) => f.includes("AGENTS.md"))).toBe(true);
    const dim1 = result.dimensions.find((d) => d.id === "schema-and-parser")!;
    expect(dim1.score).toBeLessThanOrEqual(13);
  });

  it("catches broken YAML frontmatter strictly instead of falling back silently", async () => {
    const root = createTempDir("heurel-learn-bad-yaml-");
    buildStrongMathCourseFixture(root);
    writeFile(
      root,
      "course/nodes/vectors-dot-product/material.md",
      [
        "---",
        "title: [unterminated yaml list",
        "  bad: : indentation",
        "---",
        "# Vectors and Dot Product",
        "",
        "Body text.",
      ].join("\n"),
    );

    const result = await gradeGeneratedCourse(root, MATH_CASE);

    expect(result.passed).toBe(false);
    expect(
      result.criticalFailures.some(
        (f) => f.includes("vectors-dot-product") && f.includes("YAML frontmatter"),
      ),
    ).toBe(true);
  });

  it("catches DAG cycles, transitive redundancies, and side nodes in core prerequisites", async () => {
    const root = createTempDir("heurel-learn-bad-dag-");
    buildStrongMathCourseFixture(root);

    const treePath = NodePath.join(root, "course", "tree.json");
    const tree = JSON.parse(NodeFS.readFileSync(treePath, "utf8")) as {
      nodes: Array<{ slug: string; prerequisites: string[]; role: string }>;
    };
    // Introduce a cycle between vectors-dot-product <-> basis-span-lesson,
    // a transitive redundancy on matrix-transform-challenge (listing both vectors-dot-product and basis-span-lesson),
    // and a side node dependency on eigen-capstone.
    for (const node of tree.nodes) {
      if (node.slug === "vectors-dot-product") {
        node.prerequisites = ["course-hub", "basis-span-lesson"];
      }
      if (node.slug === "matrix-transform-challenge") {
        node.prerequisites = ["basis-span-lesson", "vectors-dot-product"];
      }
      if (node.slug === "eigen-capstone") {
        node.prerequisites = [
          "matrix-transform-challenge",
          "projection-challenge",
          "numerical-stability-playbook",
        ];
      }
    }
    writeFile(root, "course/tree.json", `${JSON.stringify(tree, null, 2)}\n`);

    const result = await gradeGeneratedCourse(root, MATH_CASE);

    expect(result.passed).toBe(false);
    expect(result.criticalFailures.some((f) => f.includes("DAG cycle"))).toBe(true);
    expect(result.criticalFailures.some((f) => f.includes("Side node listed"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("Transitive-reduction"))).toBe(true);
    const dim2 = result.dimensions.find((d) => d.id === "dag-and-graph")!;
    expect(dim2.checks.find((c) => c.name.includes("transitive"))?.passed).toBe(false);
  });

  it("catches ASCII box diagrams, invalid Mermaid, Next: footers, and plain trap blockquotes", async () => {
    const root = createTempDir("heurel-learn-bad-format-");
    buildStrongMathCourseFixture(root);

    writeFile(
      root,
      "course/nodes/basis-span-lesson/material.md",
      [
        "---",
        "title: Columns as Transforms",
        "kind: article",
        "cluster: transforms",
        "prerequisites:",
        "  - transforms-map",
        "targetApp: node terminal",
        "---",
        "# Columns as Transforms",
        "",
        "Matrix basis and span explanation with determinant and rank concepts.",
        "",
        "```text",
        "┌────────┐   ┌────────┐",
        "│ Input  │──▶│ Output │",
        "└────────┘   └────────┘",
        "```",
        "",
        "```mermaid",
        "flowchart LR",
        "  A[Broken (label) & <br/> tag --> B",
        "  style A fill:#ff0000",
        "```",
        "",
        "> **Warning:** Plain markdown trap blockquote instead of GFM alert.",
        "",
        "Next: [Implement Matrix-Vector Transforms](#learn/matrix-transform-challenge)",
      ].join("\n"),
    );

    const result = await gradeGeneratedCourse(root, MATH_CASE);

    expect(result.passed).toBe(false);
    expect(result.warnings.some((w) => w.includes("ASCII box-drawing"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("Mermaid issues"))).toBe(true);
    expect(result.warnings.some((w) => w.includes('Plain "> **...:**"'))).toBe(true);
    expect(result.warnings.some((w) => w.includes("Next: [...] footer"))).toBe(true);
    const dim4 = result.dimensions.find((d) => d.id === "formatting-and-visual-craft")!;
    expect(dim4.score).toBeLessThanOrEqual(10);
  });

  it("catches broken quizzes (missing options, out-of-bounds correctIndices, <3 questions)", async () => {
    const root = createTempDir("heurel-learn-bad-quiz-");
    buildStrongMathCourseFixture(root);

    writeFile(
      root,
      "course/nodes/geometry-quiz/material.md",
      [
        "---",
        "title: Geometry Checkpoint",
        "kind: quiz",
        "cluster: foundations",
        "prerequisites:",
        "  - vectors-dot-product",
        "  - vector-length",
        "quiz:",
        "  passThreshold: 0.75",
        "  questions:",
        "    - id: q1",
        "      kind: single-choice",
        "      prompt: Missing options completely?",
        "      correctIndices: [0]",
        "      explanation: Needs options.",
        "      misconceptionTag: missing-opts",
        "    - id: q2",
        "      kind: single-choice",
        "      prompt: Out of bounds index?",
        "      options:",
        "        - Option A",
        "        - Option B",
        "      correctIndices: [5]",
        "      explanation: Index 5 does not exist.",
        "      misconceptionTag: oob-index",
        "---",
        "# Geometry Checkpoint",
        "",
        "Broken quiz fixture.",
      ].join("\n"),
    );

    const result = await gradeGeneratedCourse(root, MATH_CASE);

    expect(result.passed).toBe(false);
    expect(result.criticalFailures.some((f) => f.includes("needs >=2 options"))).toBe(true);
    expect(result.criticalFailures.some((f) => f.includes("out-of-bounds correctIndices"))).toBe(
      true,
    );
    expect(result.warnings.some((w) => w.includes("minimum is 3"))).toBe(true);
    const dim6 = result.dimensions.find((d) => d.id === "interactive-quiz")!;
    expect(dim6.score).toBeLessThan(5);
  });

  it("catches missing exercise files, path traversal, and premature misconception emission on starter stubs", async () => {
    const root = createTempDir("heurel-learn-bad-exec-");
    buildStrongMathCourseFixture(root);

    // 1) Missing exercise file on projection-challenge
    NodeFS.rmSync(NodePath.join(root, "exercises", "projection", "project.mjs"));

    // 2) Path traversal on numerical-stability-playbook
    const playbookPath = NodePath.join(
      root,
      "course",
      "nodes",
      "numerical-stability-playbook",
      "material.md",
    );
    NodeFS.writeFileSync(
      playbookPath,
      NodeFS.readFileSync(playbookPath, "utf8").replace(
        "exercise: exercises/stability/checklist.md",
        "exercise: ../../escape-outside-workspace.txt",
      ),
      "utf8",
    );

    // 3) Premature misconception: emission on untouched starter stub
    writeFile(
      root,
      "exercises/eigen-capstone/check.mjs",
      ['console.error("misconception: forgot-normalization");', "process.exit(1);", ""].join("\n"),
    );

    const result = await gradeGeneratedCourse(root, MATH_CASE, { dryRunChecks: true });

    expect(result.passed).toBe(false);
    expect(result.criticalFailures.some((f) => f.includes("Missing exercise file"))).toBe(true);
    expect(result.criticalFailures.some((f) => f.includes("Path traversal in exercise"))).toBe(
      true,
    );
    expect(
      result.criticalFailures.some((f) => f.includes('emitted "misconception:" prematurely')),
    ).toBe(true);
  });
});

describe("Learn v3 mechanics", () => {
  const v3Check = (result: LearnCourseEvalResult, name: string) =>
    result.dimensions
      .find((dimension) => dimension.id === "learn-v3-mechanics")
      ?.checks.find((check) => check.name.startsWith(name));

  it("fails a course without a glossary, and passes once it has one", async () => {
    const root = createTempDir("heurel-learn-v3-");
    buildStrongMathCourseFixture(root);
    NodeFS.rmSync(NodePath.join(root, "course/glossary.md"));

    const before = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(before, "course/glossary.md")?.passed).toBe(false);

    buildStrongMathCourseFixture(root);
    const after = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(after, "course/glossary.md")?.passed).toBe(true);
    expect(after.totalScore).toBeGreaterThan(before.totalScore);
  });

  it("fails a course whose taste page plans no practice node, and passes once it does", async () => {
    const root = createTempDir("heurel-learn-v3-");
    buildStrongMathCourseFixture(root);
    const tastePath = NodePath.join(root, "course/LEARNING_TASTE.md");
    const planned = NodeFS.readFileSync(tastePath, "utf8");
    NodeFS.writeFileSync(tastePath, planned.replace(EXPERIENCE_PLAN, ""));

    const before = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(before, "Experience plan")?.passed).toBe(false);

    const namesOnly = EXPERIENCE_PLAN.replace(/^(\| `[^`]+`).*$/gm, "$1 | | | | | |");
    NodeFS.writeFileSync(tastePath, planned.replace(EXPERIENCE_PLAN, namesOnly));
    expect(v3Check(await gradeGeneratedCourse(root, MATH_CASE), "Experience plan")?.passed).toBe(
      false,
    );

    NodeFS.writeFileSync(tastePath, planned.replace("| `eigen-capstone`", "| `eigen`"));
    const partial = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(partial, "Experience plan")?.passed).toBe(false);

    NodeFS.writeFileSync(tastePath, planned);
    const after = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(after, "Experience plan")?.passed).toBe(true);
    expect(after.totalScore).toBeGreaterThan(before.totalScore);
  });

  it("flags [[term]] links the glossary does not define", async () => {
    const root = createTempDir("heurel-learn-v3-");
    buildStrongMathCourseFixture(root);
    writeFile(
      root,
      "course/glossary.md",
      "## Vector\nA displacement.\n\n## Basis\nAxes.\n\n## Span\nReach.\n",
    );
    const result = await gradeGeneratedCourse(root, MATH_CASE);
    expect(v3Check(result, "course/glossary.md")?.passed).toBe(false);
    expect(result.warnings.some((w) => w.includes("dot product"))).toBe(true);
  });

  it("asks for analogies only when the learner's background maps onto a lens", async () => {
    const root = createTempDir("heurel-learn-v3-");
    buildStrongMathCourseFixture(root);
    const tsCase = { ...MATH_CASE, id: "ts", analogyLens: "typescript" as const };
    expect(
      v3Check(await gradeGeneratedCourse(root, MATH_CASE), "Lessons carry analogies")?.passed,
    ).toBe(true);
    expect(
      v3Check(await gradeGeneratedCourse(root, tsCase), "Lessons carry analogies")?.passed,
    ).toBe(false);

    for (const slug of ["vectors-dot-product", "basis-span-lesson"]) {
      const path = NodePath.join(root, "course/nodes", slug, "material.md");
      const markdown = NodeFS.readFileSync(path, "utf8");
      NodeFS.writeFileSync(
        path,
        markdown.replace(
          "kind: article\n",
          'kind: article\nanalogies:\n  typescript: "Like reducing an array to one number."\n',
        ),
      );
    }
    expect(
      v3Check(await gradeGeneratedCourse(root, tsCase), "Lessons carry analogies")?.passed,
    ).toBe(true);
  });

  it("grades Iris-rule data-figure specs: requires valid figures when flagged and rejects broken ones", async () => {
    const root = createTempDir("heurel-learn-data-fig-");
    buildStrongMathCourseFixture(root);
    const dataFigCase = { ...MATH_CASE, id: "math-figs", requiresDataFigure: true };
    const figureCheck = (result: LearnCourseEvalResult) =>
      result.dimensions
        .find((dimension) => dimension.id === "formatting-and-visual-craft")
        ?.checks.find((check) => check.name.includes("data-figure"));

    // Without data-figure specs, requiresDataFigure fails the figure check.
    const missing = await gradeGeneratedCourse(root, dataFigCase);
    expect(figureCheck(missing)?.passed).toBe(false);
    expect(missing.stats.dataFigureCount).toBe(0);

    // Add two valid figures (bars + paired with missing endpoint) across two lessons.
    const dotPath = NodePath.join(root, "course/nodes/vectors-dot-product/material.md");
    NodeFS.writeFileSync(
      dotPath,
      NodeFS.readFileSync(dotPath, "utf8").replace(
        "targetApp: node terminal\n---",
        [
          "targetApp: node terminal",
          "visualPrimitives:",
          "  - kind: data-figure",
          "    id: cosine-bars",
          "    title: Alignment across pairs",
          "    question: Which vector pair has the largest dot product?",
          "    unit: dot",
          "    altText: Horizontal bars comparing three vector pairs from zero.",
          "    chartType: bars",
          "    readFirstPrompt: Which pair has the largest bar?",
          "    readFirstChoices:",
          "      - Parallel",
          "      - Orthogonal",
          "    takeaway: Parallel vectors maximize the dot product.",
          "    items:",
          "      - label: Parallel",
          "        value: 8",
          "        denominator: 10",
          "      - label: Orthogonal",
          "        value: 0",
          "        denominator: 10",
          "---",
        ].join("\n"),
      ),
    );
    const basisPath = NodePath.join(root, "course/nodes/basis-span-lesson/material.md");
    NodeFS.writeFileSync(
      basisPath,
      NodeFS.readFileSync(basisPath, "utf8").replace(
        "targetApp: node terminal\n---",
        [
          "targetApp: node terminal",
          "visualPrimitives:",
          "  - kind: data-figure",
          "    id: norm-paired",
          "    title: Norm before and after scaling",
          "    question: How does each vector length change after scaling?",
          "    unit: units",
          "    altText: Paired before and after lengths for two vectors, with one missing.",
          "    schematic: true",
          "    chartType: paired",
          "    items:",
          "      - id: v1",
          "        label: Vector A",
          "        before: 2",
          "        after: 6",
          "      - id: v2",
          "        label: Vector B",
          "        before: 3",
          "        after: null",
          "---",
        ].join("\n"),
      ),
    );

    const valid = await gradeGeneratedCourse(root, dataFigCase);
    expect(figureCheck(valid)?.passed).toBe(true);
    expect(figureCheck(valid)?.points).toBe(2);
    expect(valid.stats.dataFigureCount).toBe(2);

    // Replace one figure with mixed-sign bars without a note -> compiler warning drops check.
    NodeFS.writeFileSync(
      dotPath,
      NodeFS.readFileSync(dotPath, "utf8").replace("value: 0", "value: -4"),
    );
    const mixedWarn = await gradeGeneratedCourse(root, dataFigCase);
    expect(figureCheck(mixedWarn)?.passed).toBe(false);
    expect(mixedWarn.warnings.some((w) => w.includes("mixes positive and negative bars"))).toBe(
      true,
    );

    // Replace altText with empty string -> invalid spec caught by readVisualPrimitives.
    NodeFS.writeFileSync(
      dotPath,
      NodeFS.readFileSync(dotPath, "utf8").replace(
        "altText: Horizontal bars comparing three vector pairs from zero.",
        'altText: ""',
      ),
    );
    const broken = await gradeGeneratedCourse(root, MATH_CASE);
    expect(figureCheck(broken)?.passed).toBe(false);
    expect(broken.warnings.some((w) => w.includes("invalid data-figure spec"))).toBe(true);
  });
});

describe("batch runner and baseline delta reporting", () => {
  it("computes baseline deltas and formats summary markdown cleanly", async () => {
    const runsDir = createTempDir("heurel-learn-runs-");
    const runSubdir = NodePath.join(runsDir, "math__model-v2");
    buildStrongMathCourseFixture(runSubdir);

    const meta = parseRunDirectoryMeta(runSubdir);
    expect(meta).toEqual({
      caseId: "math",
      model: "model-v2",
      courseRoot: NodePath.resolve(runSubdir),
    });

    const results = await evaluateRunsDirectory(runsDir, { dryRunChecks: true });
    expect(results).toHaveLength(1);
    const current = results[0]!;

    const syntheticBaseline: ReadonlyArray<LearnCourseEvalResult> = [
      {
        ...current,
        totalScore: 84.5,
        passed: false,
      },
    ];

    const deltas = computeBaselineDeltas(results, syntheticBaseline);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]?.baselineScore).toBe(84.5);
    expect(deltas[0]?.delta).toBe(Math.round((current.totalScore - 84.5) * 10) / 10);

    const report = buildBatchReport(results, {
      dryRunChecks: true,
      baselineResults: syntheticBaseline,
      generatedAt: "2026-12-04T00:00:00.000Z",
    });
    expect(report.summary.averageDelta).toBe(deltas[0]?.delta);

    const md = formatSummaryMarkdown(report);
    expect(md).toContain("# Learn Course Generation Eval Summary");
    expect(md).toContain("| Case | Model | Score | Verdict | Baseline | Delta |");
    expect(md).toContain("| math | model-v2 |");
    expect(md).toContain(`+${deltas[0]?.delta}`);
    expect(md).toContain("## Dimension Breakdown");
  });

  it("supports eval-meta.json overrides when scanning runs directories", async () => {
    const runsDir = createTempDir("heurel-learn-meta-");
    const customDir = NodePath.join(runsDir, "custom-run-01");
    buildStrongMathCourseFixture(NodePath.join(customDir, "workspace"));
    writeFile(
      customDir,
      "eval-meta.json",
      `${JSON.stringify({ caseId: "math", model: "claude-test", courseDir: "workspace" }, null, 2)}\n`,
    );

    const results = await evaluateRunsDirectory(runsDir);
    expect(results).toHaveLength(1);
    expect(results[0]?.caseId).toBe("math");
    expect(results[0]?.model).toBe("claude-test");
    expect(results[0]?.passed).toBe(true);
  });
});
