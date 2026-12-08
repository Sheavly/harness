// Throwaway repos for the script tests, with this repo's node_modules linked in so the real
// jscpd and knip run against them.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { writeFiles } from '../../packages/eslint-config/src/testing/workspace.fake.js';
// The one definition of "an environment with no GIT_ variable", shared with the package tests.
import { isolatedGitEnv } from '../../packages/runtime/src/testing/git-env.fake.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

export { isolatedGitEnv };

/**
 * Removes every `GIT_*` variable from this process's environment for the suite it is called in
 * (call it in a `describe` or at the top of a file, not inside a hook or a test), for tests that
 * call code which runs git with the inherited environment, as a hook does. It registers its own
 * `beforeAll`/`afterAll`, so the variables come back when the suite ends, also after a test threw
 * or failed; a caller restores nothing itself.
 */
export function hideGitEnvDuringSuite() {
  let hidden = {};

  beforeAll(() => {
    hidden = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.startsWith('GIT_')),
    );

    for (const key of Object.keys(hidden)) delete process.env[key];
  });

  afterAll(() => {
    Object.assign(process.env, hidden);
    hidden = {};
  });
}

/**
 * Runs `git args` for a test with no `GIT_*` variable, so a hook or a `git rebase --exec` running
 * the tests cannot point `init`, `commit` or `worktree add` at the repository that runs them. The
 * `GIT_*` keys of the caller's `options.env` are dropped too: a test never runs git under a
 * `GIT_DIR`, it runs it in its own `cwd`.
 */
export function spawnGit(args, options = {}) {
  return spawnSync('git', args, { ...options, env: isolatedGitEnv(options.env) });
}

const roots = [];

/**
 * A temp directory holding `files` (path -> content), removed by `removeTempRepos`. This repo's
 * node_modules is linked in, unless `linkNodeModules` is false: a test that runs npm itself must
 * not let it write through the link into the real node_modules.
 */
export function createTempRepo(files, options = {}) {
  const { linkNodeModules = true } = options;
  const root = mkdtempSync(path.join(os.tmpdir(), 'harness-scripts-'));

  roots.push(root);

  if (linkNodeModules) {
    symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  }

  writeFiles({ root, files });

  return root;
}

export function removeTempRepos() {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}
