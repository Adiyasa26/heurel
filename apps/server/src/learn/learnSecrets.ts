// Every repeat has an upper limit, so an unusual file cannot keep the server busy.
const KEYS: ReadonlyArray<RegExp> = [
  /-----BEGIN (?:[A-Z]{1,20} ){0,3}PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:sk-|[spr]k_(?:live|test)_|whsec_|gh[pousr]_|github_pat_|glpat-|xox[abprs]-|xapp-|npm_|hf_|AIza)(?=[\w-]{0,200}\d)[\w-]{16}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\beyJ[\w-]{10,500}\.eyJ[\w-]{10,2000}\.[\w-]{10}/,
  /\bBearer[ \t]{1,4}(?=[\w.~+/-]{0,200}\d)[\w.~+/-]{20}/,
];

// `password = "..."`, `"apiKey": "..."`, `const key: string = "..."` and `API_TOKEN=... # note`.
const NAMED_VALUE =
  /(password|passwd|passphrase|_pass|secret|token|(?:api|access|account|auth|encryption|private|secret|signing)[_-]?key)["'\]]{0,2}(?:[ \t]{0,4}:[ \t]{0,4}\w{1,30}(?=[ \t]{0,4}=))?[ \t]{0,8}(?::=|[:=])[ \t]{0,8}(?:"([^"\s]{8,200})"|'([^'\s]{8,200})'|`([^`\s]{8,200})`|([^\s"'`(){}[\];,<>]{8,200})(?=[ \t]{0,8}(?:;|,|#|\/\/|\r?$)))/gim;
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@"'`]{0,100}:([^\s/@"'`]{8,200})@/gi;

const PLACEHOLDER =
  /example|placeholder|change-?me|your|dummy|fake|xxx|passw|\*\*\*|\.\.\.|[<>]|\$\{|\{\{|^\$|^%.*%$/i;

/** Letters with a digit: words that a lesson uses to explain a password have none. */
const looksReal = (value: string) =>
  /\d/.test(value) && /[a-z]/i.test(value) && !PLACEHOLDER.test(value);

/** `token` is also a word for a design value or a part of a sentence, so its value must be a key. */
const looksLikeToken = (value: string) =>
  value.length >= 16 && (value.match(/\d/g)?.length ?? 0) >= 3 && /^[\w.~+/=-]+$/.test(value);

const SCANNED_BYTES = 20 * 1024 * 1024;

/**
 * Whether a file probably holds a real key or password. It is a safety net, not a proof: it cannot
 * look inside compressed files, such as a spreadsheet, and reads only the start of a huge one.
 */
export function hasLikelySecret(contents: Uint8Array): boolean {
  // One character per byte, without the zero bytes of UTF-16, finds ASCII keys in any encoding.
  const text = Buffer.from(contents.subarray(0, SCANNED_BYTES))
    .toString("latin1")
    .replaceAll("\0", "");
  if (KEYS.some((key) => key.test(text))) return true;
  for (const [, name, ...values] of text.matchAll(NAMED_VALUE)) {
    const value = values.find((candidate) => candidate !== undefined) ?? "";
    if (looksReal(value) && (name?.toLowerCase() !== "token" || looksLikeToken(value))) return true;
  }
  return Array.from(text.matchAll(URL_PASSWORD)).some((match) => looksReal(match[1] ?? ""));
}
