const KEYS: ReadonlyArray<RegExp> = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:sk-|[spr]k_(?:live|test)_|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|xapp-|npm_|hf_|AIza)(?=[\w-]*\d)[\w-]{16,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
];

// `password = "..."`, `"apiKey": "..."` and `API_TOKEN=...`; a call or a variable is no value.
const NAMED_VALUE =
  /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?[ \t]*(?::=|[:=])[ \t]*(?:"([^"\s]{8,})"|'([^'\s]{8,})'|([^\s"'`(){}[\];,<>$]{8,})[ \t]*\r?$)/gim;
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`]+:([^\s/@"'`]{8,})@/gi;

const PLACEHOLDER = /example|placeholder|change-?me|your|dummy|fake|xxx|\*\*\*|\.\.\.|[<>{}$%]/i;

/** Letters with a digit: words that a lesson uses to explain a password have none. */
const looksReal = (value: string) =>
  /\d/.test(value) && /[a-z]/i.test(value) && !PLACEHOLDER.test(value);

/**
 * Whether a file probably holds a real key or password. It cannot look inside compressed files,
 * such as a spreadsheet.
 */
export function hasLikelySecret(contents: Uint8Array): boolean {
  // One character per byte, without the zero bytes of UTF-16, finds ASCII keys in any encoding.
  const text = Buffer.from(contents).toString("latin1").replaceAll("\0", "");
  return (
    KEYS.some((key) => key.test(text)) ||
    Array.from(text.matchAll(NAMED_VALUE)).some((match) =>
      looksReal(match[1] ?? match[2] ?? match[3] ?? ""),
    ) ||
    Array.from(text.matchAll(URL_PASSWORD)).some((match) => looksReal(match[1] ?? ""))
  );
}
