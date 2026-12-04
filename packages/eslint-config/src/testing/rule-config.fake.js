// Test-only: whether a rule is on for a file, as ESLint resolves it from `baseConfig`.
import path from 'node:path';
import { ESLint } from 'eslint';
import { baseConfig } from '../base.js';

const TESTS_FOLDER = path.resolve(import.meta.dirname, '../__tests__');
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** An ESLint using `baseConfig` for a workspace of the repo, e.g. `'apps/terminal'`. */
export function eslintForWorkspace(workspace) {
  return new ESLint({
    cwd: TESTS_FOLDER,
    overrideConfigFile: true,
    overrideConfig: baseConfig({ tsconfigRootDir: path.resolve(REPO_ROOT, workspace) }),
  });
}

/** Whether `rule` (e.g. `'harness/no-direct-worker'`) lints `file`, a path under `src/__tests__`. */
export async function isRuleOn(params) {
  const { eslint, file, rule } = params;
  const config = await eslint.calculateConfigForFile(path.resolve(TESTS_FOLDER, file));
  const [severity] = config.rules[rule] ?? [0];

  return severity !== 0;
}
