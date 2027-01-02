// Move every package in package-lock.json to the newest version its range allows and
// the wait in .npmrc lets through, and describe the result for a pull request.
//
//   node .github/refresh-lockfile.mjs <file for the description>
//
// A PACKAGE IS NEVER TAKEN BACK. A version younger than the wait is in the lockfile
// because someone wanted it sooner, most often Dependabot for a security fix. The wait
// applies to it all the same, so `npm update` alone would put the older, vulnerable
// version back, or stop where package.json asks for the young one. So every such
// package is found first and stays where it is, and so does any other that would gain
// an advisory it does not have now. The description names each one.
//
// Nothing is installed and no package's code runs: npm only rewrites the lockfile.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const LOCK = "package-lock.json";
const packages = (text) => Object.entries(JSON.parse(text).packages).filter(([path]) => path !== "");
const nameOf = (path) => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);

function npm(...args) {
  const { status, stdout, stderr, error } = spawnSync("npm", args, {
    encoding: "utf8",
    maxBuffer: 2 ** 27,
    timeout: 3 * 60 * 1000, // an update takes seconds
  });
  if (error) throw new Error(`npm ${args[0]} did not finish: ${error.message}`);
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
async function published(name) {
  const url = new URL(name.replace("/", "%2F"), registry);
  const response = await fetch(url, { signal: AbortSignal.timeout(60 * 1000) });
  if (!response.ok) throw new Error(`the registry answered ${response.status} for ${name}`);
  return (await response.json()).time;
}

const registry = npm("config", "get", "registry").stdout.trim();
const wait = Number(npm("config", "get", "min-release-age").stdout);
if (!(wait > 0)) throw new Error("no min-release-age: this would take versions published today");
const cutoff = Date.now() - wait * 24 * 60 * 60 * 1000;

const before = readFileSync(LOCK, "utf8");
const was = versions(before);
const known = advisories();
const held = new Map();

// Found before the first update, not from what it moved: npm refuses the whole update
// where package.json asks for a version this young.
const young = new Map();
const unread = [...was.keys()];
await Promise.all(Array.from({ length: 16 }, async () => {
  for (let name = unread.pop(); name; name = unread.pop()) {
    const times = await published(name);
    // A version the registry gives no date for counts as young.
    const recent = was.get(name).filter((version) => !(Date.parse(times[version]) <= cutoff));
    if (recent.length === 0) continue;
    young.set(name, recent);
    held.set(name, `${recent.join(", ")} is younger than the wait`);
  }
}));

/** Rewrite the lockfile with every package but the held ones updated. */
function update() {
  writeFileSync(LOCK, before);
  // With no names npm updates everything; with names, only those, indirect ones included.
  const names = held.size ? [...was.keys()].filter((name) => !held.has(name)) : [];
  if (held.size && names.length === 0) return was;
  const { status, stderr } = npm("update", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", ...names);
  if (status !== 0) throw new Error(`npm update failed:\n${stderr}`);
  return versions(readFileSync(LOCK, "utf8"));
}

let now = update();
for (;;) {
  const gained = [...advisories()].filter(([key]) => !known.has(key)).map(([, advisory]) => advisory);
  if (gained.length === 0) break;
  for (const { name, url } of gained) {
    if (held.has(name)) throw new Error(`held back and still vulnerable: ${name} (${url})`);
  }
  for (const { name, url } of gained) held.set(name, `the version it would move to has a known vulnerability, ${url}`);
  now = update();
}

// Not naming a package leaves it alone only while nothing that moved asks for another
// version of it. A package nothing needs any more may go.
for (const [name, recent] of young) {
  const gone = now.has(name) ? recent.filter((version) => !now.get(name).includes(version)) : [];
  if (gone.length) throw new Error(`${name} ${gone.join(", ")} would go back to ${now.get(name).join(", ")}`);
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
  lines.push("", "Left where they are:", "", ...[...held].sort().map(([name, reason]) => `- \`${name}\`: ${reason}`));
}
writeFileSync(process.argv[2], lines.join("\n") + "\n");
console.log(`${rows.length} changed, ${held.size} held back`);
