# Contributing

Thanks for the interest. A few things up front:

- This is a small project with one maintainer. Bug reports get faster attention
  than proposals to enforce more.
- It is [AGPL-3.0-or-later](LICENSE). By submitting a contribution you agree to
  license it under the same terms — no CLA, no copyright assignment.
- There is no chat. The conversation lives in issues and pull requests.

## What it will and will not take

The package enforces what the Conventional Commits specification fixes and
nothing else: `feat` and `fix` as a floor, a type set a consumer may replace,
types matched in any case. A rule about how a commit *looks* — its case, its
length, its punctuation — is style. The specification says nothing about it, and
another linter reading the same history may have no rule to match. Proposals of
that kind are declined, and the README says why.

## Reporting a bug

Open an [issue](https://github.com/TylerVigario/commitlint-config/issues/new/choose)
with the exact commit message, what you expected, what commitlint said, and the
versions involved. A security problem goes through [SECURITY.md](SECURITY.md)
instead.

## Getting it running

```bash
git clone https://github.com/TylerVigario/commitlint-config.git
cd commitlint-config
npm run setup
npm test
```

Use the Node version in [`.nvmrc`](.nvmrc), which is what CI runs.

`npm run setup` installs the dependencies, with their install scripts off, and turns on
two git hooks from [`.github/hooks`](.github/hooks). One holds each commit message to this
package's own config. The other runs the tests and compares the workflows with
`actions.lock` before a push, which takes about half a minute. They save a round trip and
are not a gate: CI runs the same checks, and `--no-verify` skips a hook once.

`npm test` runs three suites. `Config behaves` asserts every clause of
`index.mjs`'s contract against a config on disk. `Consumer install resolves` packs
the package, installs the tarball into a scratch project and lints through it,
because `exports`, `main` and the peer dependency are only reached that way. CI
runs both on Linux and on Windows. The third tests the weekly lockfile update, and the
Lockfile workflow runs it, on Linux only.

## Trying a change in another project

Install the packed tarball, not the folder:

```bash
npm pack
cd ../your-project
npm install --save-dev ../commitlint-config/tylervigario-commitlint-config-<version>.tgz
```

`npm install ../commitlint-config` and `npm link` make a symlink to this checkout.
commitlint resolves what a config needs from the config's real folder, so it looks for
the parser preset here and not in your project, and without a `node_modules` here every
message fails with `Cannot find module "conventional-changelog-conventionalcommits"`.
The preset is a peer dependency for the same reason: a normal install puts this package
inside the project's own `node_modules`, where the project's copy is found.

## Shaping a change

- **A pull request title is a Conventional Commit.** It is checked, and under
  squash merging it becomes the commit on `main` — and the changelog line, and
  the version bump.
- **A change to what is enforced comes with the test that states it.** Each
  clause of the contract in `index.mjs` has an assertion in
  `test/config-behaves.test.mjs`; a new clause without one can be rewritten later
  without anything noticing.
- **A known vulnerability stops every pull request**, whatever its severity and whoever
  brought it in. `Dependencies audit` names it. Update that package with
  `npm update <package>`, or set the advisory aside in [`audit-ci.jsonc`](audit-ci.jsonc)
  with the reason it is not reached here and a date at most three months out. Name the
  package: a bare `npm update` takes anything younger than the week's wait back to an
  older version, a security fix included.
- **Every workflow is recorded in `.github/workflows/actions.lock`**, which holds
  the commit each action resolves to. A workflow added or changed is locked in the
  same commit, with GitHub's `gh actions-lock` extension, and actions are named by
  their release tag, as the tool writes them. The repository refuses to start a
  workflow the lockfile does not record, and the `Lockfile verifies` check names
  what is missing.
- **A dependency's new version waits a week.** `.npmrc` sets
  `min-release-age=7`, so npm installs nothing published more recently, and
  Dependabot proposes nothing younger either (a major waits two weeks). Security
  updates are not held by Dependabot; a version needed sooner is named in
  `min-release-age-exclude` for that one install. No dependency runs an install
  script, and every install here runs with scripts off.
- **The lockfile moves every week.** The Lockfile workflow proposes one pull request
  that takes every package as far as its range and the wait allow.
- **Releases are not made by pull request.** The Release workflow records the
  version and tags it; see the header of
  [`release.yml`](.github/workflows/release.yml).
