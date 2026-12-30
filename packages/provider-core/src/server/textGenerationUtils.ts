import { graphemePrefix } from "@heurel/shared/graphemes";

import { TextGenerationError } from "@heurel/contracts/git";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const isTextGenerationError = Schema.is(TextGenerationError);
const decodeJsonThreadTitle = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ title: Schema.String })),
);

/** Matches provider/CLI error messages indicating the selected model does not accept image inputs. */
export const TEXT_GENERATION_IMAGES_UNSUPPORTED_RE =
  /(?:image(?:_url|\s+input|\s+content|\s+block)?|vision|multimodal)[^\n]*(?:not\s+support|unsupported|only\s+supported\s+by\s+(?:certain|other|some)|cannot|does\s+not\s+(?:accept|allow|support)|not\s+(?:allowed|accepted|enabled)|disabled)|(?:not\s+support|unsupported|does\s+not\s+(?:accept|allow|support))[^\n]*(?:image(?:_url|\s+input|\s+content|\s+block)?|vision|multimodal)|only\s+supports?\s+text/i;

/** Matches provider/CLI runtime error messages indicating rate limits or exhausted usage quota. */
export const TEXT_GENERATION_RATE_LIMITED_RE =
  /\b(?:rate[\s_-]?limit(?:ed|s|_error)?|hit\s+your\s+(?:usage|weekly|daily|monthly)\s+limit|too\s+many\s+requests|429|usage\s+limit\s+reached|quota\s+(?:exceeded|exhausted|reached)|overloaded_error)\b/i;

export function toJsonSchemaObject(schema: Schema.Top): unknown {
  const document = Schema.toJsonSchemaDocument(Schema.toType(schema), {
    onExcessProperty: "error",
  });
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    return { ...document.schema, $defs: document.definitions };
  }
  return document.schema;
}

/** Half an emoji serializes to a lone surrogate escape, which provider JSON parsers reject. */
export function sliceText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const last = value.charCodeAt(maxChars - 1);
  return value.slice(0, Math.max(0, last >= 0xd800 && last <= 0xdbff ? maxChars - 1 : maxChars));
}

export function limitSection(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${sliceText(value, maxChars)}\n\n[truncated]`;
}

export function sanitizeCommitSubject(raw: string): string {
  const singleLine = raw.trim().split(/\r?\n/g)[0]?.trim() ?? "";
  const withoutTrailingPeriod = singleLine.replace(/[.]+$/g, "").trim();
  if (withoutTrailingPeriod.length === 0) {
    return "Update project files";
  }

  if (withoutTrailingPeriod.length <= 72) {
    return withoutTrailingPeriod;
  }
  return graphemePrefix(withoutTrailingPeriod, 72).trimEnd() || "Update project files";
}

export function sanitizePrTitle(raw: string): string {
  const singleLine = raw.trim().split(/\r?\n/g)[0]?.trim() ?? "";
  if (singleLine.length > 0) {
    return singleLine;
  }
  return "Update project changes";
}

const MAX_THREAD_TITLE_CHARS = 120;

export function sanitizeThreadTitle(raw: string): string {
  // Unwrap a JSON-formatted title before truncation can cut off the closing brace.
  const decoded = decodeJsonThreadTitle(raw);
  const title = Option.isSome(decoded) ? decoded.value.title : raw;
  const normalized = title
    .trim()
    .split(/\r?\n/g)[0]
    ?.trim()
    .replace(/^(['"`])((?:(?!\1).)*)\1$/, "$2")
    .trim()
    .replace(/\s+/g, " ");

  if (!normalized || normalized.trim().length === 0) {
    return "New thread";
  }

  if (normalized.length <= MAX_THREAD_TITLE_CHARS) {
    return normalized;
  }

  return `${graphemePrefix(normalized, MAX_THREAD_TITLE_CHARS - 3).trimEnd()}...`;
}

function cliLabel(cliName: string): string {
  const capitalized = cliName.charAt(0).toUpperCase() + cliName.slice(1);
  return `${capitalized} CLI (\`${cliName}\`)`;
}

export function normalizeCliError(
  cliName: string,
  operation: string,
  error: unknown,
  fallback: string,
): TextGenerationError {
  if (isTextGenerationError(error)) {
    return error;
  }

  if (error instanceof Error) {
    const lower = error.message.toLowerCase();
    if (
      error.message.includes(`Command not found: ${cliName}`) ||
      lower.includes(`spawn ${cliName}`) ||
      lower.includes("enoent")
    ) {
      return new TextGenerationError({
        operation,
        detail: `${cliLabel(cliName)} is required but not available on PATH.`,
        cause: error,
      });
    }
    return new TextGenerationError({
      operation,
      detail: fallback,
      cause: error,
    });
  }

  return new TextGenerationError({
    operation,
    detail: fallback,
    cause: error,
  });
}
