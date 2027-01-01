// For what lands on main: a pull request's title, and the commit it becomes. What
// git writes on a branch passes unchecked in .commitlintrc.mjs, because a commit
// hook meets it every day. None of it belongs on main, so here nothing does.
export default { extends: ["./.commitlintrc.mjs"], ignores: [] };
