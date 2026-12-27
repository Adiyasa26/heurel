// The naming rules of scripts/heurel-rename.ts. Everything here is a pure function of a path and
// its text, so the same upstream tree always renames to the same bytes.

/** Files whose text the rename leaves alone. */
const KEPT_FILES: ReadonlyArray<RegExp> = [
  // Copyright, licences and the statement of where this fork comes from.
  /^LICENSE$/,
  /^TRADEMARK\.md$/,
  /^third-party-licenses\//,
  /(^|\/)(LICEN[CS]E|NOTICE|COPYING)(\.[a-z]+)?$/,
  // How upstream builds the forked packages this app installs, in its own repositories.
  /^apps\/[\w-]+\/deps\/README\.md$/,
  // Vendored code, and a patch of minified code whose short names look like ours.
  /^\.repos\//,
  /(^|\/)[Vv]endor\//,
  /^patches\/@cursor__sdk@/,
  // Applied migrations are recorded, so their text is history.
  /^infra\/relay\/migrations\//,
  // The rename itself, the runbook that explains it, and the names kept for old data.
  /^scripts\/heurel-rename\.ts$/,
  /^scripts\/lib\/heurel-rename-rules(\.test)?\.ts$/,
  /^docs\/operations\/\d+_upstream-merges\.md$/,
  /^packages\/shared\/src\/legacyNames(\.test)?\.ts$/,
  // Quotes by named people about T3 Code. Renaming them would put words in their mouths.
  /^apps\/marketing\/src\/(?:lib\/(?:tweets|macstories)\.ts|components\/home\/Praise\.astro)$/,
];

export const isKeptFile = (path: string) => KEPT_FILES.some((pattern) => pattern.test(path));

