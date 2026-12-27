import type {
  SnapShotAccessibility,
  SnapShotAccessibilityNode,
} from "@heurel/contracts/chatAttachment";
import type {
  LearnCheckCriterion,
  LearnObservationVerdict,
  LearnUiPredicate,
} from "@heurel/contracts/learn";

/** Result of evaluating deterministic UIA/AX predicates against one window observation. */
export interface LearnUiPredicateEvaluation {
  readonly verdict: LearnObservationVerdict;
  /** Per-predicate outcomes when the observation decided the check; empty on `inconclusive`. */
  readonly criteria: ReadonlyArray<LearnCheckCriterion>;
  /** `✓`/`✗` lines formatted for `LearnCheckResult.output`; empty on `inconclusive`. */
  readonly output: string;
}

type SinglePredicateOutcome =
  | { readonly status: "pass"; readonly label: string }
  | { readonly status: "fail"; readonly label: string; readonly detail: string }
  | { readonly status: "inconclusive"; readonly label: string };

const MAX_LABEL_CHARS = 200;
const MAX_DETAIL_CHARS = 1_000;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const hasText = (value: string | undefined): value is string =>
  value !== undefined && value.trim().length > 0;

const normalizeRole = (role: string): string =>
  role
    .trim()
    .toLowerCase()
    .replace(/^ax(?=[a-z])/, "")
    .replace(/[\s_-]+/g, "");

const matchesState = (state: SnapShotAccessibilityNode["state"], expected: string): boolean => {
  switch (expected.trim().toLowerCase()) {
    case "checked":
    case "on":
      return state?.checked === "on";
    case "unchecked":
    case "off":
      return state?.checked === "off";
    case "mixed":
    case "indeterminate":
      return state?.checked === "mixed";
    case "active":
      return state?.active === true;
    case "inactive":
      return state?.active === false;
    case "busy":
      return state?.busy === true;
    case "editable":
      return state?.editable === true;
    case "readonly":
    case "read-only":
      return state?.editable === false;
    case "enabled":
      return state?.enabled === true;
    case "disabled":
      return state?.enabled === false;
    case "expanded":
      return state?.expanded === true;
    case "collapsed":
      return state?.expanded === false;
    case "focused":
      return state?.focused === true;
    case "unfocused":
      return state?.focused === false;
    case "selected":
      return state?.selected === true;
    case "unselected":
      return state?.selected === false;
    case "visible":
      return state?.visible === true;
    case "hidden":
      return state?.visible === false;
    default:
      return false;
  }
};

function collectElements(root: SnapShotAccessibilityNode): {
  readonly all: ReadonlyArray<SnapShotAccessibilityNode>;
  readonly descendants: ReadonlyArray<SnapShotAccessibilityNode>;
} {
  const all: SnapShotAccessibilityNode[] = [];
  const descendants: SnapShotAccessibilityNode[] = [];
  const stack: Array<{ readonly node: SnapShotAccessibilityNode; readonly isRoot: boolean }> = [
    { node: root, isRoot: true },
  ];
  while (stack.length > 0) {
    const { node, isRoot } = stack.pop()!;
    all.push(node);
    if (!isRoot) descendants.push(node);
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      const child = node.children[index];
      if (child !== undefined) stack.push({ node: child, isRoot: false });
    }
  }
  return { all, descendants };
}

/**
 * Canvas apps (Blender, Figma, After Effects) expose either no children, unnamed containers, or
 * only a canvas surface. Treating those as uninspectable keeps UIA checks from false-failing them.
 */
function hasInspectableElements(descendants: ReadonlyArray<SnapShotAccessibilityNode>): boolean {
  return descendants.some(
    (element) =>
      normalizeRole(element.role) !== "canvas" && (hasText(element.name) || hasText(element.value)),
  );
}

function resolveWindowTitle(
  observation: SnapShotAccessibility,
  windowTitle: string | undefined,
): string | undefined {
  if (hasText(windowTitle)) return windowTitle.trim();
  if (observation.format === "element-tree" && hasText(observation.root.name)) {
    return observation.root.name.trim();
  }
  return undefined;
}

function predicateLabel(predicate: LearnUiPredicate): string {
  switch (predicate.kind) {
    case "title":
      return clip(`Window title contains "${predicate.contains}"`, MAX_LABEL_CHARS);
    case "element": {
      const head = predicate.role
        ? `${predicate.role} "${predicate.nameContains}"`
        : `Element "${predicate.nameContains}"`;
      const suffix = predicate.state ? ` (${predicate.state})` : "";
      return clip(`${head}${suffix}`, MAX_LABEL_CHARS);
    }
    case "value": {
      const checks = [
        ...(predicate.equals !== undefined ? [`equals "${predicate.equals}"`] : []),
        ...(predicate.contains !== undefined ? [`contains "${predicate.contains}"`] : []),
      ];
      return clip(`"${predicate.nameContains}" ${checks.join(" and ")}`, MAX_LABEL_CHARS);
    }
  }
}

function evaluateTitle(
  predicate: Extract<LearnUiPredicate, { readonly kind: "title" }>,
  title: string | undefined,
): SinglePredicateOutcome {
  const label = predicateLabel(predicate);
  if (title === undefined) return { status: "inconclusive", label };
  if (title.toLowerCase().includes(predicate.contains.toLowerCase())) {
    return { status: "pass", label };
  }
  return {
    status: "fail",
    label,
    detail: clip(`Window title was "${title}".`, MAX_DETAIL_CHARS),
  };
}

