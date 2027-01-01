// The package, installed the way a consumer installs it.
//
// Everything the other suite asserts is reached through a path on disk. That skips
// the packaging surface — `exports`, `main`, the peer dependency, and how commitlint
// resolves a scoped name. Those cannot fail against a path and cannot be caught by
// reading; they appear only through a real install, and they break every consumer at
// once when they do.
//
// What it does NOT cover is recorded at the pack step below, rather than left to be
// assumed from the file's title.
//
// So: `npm pack` this repository, install the tarball into a scratch project
// exactly as the README instructs, and lint through it. A second project gets the
// package and nothing else, which is the only place its peer dependency can be seen.
//
// Both `extends` forms are asserted. The shorthand is the one a consumer is more
// likely to reach for AND the one whose failure mode reads wrong — a missing
// package reports `@tylervigario/conventional-changelog-lint-config`, the last candidate
// commitlint tries, which names something that has never existed. The README
// documents that; this is what keeps the documentation true.
//
// Each case lints a conforming AND a non-conforming message. Accepting `feat:` on
// its own proves nothing: commitlint accepts it with no config loaded at all, so a
// silently-unresolved extends would pass. `WIBBLE:` is the discriminator — it can
// only be rejected by `type-enum-any-case`, which exists nowhere else.

import { execFileSync, execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

const REPO = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "clc-consumer-"));
// Beside each other, never one inside the other: a module missing from an inner
// project would be found in the outer one.
const APP = join(work, "app");
const ALONE = join(work, "alone");
after(() => rmSync(work, { recursive: true, force: true }));

// npm ships as npm.cmd on Windows, execFileSync does not go through a shell, and
// since the fix for CVE-2024-27980 Node refuses to spawn a .cmd without one. So the
// suffix alone is not enough — shell: true has to come with it.
const WIN = process.platform === "win32";
const NPM = WIN ? "npm.cmd" : "npm";

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: "pipe", encoding: "utf8", shell: WIN });

// The scratch project installs what every other install here does: the versions
// package-lock.json holds, with no package's install script run. It sits outside this
// repository, so the lockfile does not reach it, and every version in it is handed over
// as an override. npm only warns about an unreviewed install script for now, so scripts
// are switched off rather than left to the allowlist.
//
// No --min-release-age: the wait is for choosing a version, and the lockfile has chosen.
// A security update is taken into it without the wait, and with the flag here this suite
// refused that update until it was a week old.
const installed = (dir) =>
  Object.entries(JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")).packages)
    .filter(([path]) => path.startsWith("node_modules/"));
const LOCKED = new Map(installed(REPO).map(([path, { version }]) => [path, version]));

/** The lockfile's versions as npm overrides: a copy nested under a package stays nested. */
function overrides() {
  const all = {};
  for (const [path, version] of LOCKED) {
    let at = all;
    for (const name of path.split("node_modules/").slice(1)) at = at[name.replace(/\/$/, "")] ??= {};
    at["."] = version;
  }
  return all;
}

before(() => {
  // Pack the repository as published, and as the release packs it: with scripts off.
  //
  // Note for anyone tightening this later: `files` is NOT what keeps index.mjs in
  // the tarball. npm always includes the target of `main`/`exports`, plus
  // package.json, README and LICENSE, whatever `files` says — verified by packing
  // with `files: ["README.md"]` and finding index.mjs in the archive regardless.
  // So this suite does not detect a wrong `files` list, and saying otherwise would
  // be a claim nothing here checks.
  run(NPM, ["pack", "--ignore-scripts", "--pack-destination", work], REPO);
  const tarball = readdirSync(work).find((f) => f.endsWith(".tgz"));
  assert.ok(tarball, "npm pack produced no tarball");

  const project = (dir, devDependencies) => {
    mkdirSync(dir);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "scratch-consumer",
        private: true,
        type: "module",
        devDependencies,
        // An override sets the version of a package the tree already holds and adds
        // none, so the preset is held at the locked version without being brought in.
        overrides: overrides(),
      }),
    );
    run(NPM, ["install", "--no-audit", "--no-fund", "--ignore-scripts", `../${tarball}`], dir);
  };
  // The preset is named in neither. npm installs peerDependencies, and that is what
  // brings it to ALONE. In APP it would come anyway: @commitlint/cli depends on
  // config-conventional, which depends on the same preset.
  project(APP, { "@commitlint/cli": LOCKED.get("node_modules/@commitlint/cli") });
  project(ALONE, {});
}, { timeout: 180_000 });

// What lets the installs above go without the wait: nothing in them was npm's choice.
it("installs the versions package-lock.json holds, and no others", () => {
  const unlocked = [APP, ALONE].flatMap(installed)
    .filter(([path]) => path !== "node_modules/@tylervigario/commitlint-config")
    .filter(([path, { version }]) => LOCKED.get(path) !== version)
    .map(([path, { version }]) => `${path}@${version}, locked ${LOCKED.get(path)}`);
  assert.deepEqual(unlocked, []);
});

function lint(message, extendsName, project = APP) {
  writeFileSync(join(project, ".commitlintrc.json"), JSON.stringify({ extends: [extendsName] }));
  // The installed package's own bin entry, resolved FROM the scratch project, run
  // with this node. No .bin shim, so no platform branch and no .cmd spawn problem.
  const req = createRequire(join(APP, "package.json"));
  const pkg = req.resolve("@commitlint/cli/package.json");
  const cli = resolve(pkg, "..", req(pkg).bin.commitlint);
  return new Promise((done) => {
    const p = execFile(process.execPath, [cli], { cwd: project }, (err) => done(err ? err.code ?? 1 : 0));
    p.stdin.end(message);
  });
}

for (const name of ["@tylervigario/commitlint-config", "@tylervigario"]) {
  describe(`extends: ["${name}"]`, () => {
    it("resolves and accepts a conforming subject", async () => {
      assert.equal(await lint("feat: a conforming subject", name), 0);
    });

    // The discriminator. Rejecting this can only come from this package's rule, so
    // it proves the config was actually loaded rather than silently skipped.
    it("rejects an unknown type, which proves the config loaded", async () => {
      assert.notEqual(await lint("WIBBLE: unknown, and uppercase", name), 0);
    });

    // Item 15 through a real install: an uppercase known type must survive, which
    // the built-in type-enum would reject. Together with the case above this pins
    // both halves — the rule is present, and it is this package's rule.
    it("accepts a known type in any case", async () => {
      assert.equal(await lint("FEAT: shouted but known", name), 0);
    });

    it("parses the breaking marker", async () => {
      assert.equal(await lint("feat!: a breaking change", name), 0);
    });

    // The peer declaration's own assertion. Drop it from package.json and the preset
    // never reaches this project: commitlint, run from the other one, stops at
    // `Cannot find module` whatever the message.
    it("brings its parser preset by itself", async () => {
      assert.equal(await lint("feat!: a breaking change", name, ALONE), 0);
    });
  });
}