/** Text left alone wherever it appears. */
const KEPT_TEXT: ReadonlyArray<RegExp> = [
  // Lines marked by hand.
  /^.*heurel-rename: keep.*$/gm,
  // The old development folder, which .gitignore still lists.
  /^\/\.t3\/$/gm,
  // Instructions to agents, where a marker would be read as part of the text.
  /\.t3learn\/\\?`(?= in an older course\))/g,
  // Encoded data. A long run with this many digits and capitals is never a name.
  /\bsha\d{3}-[A-Za-z0-9+/=]{40,}/g,
  /(?<![A-Za-z0-9+/])(?=[A-Za-z+/]*\d(?:[A-Za-z+/]*\d){3})(?=(?:[a-z0-9+/]*[A-Z]){6})[A-Za-z0-9+/]{40,}={0,2}/g,
  /;base64,[A-Za-z0-9+/=\s]+/g,
  // "OpenAI" in base64, the marker inside OpenAI keys.
  /T3BlbkFJ/g,
  // T3 Chat is another company's product, and these are its site, its founder and its accounts.
  /\bt3\.chat\b/g,
  /\bt3\.gg\b/g,
  /t3dotgg|t3dotcodes/g,
  /T3_?CHAT|T3 ?Chat|t3Chat|\bt3-?chat/g,
  // The themes "T3 Code" and "T3 Chat" keep their names and ids.
  /(?<=[tT]hemeId: |themeId === |THEME_ID = |"material-you" \? )"t3-code"/g,
  /`t3-code`, the stock T3 Code theme/g,
  /(?<=^ +(?:- |default: ))t3-code$/gm,
  /(?<=(?:DEFAULT_MOBILE_THEME_ID,|id: "default",)\s+label: )"T3 Code"/g,
  // Release tags of the audio.cpp fork this app downloads from, and the workflow that makes them.
  /\bt3-\d{4}\.\d{2}\.\d{2}\b/g,
  /`T3 release` workflow/g,
  // Forked packages, published with these versions.
  /[a-z-]+-\d+\.\d+\.\d+-t3\.[\w.-]+?\.tgz/g,
  /\b\d+\.\d+\.\d+-t3\.\d+(?:-[0-9a-f]+)?/g,
  /expo\.dev\/accounts\/pingdotgg\/projects\/t3-code\S*/g,
  // T3's release, deploy and store jobs run only in T3's repository, and stay off here.
  /github\.repository [!=]= 'pingdotgg\/t3code'/g,
  // The credit to the upstream project.
  /(?<=(?:based on|fork of|the same as|who started)(?: the)? )T3 Code\b/g,
  /(?<=based on the )\[T3 Code\]\([^)\s]+\)/g,
  /(?<=\[that project\]\()https:\/\/github\.com\/pingdotgg\/t3code\/security\b/g,
  /(?<=(?:endorsed by|affiliated with(?: or endorsed by)?) )T3 Tools,? Inc\.?/g,
  // A thread named t3 in a link, next to t1 and t2.
  /(?<=\/(?:threads|v[12])\/env-\d+\/)t3\b/g,
  // The import that ghostty-write-pty.wasm was compiled with.
  /\bt3_write_pty\b/g,
  // The relay column default its first migration set.
  /T3 Environment/g,
];

/** Names inside stored rows, which a migration has to spell the way they were written. */
const STORED_NAMES = /t3-citation:|t3McpApp|t3_[a-z]+_[a-z]+/g;

/** Links to one upstream issue, pull request, discussion or commit. */
const UPSTREAM_REFERENCE =
  /(?:https?:\/\/)?(?:github\.com\/)?pingdotgg\/t3code(?:\/(?:issues|pull|discussions)\/\d+(?![\w-])|\/commit\/[0-9a-f]{7,40}\b|#\d+)/g;

const isFixture = (path: string) =>
  /(^|\/)(__fixtures__|fixtures|testkit|stories|scenarios)\/|\.(test|story|e2e|test-support)\.[a-z]+$|\.ndjson$/.test(
    path,
  );

type Replace = string | ((match: string, ...groups: Array<string>) => string);

// Not inside a longer word, allowing for an escape such as \\nT3 and for kT3 constants.
const NAME_START = String.raw`(?<=(?<![A-Za-z0-9])k?|(?<=\\)[ntr])`;

const T3_LOGO = /M33\.4509[ ,]93V47\.56H15\.5309V37H64\.3309[^"]*?93\.96Z/g;
const HEUREL_LOGO =
  "M43.111 93.96L43.111 37L56.189 37L56.189 55.435L69.267 55.435L69.267 37L82.345 37L82.345 93.96C82.345 93.96 55.436 88.889 67.436 79.511C67.436 79.511 69.205 78.203 69.267 76.316L69.267 69.774L69.264 69.774C69.266 69.707 69.267 69.64 69.267 69.573C69.267 65.964 66.337 63.034 62.728 63.034C59.119 63.034 56.189 65.964 56.189 69.573C56.189 69.64 56.19 69.707 56.192 69.774L56.189 69.774L56.189 76.112L64.63 76.112C64.63 76.112 45.384 77.182 43.111 93.96Z";

// Order matters: a longer name comes before the shorter one inside it.
const RULES: ReadonlyArray<readonly [RegExp, Replace]> = [
  // Addresses. Heurel owns no domain, and `.invalid` can never resolve (RFC 2606), so a link or
  // endpoint that upstream adds later fails instead of reaching T3 Tools.
  [/pingdotgg(\/|%2F|\\\/)t3code/g, "Adiyasa26$1heurel"],
  [/"pingdotgg"(?=,? (?:&& \w+\.)?repo(?::| ===) "t3code")/g, '"Adiyasa26"'],
  [/(?<![\w-])t3(\\?)\.(?:codes|tools|sh)\b/g, "heurel$1.invalid"],
  [/\bT3\.CODES\b/g, "Heurel.INVALID"],
  [/\bt3tools\.com\b/g, "heurel.invalid"],
  [/\bt3-task-cache\.pinglabs\.workers\.dev\b/g, "task-cache.heurel.invalid"],
  // The default branch of the fork is `master`.
  [/(Adiyasa26\/heurel\/(?:(?:blob|tree|raw)\/)?)main(?=\/)/g, "$1master"],

  // Accounts of T3 Tools: its Apple team, Expo project, App Store entry and Clerk application.
  [/DEVELOPMENT_TEAM = ARK85ZXQ4Z;/g, 'DEVELOPMENT_TEAM = "";'],
  [/ARK85ZXQ4Z|d763fcb8-d37c-41ea-a773-b54a0ab4a454/g, ""],
  [/pk_live_Y2xlcmsudDMuY29kZXMk|hzxSgY2cH10sDU2r/g, ""],

  // T3's logo, wherever an image or a component spells out its outline. The Heurel mark sits in the
  // middle of the same box, and the views cropped to that box get cropped to the mark.
  [T3_LOGO, HEUREL_LOGO],
  [/15\.5309(?= 37 94\.3941 56\.96)|(?<=translateX="-)15\.5309(?=")/g, "43.111"],
  [
    /94\.3941(?= \/ 56\.96| 56\.96|" (?:height="56\.96")|"\s+android:viewportHeight="56\.96")/g,
    "39.234",
  ],

  // An AppImage mounts under the first six characters of its file name.
  [/\.mount_T3-(?:Cod)?/g, ".mount_Heurel"],

  // Application ids.
  [
    /(?<!\.)com([./])t3tools\1(?:t3code|T3Code)|com(\.)t3tools\.(?:t3code|T3Code)/g,
    (_, slash = ".") => `com${slash}heurel${slash}app`,
  ],

  [/com\\\.t3tools\\\.t3code/g, "com\\.heurel\\.app"],

  // The learning product is the product.
  [/T3 Learn\b/g, "Heurel"],
  [/\bt3-?learn-author\b/g, "heurel-author"],
  [/\bt3-?learn\b/g, "heurel-learn"],

  // The product. "T3" and "Code" can sit on two lines of wrapped prose.
  [/\bT3 Tools(['’])(?!s)/g, "Heurel$1s"],
  [/\bT3 Tools,? Inc\.(?=\s+[A-Z#]|<\/p>)/g, "Heurel."],
  [/\bT3 Tools,? Inc\.?/g, "Heurel"],
  [/\bT3 Tools\b/g, "Heurel"],
  [/T3[ \u00a0-]Code(?!x)/g, "Heurel"],
  [/\bT3 CODE\b/g, "HEUREL"],
  // Spellings such as "T3-code" and "T3+Code", and the patterns that match any of them.
  [/t3(?:\[[-_ ]+\]\??|_\?)code/g, "heurel"],
  [/T3(?:[-+]| {2,})[Cc]ode(?!x)/g, "Heurel"],
  [/T3(\s*\n[ \t]*(?:(?:\/\/|\*|#|>|--)[ \t]*)?)Code\b ?/g, "Heurel$1"],
  [/\bt3 code\b/g, "heurel"],
  [/T3_?CODE(?!X)/g, "HEUREL"],
  [/T3[Cc]ode(?!x)/g, "Heurel"],
  [/t3[-_]?code(?!x)/g, "heurel"],
  [/t3Code(?!x)/g, "heurel"],
  [/(?<![A-Za-z])T3Tools/g, "Heurel"],
  [/t3tools/g, "heurel"],

  // What is left is "T3" itself, alone or inside a longer name.
  [/RCTT3(?=[A-Z][a-z])/g, "RCTHeurel"],
  [new RegExp(`${NAME_START}T3(?=_|[A-Z]{2,}[A-Z_]*(?![A-Za-z])|[A-Z]_)`, "g"), "HEUREL"],
  [new RegExp(`${NAME_START}T3(?![0-9])`, "g"), "Heurel"],
  // Inside camelCase the next word has to look like a word: encoded data is full of "xT3m".
  [/(?<=[A-Za-z][a-z])T3(?=[A-Z][a-z]{2}|[A-Z]{2}|_|s?(?![A-Za-z0-9]))/g, "Heurel"],
  [/(?<=(?<![A-Za-z0-9])|(?<=\\)[ntr]|%2F|%3A|%s|\\ue000|\[\d+m)t3(?![0-9])/g, "heurel"],
];

const KOREAN_PARTICLES: Readonly<Record<string, string>> = {
  는: "은",
  가: "이",
  를: "을",
  와: "과",
  라는: "이라는",
};

// Private-use characters that no tracked file uses together with digits.
const OPEN = "\u{F0000}";
const CLOSE = "\u{F0001}";
const HELD = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "gu");

export function renameText(path: string, text: string): string {
  if (!/t3|94\.3941|33\.4509/i.test(text)) return text;
  // Names of other people's work, next to the paths of our copies of it.
  if (path === "third-party-licenses.config.json") {
    return text.replace(/(?<=")apps\/[^"]+/g, renamePath);
  }
  // Only what a patch adds is ours. Its other lines have to match the package it applies to.
  if (/^patches\/.*\.patch$/.test(path)) {
    return text.replace(/^\+(?!\+\+ ).*$/gm, (line) => renameText("", line));
  }
  const held: Array<string> = [];
  const hold = (match: string) => `${OPEN}${held.push(match) - 1}${CLOSE}`;
  let result = text;
  for (const pattern of KEPT_TEXT) result = result.replace(pattern, hold);
  if (/^apps\/server\/src\/persistence\/Migrations\//.test(path)) {
    result = result.replace(STORED_NAMES, hold);
  }
  // A fixture's repository, its branches and its links have to agree with each other, so only the
  // comments in one point upstream.
  if (!isFixture(path)) result = result.replace(UPSTREAM_REFERENCE, hold);
  else {
    result = result.replace(/^[ \t]*(?:\/\/|\*|#).*$|[ \t]\/\/ .*$/gm, (comment) =>
      comment.replace(UPSTREAM_REFERENCE, hold),
    );
  }
  // Timestamps and turns named t1, t2, t3.
  result = result.replace(
    /(?<![\w./@$-])t3(?!\.(?:json|codes|example)\b)(?=\s*[,;)\]}.=:"'])/g,
    (match, offset: number, whole: string) => (isOrdinal(whole, offset) ? hold(match) : match),
  );
  // The repository has the front page, the user docs, the releases and the install scripts. Other
  // pages, and the website's own address, have no real counterpart.
  if (!isFixture(path) && !/^apps\/(?:marketing|docs)\//.test(path)) {
    const repository = "https://github.com/Adiyasa26/heurel";
    result = result
      .replace(/https:\/\/t3\.codes(?![\w/:-]|\.\w)/g, repository)
      .replace(
        /https:\/\/t3\.codes\/docs\/([\w-]+)(?![\w./])/g,
        `${repository}/blob/master/docs/user/$1.md`,
      )
      .replace(
        /https:\/\/t3\.codes\/download(?:\?channel=nightly)?(?![\w/])/g,
        `${repository}/releases`,
      )
      .replace(
        /https:\/\/t3\.codes\/(install\.(?:sh|ps1))/g,
        "https://raw.githubusercontent.com/Adiyasa26/heurel/master/scripts/$1",
      );
  }
  // Tests compare an owner with the lower-case key made from it, and links to other pages of the
  // repository with the constants in the source. Those constants are all on GitHub.
  if (isFixture(path)) {
    result = result
      .replace(/(?<=\bgit\.cafe\/)pingdotgg\/t3code/g, "adiyasa26/heurel")
      .replace(
        /pingdotgg(\/|%2F|\\\/)t3code(?!\1(?:releases|blob|raw|tree)\b)/g,
        "adiyasa26$1heurel",
      )
      .replaceAll("d763fcb8-d37c-41ea-a773-b54a0ab4a454", "00000000-0000-4000-8000-000000000001")
      .replace(/P[Ii]ng[Dd]ot[Gg]{2}\/T3[Cc]ode/g, "Adiyasa26/Heurel")
      .replace(/\bpingdotgg\b(?!(?:\/|%2F|\\\/)(?:t3code|audio\.cpp))/g, "adiyasa26");
  }
  for (const [pattern, replacement] of RULES) {
    result = result.replace(pattern, replacement as string);
  }
  if (/(^|\/)ko\.json$/.test(path)) {
    result = result.replace(
      /Heurel(라는|는|가|를|와)(?=[\s"',.)])/g,
      (_match, particle: string) => `Heurel${KOREAN_PARTICLES[particle] ?? particle}`,
    );
  }
  // Kept text can hold kept text, so unwrap until none is left.
  while (result.includes(OPEN)) {
    result = result.replace(HELD, (_match, index: string) => held[Number(index)] ?? "");
  }
  return result;
}

const isOrdinal = (text: string, offset: number) => {
  const line = text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
  return (
    !/^\s*(?:\/\/|\*|\/\*|#)/.test(line) &&
    /(?<![\w./@$-])t2(?![\w-])/.test(text.slice(Math.max(0, offset - 4_000), offset + 4_000))
  );
};

// Folder names a kept file sits in still change, so vendored code moves with its module.
export const renamePath = (path: string): string =>
  /^(?:\.repos|patches|third-party-licenses|scripts\/(?:lib\/)?heurel-rename)/.test(path)
    ? path
    : renameText("", path);
