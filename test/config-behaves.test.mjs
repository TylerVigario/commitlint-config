// What this config promises, asserted against the config itself.
//
// The package defines what a conforming commit is for every repository that
// consumes it, so the thing worth testing is not that it loads — it is that each
// clause of the contract in index.mjs still holds. A rule can be rewritten and
// still parse.
//
// Driven through the CLI rather than the programmatic API on purpose: a consumer
// runs `commitlint`, and the CLI is what resolves `extends`, loads the parser
// preset and registers the plugin. Testing the exported object directly would skip
// every one of those and pass while a consumer failed.
//
// The generated configs use an ABSOLUTE path in `extends`. commitlint resolves a
// relative `extends` from the config FILE's directory, so `./index.mjs` written
// into a temp directory silently resolves to nothing — measured, since it is the
// same trap the repository's own .commitlintrc.mjs comment describes.

import { execFile, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";

const INDEX = resolve(import.meta.dirname, "..", "index.mjs");
// The package's own bin entry, run with this node — NOT the .bin shim.
//
// A shim is platform-specific (commitlint vs commitlint.cmd), and since the fix
// for CVE-2024-27980 Node refuses to spawn a .cmd without shell: true, so the
// obvious `join(".bin", "commitlint.cmd")` does not work on Windows either. Asking
// the package where its entry point is sidesteps both: one path, one interpreter,
// no branch.
const req = createRequire(import.meta.url);
const CLI = resolve(
  req.resolve("@commitlint/cli/package.json"),
  "..",
  req("@commitlint/cli/package.json").bin.commitlint,
);
const work = mkdtempSync(join(tmpdir(), "clc-behaves-"));
after(() => rmSync(work, { recursive: true, force: true }));

let n = 0;

/** Write `config` into the work directory under a name of its own. */
function write(config) {
  const name = `c${n++}.json`;
  writeFileSync(join(work, name), JSON.stringify(config));
  return name;
}

/** Run commitlint over `message` with `rules` layered on top of this package. */
const lint = (message, rules = {}) => lintWith(join(work, write({ extends: [INDEX], rules })), message);

/** Run commitlint over `message` with the config file `cfg`, for its exit code. */
const lintWith = async (cfg, message) => (await run(cfg, message)).code;

/** The same run, with what it printed. commitlint adds colour on a CI runner; that goes. */
function run(cfg, message) {
  return new Promise((done) => {
    const p = execFile(process.execPath, [CLI, "--config", cfg], (err, stdout, stderr) =>
      done({ code: err ? err.code ?? 1 : 0, stdout: stripVTControlCharacters(stdout), stderr }));
    p.stdin.end(message);
  });
}

const accepts = async (m, rules) =>
  assert.equal(await lint(m, rules), 0, `should have been accepted: ${JSON.stringify(m)}`);
const rejects = async (m, rules) =>
  assert.notEqual(await lint(m, rules), 0, `should have been rejected: ${JSON.stringify(m)}`);

describe("the floor", () => {
  // REQUIRED in index.mjs. These two are the only types the specification gives
  // behaviour to, so they are the only strings anything downstream reads.
  it("accepts feat and fix", async () => {
    await accepts("feat: a feature");
    await accepts("fix: a bug fix");
  });

  // The floor is enforced inside the rule rather than by convention, which is the
  // whole reason type-enum-any-case exists instead of a plain enum. A consumer
  // handing it an empty list is asking for "the floor and nothing else", not for
  // a config that rejects everything.
  it("survives a consumer replacing the entire starter set", async () => {
    const only = { "type-enum-any-case": [2, "always", []] };
    await accepts("feat: still here", only);
    await accepts("fix: still here", only);
    await rejects("docs: gone with the starter", only);
  });

  // `when: "never"` inverts the assertion for the listed types, as it does for the
  // built-in type-enum. Forbidding feat is not on offer.
  it("survives a consumer trying to forbid it", async () => {
    const never = { "type-enum-any-case": [2, "never", ["feat", "fix", "docs"]] };
    await accepts("feat: not forbiddable", never);
    await accepts("fix: not forbiddable", never);
    await rejects("docs: genuinely forbidden", never);
  });
});

describe("the starter", () => {
  // The reference implementation's remaining nine, offered as a default.
  it("accepts the nine by default", async () => {
    for (const t of ["build", "chore", "ci", "docs", "style", "refactor", "perf", "test", "revert"]) {
      await accepts(`${t}: a change`);
    }
  });

  it("rejects a type nobody listed", async () => {
    await rejects("wibble: invented");
  });

  // The list is the consumer's, which is how it adds a type its domain needs.
  it("lets a consumer add a type without losing the floor", async () => {
    const extra = { "type-enum-any-case": [2, "always", ["deploy", "migrate"]] };
    await accepts("deploy: to production", extra);
    await accepts("feat: floor intact", extra);
    await rejects("docs: replaced, not extended", extra);
  });

  // The parser preset's to read, not this config's: before 10.4.3 its header
  // pattern stopped at the hyphen, and a listed `hot-fix` was refused as having no
  // type at all. package.json's devDependency starts there for this case.
  it("lets a consumer add a type with a hyphen", async () => {
    const extra = { "type-enum-any-case": [2, "always", ["hot-fix"]] };
    await accepts("hot-fix: stop the leak", extra);
    await accepts("Hot-Fix(api)!: any case, scoped and breaking", extra);
    await rejects("feat-x: a hyphen does not get past the list", extra);
    await rejects("hot-fix: not listed");
  });
});

// The exit code can't tell these apart: a crash refuses the commit too. What a person
// needs is the rule's name and what was wrong with the setting.
describe("a type list that is not a list", () => {
  for (const value of ["deploy", { types: ["deploy"] }, null]) {
    for (const when of ["always", "never"]) {
      it(`names the setting: ${when}, ${JSON.stringify(value)}`, async () => {
        const rules = { "type-enum-any-case": [2, when, value] };
        const { code, stdout, stderr } = await run(join(work, write({ extends: [INDEX], rules })), "feat: x");
        assert.equal(code, 1);
        assert.ok(stdout.includes(`got ${JSON.stringify(value)} [type-enum-any-case]`), stdout + stderr);
        assert.equal(stderr, "");
      });
    }
  }
});

describe("specification item 15 — the type is not case-sensitive", () => {
  // "The units of information that make up Conventional Commits MUST NOT be
  // treated as case-sensitive by implementors, with the exception of BREAKING
  // CHANGE which MUST be uppercase."
  //
  // This is the clause commitlint's built-in type-enum violates — an exact match
  // against a lowercase array with no case option — and the entire reason this
  // package replaces the rule rather than configuring it.
  it("accepts a type in any case", async () => {
    await accepts("Feat: capitalised");
    await accepts("FIX: shouted");
    await accepts("DoCs: alternating");
  });

  it("still rejects an unknown type in any case", async () => {
    await rejects("WIBBLE: shouted and unknown");
  });
});

describe("the parser preset", () => {
  // Without conventional-changelog-conventionalcommits, `!` is not parsed, and a
  // breaking `fix!:` is refused as having no type and no subject.
  // These cases fail loudly if the preset is ever dropped from index.mjs.
  it("parses the breaking-change marker", async () => {
    await accepts("feat!: a breaking feature");
    await accepts("fix!: a breaking fix");
  });

  it("parses a scope alongside the marker", async () => {
    await accepts("feat(parser): scoped");
    await accepts("feat(parser)!: scoped and breaking");
  });
});

describe("what decides whether a message parses at all", () => {
  it("requires a type", async () => {
    await rejects("no type at all");
  });

  it("requires a subject", async () => {
    await rejects("feat:");
    await rejects("feat: ");
  });

  // header-trim is about whitespace at the ENDS of the header, not spacing inside
  // it. Measured, after this test was first written asserting the wrong thing:
  //
  //   " feat: x"    rejected  [type-empty] [subject-empty] [header-trim]
  //   "feat: x "    rejected  [header-trim]
  //   "feat:  x"    ACCEPTED  — internal spacing is not its business
  //
  // The leading-space case trips three rules at once because a leading space stops
  // the header parsing as a conventional commit at all, so type and subject come
  // back empty too. Both ends are asserted because only the trailing one isolates
  // header-trim.
  it("rejects whitespace at either end of the header", async () => {
    await rejects(" feat: leading space");
    await rejects("feat: trailing space ");
  });

  it("does not police spacing inside the header", async () => {
    await accepts("feat:  two spaces after the colon");
  });
});

describe("what passes unchecked", () => {
  // commitlint's default list passes these without running a rule. A revert's
  // pull request is titled this way by GitHub's own button, and squashed under
  // that title it reaches the default branch where no changelog tool can read it.
  it("checks what commitlint would wave through", async () => {
    await rejects('Revert "feat: add login"');
    await rejects('Reapply "feat: add login"');
    await rejects("Merge pull request #1 from someone/branch");
    await rejects("Merged PR 12: a change");
    await rejects("Automatic merge of a change");
    await rejects("1.2.3");
    await accepts("revert: feat: add login");
  });

  it("lets through git's own revert message but not a bare revert title", async () => {
    for (const title of ['Revert "feat: add login"', 'Reapply "feat: add login"']) {
      await rejects(title);
      await rejects(`${title}\n\nThis reverts commit abc.`);
      await rejects(`${title}\n\nThis reverts commit ${"a".repeat(41)}.`);
      await rejects(`${title}\n\nThis reverts commit ${"a".repeat(40)}`);
    }
    const message = `Revert "feat: add login"\n\nThis reverts commit ${"a".repeat(40)}.\n`;
    await accepts(message);
    await accepts(message.replaceAll("\n", "\r\n"));
    await accepts(message + "\n# Conflicts:\n#\tlogin.js\n");
  });

  it("accepts Reapply and full SHA-256 object IDs", async () => {
    const message = `Reapply "feat: add login"\n\nThis reverts commit ${"a".repeat(64)}.\n`;
    await accepts(message);
    await accepts(message.replaceAll("\n", "\r\n"));
    await accepts(message.replace("Reapply", "Revert"));
  });

  it("accepts a merge revert's two-part body", async () => {
    await accepts(`Revert "Merge branch 'login'"\n\nThis reverts commit ${"a".repeat(40)}, reversing
changes made to ${"b".repeat(40)}.\n`);
  });

  it("accepts reason text and sign-off after a generated revert", async () => {
    const message = `Revert "feat: add login"\n\nThis reverts commit ${"a".repeat(40)}.\n`;
    await accepts(message + "\nReason: Login is not ready.\n");
    await accepts(message + "\nSigned-off-by: Test <test@example.invalid>\n");
  });

  // These lines are still present when commit-msg sees the message, even
  // though Git strips the verbose diff and comments from the final commit.
  it("accepts raw verbose and non-default comment templates", async () => {
    const message = `Revert "feat: add login"\n\nThis reverts commit ${"a".repeat(40)}.\n`;
    await accepts(message + "\n; Please enter the commit message.\n; Changes to be committed:\n;\tdeleted: login.txt\n");
    await accepts(message + "\n# ------------------------ >8 ------------------------\ndiff --git a/login.txt b/login.txt\n--- a/login.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-login\n");
  });

  it("accepts messages generated by git revert, reapply and merge revert", async () => {
    const repo = mkdtempSync(join(work, "git-revert-"));
    const hooks = mkdtempSync(join(work, "git-hooks-"));
    // Run from a git hook, git's own variables name the repository being pushed, and
    // they win over cwd: these commits would land there.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
    const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
      "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${hooks}`, ...args], { cwd: repo, encoding: "utf8", env });
    git("init", "-q", "-b", "main");
    git("commit", "--allow-empty", "-m", "chore: initialize");
    writeFileSync(join(repo, "login.txt"), "login\n");
    git("add", "login.txt");
    git("commit", "-m", "feat: add login");
    git("revert", "--no-edit", "-s", "HEAD");
    const reverted = git("log", "-1", "--format=%B");
    assert.match(reverted, /^Revert "/);
    assert.match(reverted, /Signed-off-by: Test <test@example.invalid>/);
    await accepts(reverted);
    git("revert", "--no-edit", "HEAD");
    const reapplied = git("log", "-1", "--format=%B");
    // Older Git versions generate a nested Revert instead.
    assert.match(reapplied, /^(Reapply|Revert) "/);
    await accepts(reapplied);
    git("switch", "-c", "feature");
    writeFileSync(join(repo, "feature.txt"), "feature\n");
    git("add", "feature.txt");
    git("commit", "-m", "feat: add feature");
    git("switch", "main");
    git("merge", "--no-ff", "-m", "Merge branch 'feature'", "feature");
    git("revert", "--no-edit", "-m", "1", "HEAD");
    const revertedMerge = git("log", "-1", "--format=%B");
    assert.match(revertedMerge, /This reverts commit [0-9a-f]+, reversing/);
    await accepts(revertedMerge);
  });

  // What git writes on a branch, which a commit-msg hook meets every day and
  // which never reaches the default branch under squash merging.
  it("lets through what git writes on a branch", async () => {
    await accepts("Merge branch 'main' into feat-x");
    await accepts("Merge remote-tracking branch 'origin/main' into feat-x");
    await accepts("Merge tag 'v1.0.0'");
    await accepts("Merge commit '339a2b3f941f205088168d1995fe0ead3309ce53'");
    await accepts("Merge branches 'a', 'b' and 'c' into feat-x");
    await accepts("Merge remote-tracking branches 'origin/a' and 'origin/b' into feat-x");
    await accepts("Merge tags 'v1.0.0' and 'v1.1.0' into feat-x");
    await accepts("Merge HEAD, branch 'a' of https://example.com/someone/project into feat-x");
    await accepts("Merge https://example.com/someone/project into feat-x");
    await accepts("Merge git@example.com:someone/project into feat-x");
    await accepts("Merge ../project into feat-x");
    await accepts("fixup! add login");
    await accepts("squash! add login");
    await accepts("amend! add login");
  });

  // Git quotes the name of what it merged. Without the quote it is somebody's
  // sentence, and as a title it would land where no changelog tool can read it.
  it("checks a sentence that only starts like a merge", async () => {
    await rejects("Merge branch handling into the release job");
    await rejects("Merge branches of the parser into one");
    await rejects("Merge remote-tracking branch setup into the README");
    await rejects("Merge tag parsing into cliff.toml");
    await rejects("Merge commit message checks into one rule");
    await accepts("refactor: merge commit message checks into one rule");
  });
});

// What reaches the default branch is a title, never what git writes on a branch. So
// a title is checked by a second config on top of the first, its `ignores` emptied:
// commitlint replaces the list rather than adding to it, and these hold it to that.
describe("a title, which gets none of git's exceptions", () => {
  const FROM_GIT = [
    "Merge branch 'dev' into main",
    "fixup! feat: add login",
    `Revert "feat: add login"\n\nThis reverts commit ${"a".repeat(40)}.\n`,
  ];

  // The README's recipe: a file beside the project's own config, extending it.
  it("is checked in full by the README's second file, with the project's types", async () => {
    const own = write({ extends: [INDEX], rules: { "type-enum-any-case": [2, "always", ["deploy"]] } });
    const title = join(work, write({ extends: [`./${own}`], ignores: [] }));
    for (const message of FROM_GIT) {
      assert.equal(await lintWith(join(work, own), message), 0, `a hook should pass: ${message}`);
      assert.notEqual(await lintWith(title, message), 0, `a title should not: ${message}`);
    }
    assert.equal(await lintWith(title, "deploy: to production"), 0);
    assert.notEqual(await lintWith(title, "docs: not on the project's list"), 0);
  });

  it("is checked in full here, by commitlint.title.mjs", async () => {
    const title = resolve(INDEX, "..", "commitlint.title.mjs");
    for (const message of FROM_GIT) assert.notEqual(await lintWith(title, message), 0, message);
    assert.equal(await lintWith(title, "feat: a title"), 0);
  });
});

describe("what this config deliberately does NOT enforce", () => {
  // Style, by the argument in index.mjs: the specification says nothing about any
  // of it, and another linter may have no rule to match. These assertions exist so
  // that re-adding config-conventional fails a test rather than silently tightening
  // every consumer.
  it("does not impose a case on the subject", async () => {
    await accepts("feat: Capitalised subject");
    await accepts("feat: UPPER CASE SUBJECT");
  });

  it("does not impose a length limit", async () => {
    await accepts(`feat: ${"a".repeat(200)}`);
  });

  it("does not forbid a trailing full stop", async () => {
    await accepts("feat: ends with a full stop.");
  });
});
