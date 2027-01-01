# @tylervigario/commitlint-config

[![CI](https://github.com/TylerVigario/commitlint-config/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TylerVigario/commitlint-config/actions/workflows/ci.yml?query=branch%3Amain)
[![npm version](https://img.shields.io/npm/v/%40tylervigario%2Fcommitlint-config)](https://www.npmjs.com/package/@tylervigario/commitlint-config)
[![npm downloads](https://img.shields.io/npm/dm/%40tylervigario%2Fcommitlint-config)](https://www.npmjs.com/package/@tylervigario/commitlint-config)
[![npm provenance](https://img.shields.io/badge/npm-provenance-blue)](#verifying-a-release)
[![Licence](https://img.shields.io/github/license/TylerVigario/commitlint-config)](LICENSE)

A [commitlint](https://commitlint.js.org) config that holds commit messages to the
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) specification, and
adds no style rules of its own.

- **No house style.** Capital letters, long lines and full stops all pass. The
  specification has no rule against them.
- **Your own types.** `feat` and `fix` always work. The other nine are defaults you can
  replace.
- **Types in any case.** `Feat:` and `feat:` are the same type, as the specification
  requires.
- **Reverts a changelog can read.** GitHub's `Revert "…"` titles are refused, because
  changelog tools skip them.

## Quick start

Install it with commitlint and its parser preset:

```bash
npm install --save-dev @commitlint/cli conventional-changelog-conventionalcommits @tylervigario/commitlint-config
```

Add a `.commitlintrc.json`:

```json
{
  "extends": ["@tylervigario/commitlint-config"]
}
```

Try it:

```console
$ echo "add login" | npx commitlint
⧗   --- input ---
add login
✖   type may not be empty [type-empty]
✖   subject may not be empty [subject-empty]

✖   found 2 problems, 0 warnings
```

`echo "feat: add login" | npx commitlint` prints nothing, which is a pass.

**Requirements:** commitlint 20 or later. commitlint 19 cannot read the `!` in `feat!:`
with the parser presets this config supports, so it refuses every breaking change marked
that way.

## Compared with config-conventional

[`@commitlint/config-conventional`](https://www.npmjs.com/package/@commitlint/config-conventional)
is the config most projects start from. The two agree on what a conventional commit is and
differ on the rest:

| Commit message | config-conventional | This config |
| --- | --- | --- |
| `feat: add login` | ✅ | ✅ |
| `feat: Add Login` | ❌ `subject-case` | ✅ |
| `feat: add login.` | ❌ `subject-full-stop` | ✅ |
| `Feat: add login` | ❌ `type-case`, `type-enum` | ✅ |
| a header over 100 characters | ❌ `header-max-length` | ✅ |
| a body line over 100 characters | ❌ `body-max-line-length` | ✅ |
| `Revert "feat: add login"` | ✅ unchecked | ❌ `type-empty`, `subject-empty` |
| `add login` | ❌ `type-empty`, `subject-empty` | ❌ `type-empty`, `subject-empty` |

If you want your commits to look alike as well as parse alike, config-conventional is the
better choice.

## Choosing your types

These types are accepted by default: `feat`, `fix`, `build`, `chore`, `ci`, `docs`,
`perf`, `refactor`, `revert`, `style` and `test`.

Set `type-enum-any-case` to replace all of them but `feat` and `fix`, which can't be
removed:

```json
{
  "extends": ["@tylervigario/commitlint-config"],
  "rules": {
    "type-enum-any-case": [2, "always", ["deploy", "migrate"]]
  }
}
```

This accepts `feat`, `fix`, `deploy` and `migrate`, and refuses `docs`. An empty list
accepts `feat` and `fix` alone.

A type with a hyphen, such as `hot-fix`, needs version 10.4.3 or later of
`conventional-changelog-conventionalcommits`. With an older one it is refused as
`type-empty`, even when it is on your list. Check your changelog tool before you add one:
git-cliff reads it, and cocogitto 7.0.0 does not.

commitlint's own rules work beside it. To cap the header at 72 characters, for example, add
`"header-max-length": [2, "always", 72]` to `rules`.

## Running it

### On every commit

With [Husky](https://typicode.github.io/husky/), put this in `.husky/commit-msg`:

```bash
npx --no-install commitlint --edit "$1"
```

### On pull request titles

A squash merge can make the pull request's title the commit message, so the title is what
to check. The messages git writes on a branch [pass unchecked](#what-it-checks) in a commit
hook, and none of them makes a good title. So give titles a config of their own,
`commitlint.title.json`, on top of yours:

```json
{
  "extends": ["./.commitlintrc.json"],
  "ignores": []
}
```

It keeps your types and refuses titles like `fixup! feat: add login`. In a GitHub Actions
job, after the step that installs your dependencies:

```yaml
- name: Check the pull request title
  env:
    TITLE: ${{ github.event.pull_request.title }}
  run: printf '%s\n' "$TITLE" | npx --no-install commitlint --config commitlint.title.json --verbose
```

Pass the title through `env`, as here. Written straight into `run`, a title could run
commands of its own. Add `edited` to the types of the `pull_request` trigger, so that a
changed title is checked again.

## What it checks

| Rule | Refuses |
| --- | --- |
| `type-empty` | a message with no type |
| `subject-empty` | a message with no description |
| `type-enum-any-case` | a type that isn't on your list, whatever its case |
| `header-trim` | a header that starts or ends with a space |

Messages git writes on a branch pass unchecked: its merge commits
(`Merge branch 'main' into login`), its `Revert "…"` and `Reapply "…"` messages
whose body starts with `This reverts commit <hash>` (a full SHA-1 or SHA-256 object ID
followed by a period or comma), and the commits that `--fixup` and `--squash` make.
Extra reason text, sign-offs and commit templates below that prefix are allowed. A commit
hook meets these every day. A sentence that only starts like a merge, such as
`Merge branch handling into one job`, is checked like any other.

commitlint ignores more by default. This config checks the rest: bare `Revert "…"` and
`Reapply "…"` titles, the merge messages a forge writes, and a bare version number. GitHub's
revert button titles its pull request `Revert "feat: add login"`. Squashed under that
title, it becomes a commit that git-cliff and cocogitto both skip, and the changelog goes
on listing the feature that was removed. Write `revert: feat: add login` instead. To get
commitlint's whole list back, set `defaultIgnores` to `true`.

## Why it works this way

**Why only two fixed types?** The specification gives a meaning to `feat` and `fix`, and
says of the rest only that other types may be used. The familiar eleven come from the
preset conventional-changelog ships, not from the specification. Any limit past the two is
your project's decision, so the list is yours to change.

**Why not commitlint's `type-enum`?** It compares the type exactly, with no option for
case. The specification says the parts of a commit
["MUST NOT be treated as case-sensitive"](https://www.conventionalcommits.org/en/v1.0.0/#specification),
except `BREAKING CHANGE`. `type-enum-any-case` does the same job and ignores case.

**Why no style rules?** Another linter reading the same history may have no equivalent for
them, and then a commit passes in one repository and fails in the next.

[`index.mjs`](index.mjs) is the whole config, with the reasoning beside each part.

## Troubleshooting

**`Cannot find module "@tylervigario/conventional-changelog-lint-config"`**<br>
The package isn't installed. `"extends": ["@tylervigario"]` is a working short form of this
package's name, and when nothing is installed under it, commitlint reports the last name it
tried. Run `npm install`. The full name gives a clearer error.

**`Cannot find module "conventional-changelog-conventionalcommits"`**<br>
Either the parser preset isn't installed, or this package was installed from a folder with
`npm link` or `npm install ../commitlint-config`. A folder install is a link, so commitlint
looks for the preset beside the original.
[Install the packed tarball](CONTRIBUTING.md#trying-a-change-in-another-project) instead.

**`feat!:` is refused with `type-empty`**<br>
commitlint is older than version 20.

## Verifying a release

Every version is published to npm by this repository's
[Release workflow](.github/workflows/release.yml), with provenance. In a project that uses
it, npm can check the signatures and provenance of everything installed:

```console
$ npm audit signatures
audited 72 packages in 1s

72 packages have verified registry signatures

19 packages have verified attestations
```

The numbers are your project's own. A package that fails is named, and the command exits
with an error.

The [GitHub release](https://github.com/TylerVigario/commitlint-config/releases) carries
the same tarball. To check a copy you downloaded from there:

```bash
gh attestation verify tylervigario-commitlint-config-<version>.tgz \
  --repo TylerVigario/commitlint-config \
  --signer-workflow TylerVigario/commitlint-config/.github/workflows/release.yml \
  --source-ref refs/heads/main

gh release verify v<version> --repo TylerVigario/commitlint-config
```

The first checks that the tarball was built by that workflow on `main`. In a terminal, a
pass prints `✓ Verification succeeded!`; in a script it prints nothing and exits 0. The
second checks the release itself, its tag, its commit and its files, and a pass prints
`✓ Release v<version> verified!`.

## Versions

Versions follow [Semantic Versioning](https://semver.org). Until 1.0, a breaking change
raises the minor version. Each release is in the [changelog](CHANGELOG.md), and a published
tag is never moved or deleted.

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers what
the package will take and how to run its tests. Report a security problem through
[SECURITY.md](SECURITY.md) instead of an issue.

## Licence

Copyright © 2026 Tyler Vigario.

Free software under the [GNU Affero General Public License](LICENSE), version 3
or (at your option) any later version.
