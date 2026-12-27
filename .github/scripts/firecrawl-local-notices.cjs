// Writes the notices of everything inside the Firecrawl Local program. MIT, BSD, Apache and
// similar licences ask for them next to every copy.
//   node firecrawl-local-notices.cjs <Cargo.lock> <vendored packages> <licence texts> <COPYRIGHT-library.html> <output>
const fs = require("node:fs");
const path = require("node:path");

const PROGRAM = "firecrawl-local";
// Folders too: some packages keep their licences in `LICENSES/`.
const NOTICE_NAME =
  /^(?:(?:un)?licen[cs]es?|copying|copyrights?|notices?|authors|patents|third[-_]?party)(?![a-z])/i;
const CODE_NAME = /\.(?:rs|c|cc|cpp|h|hpp|py|js|go|java|s)$/i;
const RULE = "=".repeat(100);

function filesUnder(folder, prefix = "") {
  return fs
    .readdirSync(path.join(folder, prefix), { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? filesUnder(folder, `${prefix}${entry.name}/`) : [prefix + entry.name],
    );
}

function noticeFiles(folder) {
  return filesUnder(folder)
    .filter((file) => {
      const [name, parent = ""] = file.split("/").reverse();
      const isNotice = NOTICE_NAME.test(name) || /^licen[cs]es$/i.test(parent);
      return isNotice && !CODE_NAME.test(name);
    })
    .sort();
}

/** `[package]` of a published Cargo.toml, which Cargo writes itself in one fixed form. */
function readManifest(folder) {
  const text = fs.readFileSync(path.join(folder, "Cargo.toml"), "utf8");
  const section = text.slice(text.indexOf("[package]")).split(/\n\[/)[0];
  const authors = /^authors = \[([^\]]*)\]/m.exec(section)?.[1] ?? "";
  return {
    licence: /^license = "(.*)"$/m.exec(section)?.[1],
    authors: [...authors.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, author]) => author),
  };
}

function standardTexts(licence, textsFolder) {
  const names = licence
    .split(/\s+(?:OR|AND)\s+|\s*\/\s*|[()]/)
    .map((name) => name.trim())
    .filter(Boolean);
  return [...new Set(names)].map((name) => ({
    name,
    text: fs.readFileSync(path.join(textsFolder, `${name}.txt`), "utf8"),
  }));
}

function plainText(html) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
  return html
    .replace(/^[\s\S]*<body>/, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, decimal, hex, name) =>
      decimal || hex
        ? String.fromCodePoint(decimal ? Number(decimal) : Number.parseInt(hex, 16))
        : (entities[name] ?? whole),
    );
}

const tidy = (text) =>
  text
    .replaceAll("\r", "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");

function main([lockFile, packagesFolder, textsFolder, rustFile, output]) {
  const packages = [
    ...fs
      .readFileSync(lockFile, "utf8")
      .replaceAll("\r", "")
      .matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm),
  ]
    .map(([, name, version]) => ({ name, version }))
    .filter(({ name }) => name !== PROGRAM);
  if (packages.length === 0) throw new Error("Cargo.lock names no package.");

  /** Every text once, with the files it was found in. */
  const texts = new Map();
  const add = (text, place) => {
    const key = tidy(text);
    if (key !== "") texts.set(key, [...(texts.get(key) ?? []), place]);
    return key !== "";
  };

  const list = packages.map(({ name, version }) => {
    const id = `${name}-${version}`;
    const folder = path.join(packagesFolder, id);
    const { licence, authors } = readManifest(folder);
    const lines = [`${name} ${version}`];
    const found = noticeFiles(folder).filter((file) =>
      add(fs.readFileSync(path.join(folder, file), "utf8"), `${id}: ${file}`),
    );
    if (found.length === 0) {
      if (licence === undefined) throw new Error(`${id} has no licence file and names no licence.`);
      if (authors.length > 0) lines.push(`  Copyright: ${authors.join(", ")}`);
      for (const { name: standard, text } of standardTexts(licence, textsFolder)) {
        add(text, `${id}: standard text of ${standard}, because the package has no licence file`);
      }
    }
    lines.push(`  Licence: ${licence ?? "see its text below"}`);
    lines.push(`  Source: https://crates.io/crates/${name}/${version}`);
    return lines.join("\n");
  });

  const rust = plainText(fs.readFileSync(rustFile, "utf8"));
  if (!rust.includes("Rust Standard Library")) throw new Error(`${rustFile} is not what it was.`);

  const parts = [
    `Firecrawl Local contains the packages below and the standard library of Rust. Some are only part
of the program for one operating system. Firecrawl Local's own licence is in LICENSE.`,
    list.join("\n\n"),
    ...[...texts].map(([text, places]) => `${places.join("\n")}\n\n${text}`),
    `The standard library of Rust\n\n${tidy(rust)}`,
  ];
  fs.writeFileSync(output, `${parts.join(`\n\n${RULE}\n\n`)}\n`);
  console.log(`${packages.length} packages, ${texts.size} different texts`);
}

main(process.argv.slice(2));
