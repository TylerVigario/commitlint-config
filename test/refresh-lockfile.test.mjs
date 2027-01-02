// The weekly lockfile refresh, run against a registry of this suite's own.
//
// What it does turns on how old a version is, so against npm's registry a case would
// change meaning within the week. The packages here are made up and dated from now, and
// npm itself is the real one: how it applies the wait is half of what is tested.
//
// Linux only, as the workflow that runs the script is.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

const SCRIPT = resolve(import.meta.dirname, "..", ".github", "refresh-lockfile.mjs");
const work = mkdtempSync(join(tmpdir(), "clc-refresh-"));
after(() => rmSync(work, { recursive: true, force: true }));

// Each version's age in days, and what it depends on.
const PACKAGES = {
  settled: { "1.0.0": [90], "1.1.0": [30], "1.2.0": [1] },
  // package.json asks for 1.1.0 or later, and nothing that old has served the wait.
  urgent: { "1.0.0": [90], "1.1.0": [2], "1.2.0": [1] },
  // One young version that needs another, both below a package that is old.
  parent: { "1.0.0": [90, { child: "^1.0.0" }] },
  child: { "1.0.0": [90, { "@scope/grandchild": "^1.0.0" }], "1.0.1": [3, { "@scope/grandchild": "^1.0.1" }] },
  "@scope/grandchild": { "1.0.0": [90], "1.0.1": [3] },
  // Its next version wants the old one of a package that may be locked at a young one.
  backward: { "1.0.0": [90, { urgent: "^1.0.0" }], "1.1.0": [30, { urgent: "1.0.0" }] },
  risky: { "1.0.0": [90], "1.1.0": [30] },
};
const ADVISORIES = {
  risky: [{ id: 1, url: "https://example.invalid/advisory", title: "Made up", severity: "high", vulnerable_versions: "1.1.0" }],
};

let registry;
const server = createServer((request, response) => {
  const name = decodeURIComponent(request.url.slice(1));
  const versions = PACKAGES[name];
  const body = request.url.includes("/security/advisories/bulk") ? ADVISORIES : versions && packument(name, versions);
  request.resume();
  response.writeHead(body ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(body ?? {}));
});
before(async () => {
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  registry = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

const dist = (name, version) => ({
  tarball: `${registry}${name}/-/${name}-${version}.tgz`,
  integrity: `sha512-${createHash("sha512").update(`${name}@${version}`).digest("base64")}`,
});

function packument(name, versions) {
  const entries = Object.entries(versions);
  return {
    name,
    "dist-tags": { latest: entries.at(-1)[0] },
    versions: Object.fromEntries(entries.map(([version, [, dependencies = {}]]) =>
      [version, { name, version, dependencies, dist: dist(name, version) }])),
    time: Object.fromEntries(entries.map(([version, [days]]) =>
      [version, new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()])),
  };
}

/** Run the script in a project with these dependencies, locked at these versions. */
async function refresh(dependencies, locked, { npmrc = "min-release-age=7\n", from = registry } = {}) {
  const project = mkdtempSync(join(work, "project-"));
  const lockfile = join(project, "package-lock.json");
  const root = { name: "project", version: "1.0.0", dependencies };
  const packages = Object.fromEntries(Object.entries(locked).map(([name, version]) => {
    const { tarball: resolved, integrity } = dist(name, version);
    return [`node_modules/${name}`, { version, resolved, integrity, dependencies: PACKAGES[name][version][1] }];
  }));
  writeFileSync(join(project, "package.json"), JSON.stringify(root));
  writeFileSync(lockfile, JSON.stringify({ ...root, lockfileVersion: 3, requires: true, packages: { "": root, ...packages } }));
  writeFileSync(join(project, ".npmrc"), `registry=${from}\nfetch-retries=0\n${npmrc}`);

  // npm hands its settings to what it runs as variables, which would outrank .npmrc.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));
  Object.assign(env, { npm_config_cache: join(work, "cache"), npm_config_userconfig: join(work, "none") });

  const start = readFileSync(lockfile, "utf8");
  const { code, stderr } = await new Promise((done) => {
    execFile(process.execPath, [SCRIPT, "body.md"], { cwd: project, env }, (error, stdout, stderr) =>
      done({ code: error?.code ?? 0, stderr }));
  });
  const text = readFileSync(lockfile, "utf8");
  return {
    code,
    stderr,
    untouched: text === start,
    versions: Object.fromEntries(Object.entries(JSON.parse(text).packages)
      .filter(([path]) => path).map(([path, { version }]) => [path.replace("node_modules/", ""), version])),
    body: code === 0 ? readFileSync(join(project, "body.md"), "utf8") : "",
  };
}

describe("the lockfile refresh", { skip: process.platform === "win32" && "its workflow runs on Linux" }, () => {
  it("moves a package to the newest version that has served the wait", async () => {
    const { code, stderr, versions, body } = await refresh({ settled: "^1.0.0" }, { settled: "1.0.0" });
    assert.equal(code, 0, stderr);
    assert.deepEqual(versions, { settled: "1.1.0" });
    assert.match(body, /\| `settled` \| 1\.0\.0 \| 1\.1\.0 \|/);
  });

  it("leaves a young version package.json asks for, and moves the rest", async () => {
    const { code, stderr, versions, body } = await refresh(
      { settled: "^1.0.0", urgent: "^1.1.0" },
      { settled: "1.0.0", urgent: "1.1.0" },
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(versions, { settled: "1.1.0", urgent: "1.1.0" });
    assert.match(body, /- `urgent`: 1\.1\.0 is younger than the wait/);
  });

  it("leaves two young versions where one needs the other", async () => {
    const { code, stderr, versions } = await refresh(
      { settled: "^1.0.0", parent: "^1.0.0" },
      { settled: "1.0.0", parent: "1.0.0", child: "1.0.1", "@scope/grandchild": "1.0.1" },
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(versions, { settled: "1.1.0", parent: "1.0.0", child: "1.0.1", "@scope/grandchild": "1.0.1" });
  });

  it("leaves a lockfile of nothing but young versions as it is", async () => {
    const { code, stderr, untouched } = await refresh({ urgent: "^1.0.0" }, { urgent: "1.1.0" });
    assert.equal(code, 0, stderr);
    assert.ok(untouched);
  });

  it("stops where another package's update would take a young version back", async () => {
    const { code, stderr } = await refresh({ backward: "^1.0.0" }, { backward: "1.0.0", urgent: "1.1.0" });
    assert.notEqual(code, 0);
    assert.match(stderr, /urgent 1\.1\.0 would go back to 1\.0\.0/);
  });

  it("leaves a package that would move to a vulnerable version", async () => {
    const { code, stderr, versions, body } = await refresh(
      { settled: "^1.0.0", risky: "^1.0.0" },
      { settled: "1.0.0", risky: "1.0.0" },
    );
    assert.equal(code, 0, stderr);
    assert.deepEqual(versions, { settled: "1.1.0", risky: "1.0.0" });
    assert.match(body, /- `risky`: .*https:\/\/example\.invalid\/advisory/);
  });

  it("stops, and leaves the lockfile alone, without a wait or a registry", async () => {
    const unset = await refresh({ settled: "^1.0.0" }, { settled: "1.0.0" }, { npmrc: "" });
    assert.notEqual(unset.code, 0);
    assert.match(unset.stderr, /no min-release-age/);
    assert.ok(unset.untouched);

    const unreachable = await refresh({ settled: "^1.0.0" }, { settled: "1.0.0" }, { from: "http://127.0.0.1:9/" });
    assert.notEqual(unreachable.code, 0);
    assert.ok(unreachable.untouched);
  });
});
