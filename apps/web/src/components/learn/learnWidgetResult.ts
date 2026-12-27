import { LearnCheckCriterion, type LearnRecordExternalCheckInput } from "@heurel/contracts/learn";
import {
  LEGACY_LEARN_WIDGET_RESULT_TYPE,
  LEGACY_LEARN_WIDGET_SEED_TYPE,
} from "@heurel/shared/legacyNames";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createContext } from "react";

const LEARN_WIDGET_RESULT_TYPE = "heurel-learn:result";
const LEARN_WIDGET_SEED_TYPE = "heurel-learn:seed";
export const LEARN_WIDGET_RESULT_MAX_BYTES = 2_048;

const LearnWidgetResultMessage = Schema.Struct({
  type: Schema.Literals([LEARN_WIDGET_RESULT_TYPE, LEGACY_LEARN_WIDGET_RESULT_TYPE]),
  passed: Schema.Boolean,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  criteria: Schema.optional(Schema.Array(LearnCheckCriterion)),
});

const decodeLearnWidgetResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(LearnWidgetResultMessage),
);

/** A widget's self-graded result, shaped for `recordExternalCheck` with widget provenance. */
export type LearnWidgetCheck = Pick<
  LearnRecordExternalCheckInput,
  "passed" | "summary" | "criteria"
> & { readonly verifier: "widget" };

/**
 * Reads a `heurel-learn:result` a widget posted. The widget is untrusted, so anything but a small,
 * well-formed JSON result is dropped, and the learner still confirms it before it is recorded.
 */
export function readLearnWidgetResult(data: unknown): LearnWidgetCheck | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const type = (data as { readonly type?: unknown }).type;
  if (type !== LEARN_WIDGET_RESULT_TYPE && type !== LEGACY_LEARN_WIDGET_RESULT_TYPE) {
    return undefined;
  }
  let json: string;
  try {
    json = JSON.stringify(data);
  } catch {
    return undefined;
  }
  if (new TextEncoder().encode(json).length > LEARN_WIDGET_RESULT_MAX_BYTES) return undefined;
  const decoded = Option.getOrUndefined(decodeLearnWidgetResult(json));
  if (decoded === undefined || decoded.summary.trim().length === 0) return undefined;
  return {
    passed: decoded.passed,
    summary: decoded.summary.trim(),
    ...(decoded.criteria !== undefined && decoded.criteria.length > 0
      ? { criteria: decoded.criteria }
      : {}),
    verifier: "widget",
  };
}

/** Exercise parameters posted down to a widget after it loads. */
export type LearnWidgetSeed = { readonly [key: string]: unknown };

/** One message per name, since a widget only listens for the one it was written with. */
export function learnWidgetSeedMessages(seed: LearnWidgetSeed) {
  return [LEARN_WIDGET_SEED_TYPE, LEGACY_LEARN_WIDGET_SEED_TYPE].map((type) => ({ type, seed }));
}

/** Records a confirmed widget result; resolves false when it was not recorded. */
export type LearnWidgetResultHandler = (check: LearnWidgetCheck) => Promise<boolean>;

/** Set by Learn surfaces that can record checks; without it widgets never stage a result. */
export const LearnWidgetResultContext = createContext<LearnWidgetResultHandler | null>(null);
