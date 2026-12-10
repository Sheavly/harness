// Test-only: what one rule of the `harness` plugin does, for the confinement tests that say what a
// rule refuses and where the real config turns it on without repeating how either is measured.
import path from 'node:path';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { harnessPlugin } from '../plugin.js';

const REPO = path.resolve(import.meta.dirname, '../../../..');

/**
 * Whether the real config of `workspace` (its folder from the repository root, such as
 * `apps/backend`) turns `rule` on as an error for `file`, a path inside that workspace.
 */
export async function ruleApplies(params) {
  const { rule, workspace, file } = params;
  const root = path.join(REPO, workspace);
  const config = await new ESLint({ cwd: root }).calculateConfigForFile(path.join(root, file));

  return config?.rules[rule]?.[0] === 2;
}

/** The rule id and message of every report `rule` makes on the TypeScript module `code`. */
export function reportedBy(params) {
  const { rule, code } = params;

  return new Linter()
    .verify(
      code,
      [
        {
          files: ['**/*.ts'],
          languageOptions: {
            parser: tseslint.parser,
            parserOptions: { projectService: false, tsconfigRootDir: REPO },
            sourceType: 'module',
          },
          plugins: { harness: harnessPlugin },
          rules: { [rule]: 'error' },
        },
      ],
      'file.ts',
    )
    .map(({ ruleId, message }) => ({ ruleId, message }));
}
