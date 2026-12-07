/**
 * Test-only: `env` without any `GIT_*` variable. A git hook, a `git rebase --exec` or an editor
 * exports `GIT_DIR`, `GIT_INDEX_FILE` or `GIT_WORK_TREE`, and a test that spawns git with them runs
 * its `init`, `commit` and `worktree add` against the repository that runs the test instead of its
 * temporary one, rewriting its config, its index and its worktree list.
 */
export function isolatedGitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')));
}
