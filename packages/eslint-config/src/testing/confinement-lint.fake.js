// Test-only: lints a snippet with the rules of a confinement block, so each confinement's test says
// what it refuses without repeating how a snippet is linted.
import path from 'node:path';
import { Linter } from 'eslint';

/** The messages linting `code` as a module with `rules` reports. */
export function messagesFor(params) {
  const { rules, code, filename } = params;

  return new Linter().verify(
    code,
    [
      {
        files: ['**/*.js'],
        languageOptions: { sourceType: 'module', ecmaVersion: 'latest' },
        rules,
      },
    ],
    filename,
  );
}

/**
 * Each of `ruleNames` as the real config of the package at `cwd` resolves it for `file`: its
 * options when it is an error, else 'off'. Comparing options, not only the level, catches a later
 * block that replaces them and so drops the ban.
 */
export async function resolvedRules(params) {
  const { eslint, cwd, file, ruleNames } = params;
  const config = await eslint.calculateConfigForFile(path.join(cwd, file));

  return Object.fromEntries(
    ruleNames.map((rule) => {
      const [level, ...options] = config?.rules[rule] ?? [0];

      return [rule, level === 2 ? options : 'off'];
    }),
  );
}

/** The ids of the rules `code` breaks when linted with `rules`. */
export function brokenRules(params) {
  return messagesFor(params).map((message) => message.ruleId);
}
