import type {
  SnapShotAccessibility,
  SnapShotAccessibilityNode,
} from "@heurel/contracts/chatAttachment";
import type { LearnUiPredicate } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import { evaluateLearnUiPredicates } from "./learnUiPredicates.ts";

const makeTree = (
  root: SnapShotAccessibilityNode,
  overrides: Partial<Extract<SnapShotAccessibility, { readonly format: "element-tree" }>> = {},
): SnapShotAccessibility => ({
  format: "element-tree",
  coordinateSpace: "captured-image",
  imageSize: { width: 1280, height: 720 },
  truncated: false,
  root,
  ...overrides,
});

const inspectedTree = makeTree({
  role: "window",
  name: "Bevel_Practice.blend - Blender 4.2",
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  children: [
    {
      role: "AXCheckBox",
      name: "Clamp Overlap",
      bounds: { x: 40, y: 120, width: 120, height: 24 },
      state: { checked: "on", enabled: true, visible: true },
      children: [],
    },
    {
      role: "check box",
      name: "Harden Normals",
      bounds: { x: 40, y: 150, width: 120, height: 24 },
      state: { checked: "off", enabled: false, expanded: false },
      children: [],
    },
    {
      role: "spinbutton",
      name: "Segments",
      value: "3",
      bounds: { x: 40, y: 180, width: 100, height: 24 },
      state: { editable: true, focused: true },
      children: [],
    },
    {
      role: "textbox",
      name: "Formula Bar",
      value: "=SUM(B2:B10)",
      bounds: { x: 200, y: 40, width: 400, height: 24 },
      state: { editable: true, selected: true, active: true },
      children: [],
    },
    {
      role: "button",
      name: "Apply Modifier",
      bounds: { x: 40, y: 220, width: 140, height: 28 },
      state: { enabled: true },
      children: [],
    },
    {
      role: "treeitem",
      name: "Bevel Stack",
      bounds: { x: 20, y: 80, width: 140, height: 22 },
      state: { expanded: true, checked: "mixed" },
      children: [],
    },
  ],
});

const emptyRootTree = makeTree({
  role: "window",
  name: "Blender",
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  children: [],
});

const canvasOnlyTree = makeTree({
  role: "window",
  name: "Crate.blend - Blender",
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  children: [
    {
      role: "canvas",
      name: "3D Viewport",
      bounds: { x: 0, y: 32, width: 1280, height: 688 },
      children: [],
    },
  ],
});

const unnamedContainerTree = makeTree({
  role: "window",
  name: "Figma",
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  children: [
    {
      role: "pane",
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
      children: [{ role: "group", bounds: { x: 0, y: 0, width: 1280, height: 720 }, children: [] }],
    },
  ],
});

const flatTextObservation: SnapShotAccessibility = {
  format: "flat-text",
  text: "Clamp Overlap\nSegments 3",
  truncated: false,
};

