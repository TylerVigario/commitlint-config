// Move every package in package-lock.json to the newest version its range allows and
// the wait in .npmrc lets through, and describe the result for a pull request.
//
//   node .github/refresh-lockfile.mjs <file for the description>
//
// A PACKAGE IS NEVER TAKEN BACK. A version younger than the wait is in the lockfile
// because someone wanted it sooner, most often Dependabot for a security fix. The wait
// applies to it all the same, so `npm update` alone would put the older, vulnerable
// version back. Such a package stays where it is, and so does any other that would
// gain an advisory it does not have now. The description names each one.
//
// Nothing is installed and no package's code runs: npm only rewrites the lockfile.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const LOCK = "package-lock.json";
const packages = (text) => Object.entries(JSON.parse(text).packages).filter(([path]) => path !== "");
const nameOf = (path) => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);

function npm(...args) {
  const { status, stdout, stderr, error } = spawnSync("npm", args, { encoding: "utf8", maxBuffer: 2 ** 27 });
  if (error) throw error;
  return { status, stdout, stderr };
}

/** The advisories against the lockfile as it stands, by package and advisory. */
function advisories() {
  const { stdout, stderr } = npm("audit", "--json", "--package-lock-only");
  // npm exits 1 for a vulnerability and for a registry it could not reach, so the
  // answer's shape decides: no report is never read as no vulnerabilities.
  let report;
  try { report = JSON.parse(stdout); } catch { /* reported below */ }
  if (report?.auditReportVersion !== 2 || !report.vulnerabilities) {
    throw new Error(`npm audit gave no report:\n${stdout}${stderr}`);
  }
  const found = new Map();
  for (const { via } of Object.values(report.vulnerabilities)) {
    // A string names another package in the report, whose own entry has the advisory.
    for (const a of via) if (typeof a === "object") found.set(`${a.name} ${a.url}`, { name: a.name, url: a.url });
  }
  return found;
}

// Compared by version, not by folder: npm may move a package between node_modules
// folders and change nothing that is installed.
function versions(text) {
  const all = new Map();
  for (const [path, { version }] of packages(text)) {
    all.set(nameOf(path), [...new Set([...(all.get(nameOf(path)) ?? []), version])].sort());
  }
  return all;
}

/** When each version of a package was published, by version. */
function published(name) {
  const { status, stdout, stderr } = npm("view", name, "time", "--json");
  if (status !== 0) throw new Error(`npm view ${name} failed:\n${stderr}`);
  return JSON.parse(stdout);
}

const wait = Number(npm("config", "get", "min-release-age").stdout);
if (!(wait > 0)) throw new Error("no min-release-age: this would take versions published today");
const cutoff = Date.now() - wait * 24 * 60 * 60 * 1000;

const before = readFileSync(LOCK, "utf8");
const was = versions(before);
const known = advisories();
const held = new Map();

/** Rewrite the lockfile with every package but the held ones updated. */
function update() {
  writeFileSync(LOCK, before);
  // With no names npm updates everything; with names, only those, indirect ones included.
  const names = held.size ? [...was.keys()].filter((name) => !held.has(name)) : [];
  const { status, stderr } = npm("update", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", ...names);
  if (status !== 0) throw new Error(`npm update failed:\n${stderr}`);
  return versions(readFileSync(LOCK, "utf8"));
}

let now = update();
for (const [name, locked] of was) {
  const gone = locked.filter((version) => !now.get(name)?.includes(version));
  if (gone.length === 0) continue;
  const times = published(name);
  const young = gone.filter((version) => Date.parse(times[version]) > cutoff);
  if (young.length) held.set(name, `${young.join(", ")} is younger than the wait`);
}
if (held.size) now = update();

for (;;) {
  const gained = [...advisories()].filter(([key]) => !known.has(key)).map(([, advisory]) => advisory);
  if (gained.length === 0) break;
  for (const { name, url } of gained) {
    if (held.has(name)) throw new Error(`held back and still vulnerable: ${name} (${url})`);
  }
  for (const { name, url } of gained) held.set(name, `the version it would move to has a known vulnerability, ${url}`);
  now = update();
}

const rows = [];
for (const name of [...new Set([...was.keys(), ...now.keys()])].sort()) {
  const [from, to] = [was.get(name)?.join(", ") ?? "none", now.get(name)?.join(", ") ?? "none"];
  if (from !== to) rows.push(`| \`${name}\` | ${from} | ${to} |`);
}
if (rows.length === 0) writeFileSync(LOCK, before);

const lines = [
  "Every package in `package-lock.json` moves to the newest version its range allows and the",
  "week's wait in `.npmrc` lets through. That includes the indirect ones, which Dependabot",
  "updates only for a security fix.",
  "",
  "| Package | From | To |",
  "| --- | --- | --- |",
  ...rows,
];
if (held.size) {
  lines.push("", "Left where they are:", "", ...[...held].map(([name, reason]) => `- \`${name}\`: ${reason}`));
}
writeFileSync(process.argv[2], lines.join("\n") + "\n");
console.log(`${rows.length} changed, ${held.size} held back`);
