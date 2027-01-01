// Conventional Commits — the specification, not a house style built on top of it.
//
// WHAT THE SPECIFICATION ACTUALLY FIXES. It defines behaviour for two types:
// `feat` MUST be used when a commit adds a feature, `fix` when it is a bug fix,
// with `!` marking either as breaking. Of everything else it says only that other
// types MAY be used. It enumerates nothing, and its own FAQ states that the
// flexibility "allows your team to come up with their own types and change those
// types over time."
//
// The familiar eleven are nobody's standard. They are not Angular's -- Angular
// publishes eight (build, ci, docs, feat, fix, perf, refactor, test) with no
// `chore`, no `style`, and `revert` as a special prefix rather than a type. The
// eleven come from the reference implementation conventional-changelog ships, and
// are read downstream as though they were the specification. Every restriction
// beyond the two is a local decision, and this file makes exactly one.
//
// THE ONE DECISION: `feat` and `fix` are a floor. A consumer may replace the
// optional set entirely, and may not remove those two, because they are the only
// strings anything downstream reads. The floor is enforced inside the rule rather
// than by convention, so a consumer's list is unioned with it on every evaluation.
//
// WHY NO `extends: @commitlint/config-conventional`. Its only contribution to
// PARSING is one line -- the parser preset below. The other twelve entries are its
// house style, which an earlier version of this file inherited and then disabled
// eight of. Taking the preset directly leaves nothing to argue with.

// The parser. Without it `!` is not parsed, and a breaking `fix!:` reaches the
// rules with type "fix!" and is rejected as an unknown type.
const PARSER_PRESET = "conventional-changelog-conventionalcommits";

// Enforced always. Not configurable, by design.
const REQUIRED = ["feat", "fix"];

// Offered, and fully replaceable. The reference implementation's remaining nine --
// a starting point rather than a boundary.
const STARTER = [
  "build", "chore", "ci", "docs", "style",
  "refactor", "perf", "test", "revert",
];

// What git writes on a branch, which never reaches the default branch under squash
// merging: its merge and revert commits, and the commits `--fixup`, `--squash` and
// `--fixup=amend:` make. A commit-msg hook meets these every day, so they pass
// unchecked.
//
// Everything else commitlint would wave through is checked. Its default list also
// passes `Revert "…"` and `Reapply "…"`, the forge's merge messages, and a bare
// version, and GitHub's own revert button titles its pull request `Revert "feat: x"`.
// Squashed under that title, it lands on the default branch as a commit no
// changelog tool can read: git-cliff and cocogitto both skip it, and the changelog
// goes on listing the feature it removed. Its conventional form is `revert: feat: x`.
const GIT_ON_A_BRANCH = [
  // The quote is what git adds and a sentence does not: "Merge branch 'dev'" is a
  // merge, "Merge branch handling into one job" a title to check.
  /^Merge (HEAD, )?(remote-tracking )?(branch(es)?|tags?|commits?) '/,
  // `git pull` from an address or a path, naming no branch.
  /^Merge ([^\s:]+:\/\/|[^\s@]+@[^\s:]+:|\.{0,2}\/)\S/,
  /^(amend|fixup|squash)!/,
  // Git records the full object ID, unlike the forge's one-line PR title.
  /^(Revert|Reapply) ".+"\r?\n\r?\nThis reverts commit ([0-9a-f]{40}|[0-9a-f]{64})[.,]/,
];

export default {
  parserPreset: PARSER_PRESET,

  defaultIgnores: false,
  ignores: GIT_ON_A_BRANCH.map((pattern) => (message) => pattern.test(message)),

  plugins: [
    {
      rules: {
        // Replaces the built-in `type-enum`, which is `enums.indexOf(value) > -1`
        // -- an exact match against a lowercase array with no case option exposed.
        // Specification item 15: "The units of information that make up
        // Conventional Commits MUST NOT be treated as case-sensitive by
        // implementors, with the exception of BREAKING CHANGE which MUST be
        // uppercase." The type is such a unit, so the built-in is non-conformant
        // and cannot be configured out of it.
        //
        // Same contract as a built-in rule: (parsed, when, value) => [pass, message].
        // `value` is the consumer's list, which is what makes this extensible --
        // the previous version held the list in a module constant, so a consumer
        // could not add a type its domain needed.
        //
        //   value === undefined   inherit STARTER
        //   value === []          the floor and nothing else
        //   value === [...]       those, plus the floor
        // `when` is honoured because commitlint rules are expected to: "never"
        // inverts the assertion, as it does for the built-in `type-enum`. The
        // floor is not inverted with it — under "never" a consumer is naming
        // types to forbid, and forbidding `feat` is not on offer.
        "type-enum-any-case": ({ type }, when, value = STARTER) => {
          // `"deploy"` for `["deploy"]`. Left to fail further down, it stops commitlint
          // with a stack trace that names neither this rule nor the setting.
          if (!Array.isArray(value)) {
            return [false, `types must be a list, such as ["deploy"] -- got ${JSON.stringify(value)}`];
          }
          if (!type) return [true]; // `type-empty` owns the missing-type failure
          const negated = when === "never";
          const listed = value.map((t) => String(t).toLowerCase()).includes(type.toLowerCase());
          const required = REQUIRED.includes(type.toLowerCase());

          if (negated) {
            return [
              required || !listed,
              `type must not be one of [${value.join(", ")}] -- got "${type}"`,
            ];
          }
          const allowed = [...new Set([...REQUIRED, ...value])];
          return [
            required || listed,
            `type must be one of [${allowed.join(", ")}], any case -- got "${type}"`,
          ];
        },
      },
    },
  ],

  // Only what decides whether a message parses as a conventional commit at all,
  // which is what every downstream tool depends on. Nothing here is about
  // appearance: no case rules, no length limits, no full-stop rule. Those are
  // style, the specification says nothing about them, and cocogitto -- the other
  // linter in use -- has no equivalent, so enforcing them here would mean the same
  // commit passing in one repository and failing in another.
  rules: {
    "type-empty": [2, "never"],
    "subject-empty": [2, "never"],
    "header-trim": [2, "always"],
    "type-enum-any-case": [2, "always"],
  },
};