describe("evaluateLearnUiPredicates", () => {
  it("returns inconclusive when predicates is empty", () => {
    expect(evaluateLearnUiPredicates(inspectedTree, [])).toEqual({
      verdict: "inconclusive",
      criteria: [],
      output: "",
    });
  });

  it("evaluates title predicates against explicit windowTitle and root node name", () => {
    const predicate: LearnUiPredicate = { kind: "title", contains: "bevel_practice" };
    expect(evaluateLearnUiPredicates(inspectedTree, [predicate])).toEqual({
      verdict: "pass",
      criteria: [{ label: 'Window title contains "bevel_practice"', passed: true }],
      output: '✓ Window title contains "bevel_practice"',
    });

    // Explicit windowTitle overrides root.name and works even on flat-text observations.
    expect(
      evaluateLearnUiPredicates(flatTextObservation, [predicate], {
        windowTitle: "Bevel_Practice.blend",
      }),
    ).toMatchObject({ verdict: "pass" });

    expect(
      evaluateLearnUiPredicates(flatTextObservation, [predicate], {
        windowTitle: "Untitled.blend",
      }),
    ).toEqual({
      verdict: "fail",
      criteria: [
        {
          label: 'Window title contains "bevel_practice"',
          passed: false,
          detail: 'Window title was "Untitled.blend".',
        },
      ],
      output: '✗ Window title contains "bevel_practice". Window title was "Untitled.blend".',
    });

    // Missing title on flat-text yields inconclusive rather than a false failure.
    expect(evaluateLearnUiPredicates(flatTextObservation, [predicate])).toEqual({
      verdict: "inconclusive",
      criteria: [],
      output: "",
    });
  });

  it("evaluates element predicates across name, normalized role, and state tokens", () => {
    expect(
      evaluateLearnUiPredicates(inspectedTree, [
        { kind: "element", role: "checkbox", nameContains: "clamp overlap", state: "checked" },
        { kind: "element", role: "checkbox", nameContains: "Harden Normals", state: "unchecked" },
        { kind: "element", role: "checkbox", nameContains: "Harden Normals", state: "disabled" },
        { kind: "element", role: "checkbox", nameContains: "Harden Normals", state: "collapsed" },
        { kind: "element", role: "spinbutton", nameContains: "Segments", state: "focused" },
        { kind: "element", role: "textbox", nameContains: "Formula", state: "selected" },
        { kind: "element", role: "treeitem", nameContains: "Bevel", state: "expanded" },
        { kind: "element", role: "treeitem", nameContains: "Bevel", state: "mixed" },
        { kind: "element", nameContains: "Apply Modifier" },
      ]),
    ).toMatchObject({ verdict: "pass" });

    // Role mismatch fails with diagnostic detail.
    expect(
      evaluateLearnUiPredicates(inspectedTree, [
        { kind: "element", role: "button", nameContains: "Clamp Overlap" },
      ]),
    ).toEqual({
      verdict: "fail",
      criteria: [
        {
          label: 'button "Clamp Overlap"',
          passed: false,
          detail: "Found role AXCheckBox, expected button.",
        },
      ],
      output: '✗ button "Clamp Overlap". Found role AXCheckBox, expected button.',
    });

    // State mismatch and unknown state fail cleanly.
    expect(
      evaluateLearnUiPredicates(inspectedTree, [
        { kind: "element", role: "checkbox", nameContains: "Harden Normals", state: "checked" },
        { kind: "element", role: "button", nameContains: "Apply Modifier", state: "imaginary" },
      ]),
    ).toMatchObject({
      verdict: "fail",
      criteria: [
        { label: 'checkbox "Harden Normals" (checked)', passed: false },
        { label: 'button "Apply Modifier" (imaginary)', passed: false },
      ],
    });

    // Absent element fails cleanly on an inspectable tree.
    expect(
      evaluateLearnUiPredicates(inspectedTree, [{ kind: "element", nameContains: "Mirror" }]),
    ).toMatchObject({
      verdict: "fail",
      criteria: [{ label: 'Element "Mirror"', passed: false }],
    });
  });

  it("evaluates value predicates with equals, contains, and combined assertions", () => {
    expect(
      evaluateLearnUiPredicates(inspectedTree, [
        { kind: "value", nameContains: "Segments", equals: " 3 " },
        { kind: "value", nameContains: "Formula", contains: "sum(" },
        { kind: "value", nameContains: "Formula", equals: "=sum(b2:b10)", contains: "B2:B10" },
      ]),
    ).toMatchObject({ verdict: "pass" });

    expect(
      evaluateLearnUiPredicates(inspectedTree, [
        { kind: "value", nameContains: "Segments", equals: "4" },
        { kind: "value", nameContains: "Apply Modifier", equals: "ok" },
      ]),
    ).toEqual({
      verdict: "fail",
      criteria: [
        { label: '"Segments" equals "4"', passed: false, detail: 'Observed value was "3".' },
        {
          label: '"Apply Modifier" equals "ok"',
          passed: false,
          detail: "Element reported no value.",
        },
      ],
      output:
        '✗ "Segments" equals "4". Observed value was "3".\n✗ "Apply Modifier" equals "ok". Element reported no value.',
    });
  });

  it("enforces multi-predicate AND semantics", () => {
    const result = evaluateLearnUiPredicates(inspectedTree, [
      { kind: "title", contains: "Blender" },
      { kind: "element", role: "checkbox", nameContains: "Clamp Overlap", state: "checked" },
      { kind: "value", nameContains: "Segments", equals: "5" },
    ]);
    expect(result.verdict).toBe("fail");
    expect(result.criteria).toEqual([
      { label: 'Window title contains "Blender"', passed: true },
      { label: 'checkbox "Clamp Overlap" (checked)', passed: true },
      { label: '"Segments" equals "5"', passed: false, detail: 'Observed value was "3".' },
    ]);
    expect(result.output).toBe(
      [
        '✓ Window title contains "Blender"',
        '✓ checkbox "Clamp Overlap" (checked)',
        '✗ "Segments" equals "5". Observed value was "3".',
      ].join("\n"),
    );
  });

  it("returns inconclusive for non-title predicates on empty, canvas, unnamed, or flat-text trees", () => {
    const nonTitlePredicates: ReadonlyArray<LearnUiPredicate> = [
      { kind: "element", role: "button", nameContains: "Apply" },
      { kind: "value", nameContains: "Segments", equals: "3" },
    ];
    for (const observation of [
      emptyRootTree,
      canvasOnlyTree,
      unnamedContainerTree,
      flatTextObservation,
    ]) {
      expect(evaluateLearnUiPredicates(observation, nonTitlePredicates)).toEqual({
        verdict: "inconclusive",
        criteria: [],
        output: "",
      });
    }
  });

  it("never fails an element or value check on a cut-off tree, but still passes what it read", () => {
    const cutOff: SnapShotAccessibility = { ...inspectedTree, truncated: true };
    for (const predicate of [
      { kind: "element", nameContains: "Not Read Yet" },
      { kind: "value", nameContains: "Segments", equals: "5" },
    ] satisfies ReadonlyArray<LearnUiPredicate>) {
      expect(evaluateLearnUiPredicates(inspectedTree, [predicate]).verdict).toBe("fail");
      expect(evaluateLearnUiPredicates(cutOff, [predicate]).verdict).toBe("inconclusive");
    }
    expect(
      evaluateLearnUiPredicates(cutOff, [{ kind: "value", nameContains: "Segments", equals: "3" }])
        .verdict,
    ).toBe("pass");
  });

  it("distinguishes partial inconclusive from definite fail under 3-valued AND logic", () => {
    // Title passes, element is uninspectable on a canvas tree -> inconclusive (not pass, not fail).
    expect(
      evaluateLearnUiPredicates(canvasOnlyTree, [
        { kind: "title", contains: "Crate.blend" },
        { kind: "element", nameContains: "Bevel" },
      ]),
    ).toEqual({
      verdict: "inconclusive",
      criteria: [],
      output: "",
    });

    // Title definitely fails while element is uninspectable -> definite fail, reporting only decided criteria.
    expect(
      evaluateLearnUiPredicates(canvasOnlyTree, [
        { kind: "title", contains: "Finished.blend" },
        { kind: "element", nameContains: "Bevel" },
      ]),
    ).toEqual({
      verdict: "fail",
      criteria: [
        {
          label: 'Window title contains "Finished.blend"',
          passed: false,
          detail: 'Window title was "Crate.blend - Blender".',
        },
      ],
      output: '✗ Window title contains "Finished.blend". Window title was "Crate.blend - Blender".',
    });
  });
});