function evaluateElement(
  predicate: Extract<LearnUiPredicate, { readonly kind: "element" }>,
  elements: ReadonlyArray<SnapShotAccessibilityNode>,
  inspectable: boolean,
): SinglePredicateOutcome {
  const label = predicateLabel(predicate);
  if (!inspectable) return { status: "inconclusive", label };
  const needle = predicate.nameContains.toLowerCase();
  const expectedRole = predicate.role === undefined ? undefined : normalizeRole(predicate.role);
  const nameMatches = elements.filter(
    (element) => element.name !== undefined && element.name.toLowerCase().includes(needle),
  );
  if (nameMatches.length === 0) {
    return {
      status: "fail",
      label,
      detail: clip(`No element named "${predicate.nameContains}" was found.`, MAX_DETAIL_CHARS),
    };
  }
  const roleMatches =
    expectedRole === undefined
      ? nameMatches
      : nameMatches.filter((element) => normalizeRole(element.role) === expectedRole);
  if (roleMatches.length === 0) {
    const foundRoles = [...new Set(nameMatches.map((element) => element.role))].join(", ");
    return {
      status: "fail",
      label,
      detail: clip(`Found role ${foundRoles}, expected ${predicate.role}.`, MAX_DETAIL_CHARS),
    };
  }
  if (predicate.state === undefined) return { status: "pass", label };
  const stateMatch = roleMatches.some((element) => matchesState(element.state, predicate.state!));
  if (stateMatch) return { status: "pass", label };
  return {
    status: "fail",
    label,
    detail: clip(
      `Found matching element, but state was not "${predicate.state}".`,
      MAX_DETAIL_CHARS,
    ),
  };
}

function evaluateValue(
  predicate: Extract<LearnUiPredicate, { readonly kind: "value" }>,
  elements: ReadonlyArray<SnapShotAccessibilityNode>,
  inspectable: boolean,
): SinglePredicateOutcome {
  const label = predicateLabel(predicate);
  if (!inspectable) return { status: "inconclusive", label };
  const needle = predicate.nameContains.toLowerCase();
  const nameMatches = elements.filter(
    (element) => element.name !== undefined && element.name.toLowerCase().includes(needle),
  );
  if (nameMatches.length === 0) {
    return {
      status: "fail",
      label,
      detail: clip(`No element named "${predicate.nameContains}" was found.`, MAX_DETAIL_CHARS),
    };
  }
  const expectedEquals = predicate.equals?.trim().toLowerCase();
  const expectedContains = predicate.contains?.toLowerCase();
  const matched = nameMatches.some((element) => {
    if (element.value === undefined) return false;
    if (expectedEquals !== undefined && element.value.trim().toLowerCase() !== expectedEquals) {
      return false;
    }
    if (expectedContains !== undefined && !element.value.toLowerCase().includes(expectedContains)) {
      return false;
    }
    return true;
  });
  if (matched) return { status: "pass", label };
  const observed = nameMatches.find((element) => element.value !== undefined)?.value;
  return {
    status: "fail",
    label,
    detail: clip(
      observed === undefined ? "Element reported no value." : `Observed value was "${observed}".`,
      MAX_DETAIL_CHARS,
    ),
  };
}

/**
 * Evaluates all UIA/AX predicates with Kleene 3-valued AND semantics: any definite failure fails
 * the check; any remaining inconclusive predicate makes the check inconclusive so canvas apps fall
 * back to the tutor with zero penalty.
 */
export function evaluateLearnUiPredicates(
  observation: SnapShotAccessibility,
  predicates: ReadonlyArray<LearnUiPredicate>,
  options?: { readonly windowTitle?: string | undefined },
): LearnUiPredicateEvaluation {
  if (predicates.length === 0) {
    return { verdict: "inconclusive", criteria: [], output: "" };
  }
  const title = resolveWindowTitle(observation, options?.windowTitle);
  const collected =
    observation.format === "element-tree" ? collectElements(observation.root) : undefined;
  const elements = collected?.all ?? [];
  const inspectable = collected !== undefined && hasInspectableElements(collected.descendants);

  // In a cut-off tree the element that meets the predicate may be in the part that was not read.
  const settle = (outcome: SinglePredicateOutcome): SinglePredicateOutcome =>
    observation.truncated && outcome.status === "fail"
      ? { status: "inconclusive", label: outcome.label }
      : outcome;

  const outcomes = predicates.map((predicate): SinglePredicateOutcome => {
    switch (predicate.kind) {
      case "title":
        return evaluateTitle(predicate, title);
      case "element":
        return settle(evaluateElement(predicate, elements, inspectable));
      case "value":
        return settle(evaluateValue(predicate, elements, inspectable));
    }
  });

  const hasFail = outcomes.some((outcome) => outcome.status === "fail");
  const hasInconclusive = outcomes.some((outcome) => outcome.status === "inconclusive");
  if (!hasFail && hasInconclusive) {
    return { verdict: "inconclusive", criteria: [], output: "" };
  }

  const verdict: LearnObservationVerdict = hasFail ? "fail" : "pass";
  const criteria: LearnCheckCriterion[] = outcomes.flatMap((outcome): LearnCheckCriterion[] => {
    if (outcome.status === "inconclusive") return [];
    return outcome.status === "pass"
      ? [{ label: outcome.label, passed: true }]
      : [{ label: outcome.label, passed: false, detail: outcome.detail }];
  });
  const output = criteria
    .map((criterion) =>
      criterion.passed
        ? `✓ ${criterion.label}`
        : `✗ ${criterion.label}${criterion.detail ? `. ${criterion.detail}` : ""}`,
    )
    .join("\n");
  return { verdict, criteria, output };
}
