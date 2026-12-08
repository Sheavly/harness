import { harnessPlugin } from '../plugin.js';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';

// A test that spawns git gives it an environment with no GIT_ variable; production code, and
// anything that is not a git command, is not read.
const ruleTester = typescriptRuleTester({ sourceType: 'module' });
const TEST_FILE = 'src/git/__tests__/repo.test.ts';
const FAKE_FILE = 'src/testing/repo.fake.ts';
const FAKE_OUTSIDE = 'src/thing.fake.ts';
const MJS_HELPER = 'scripts/__tests__/repo.utils.mjs';
const IMPORT =
  "import { execFile, execFileSync, spawn, spawnSync, exec, execSync } from 'node:child_process';";

const valid = (code, filename = TEST_FILE) => ({ code, filename });
const invalid = (code, filename = TEST_FILE) => ({
  code,
  filename,
  errors: [{ messageId: 'inheritedEnv' }],
});

ruleTester.run('git-test-env', harnessPlugin.rules['git-test-env'], {
  valid: [
    // Every API, with an env that is not the process's.
    ...[
      "execFile('git', ['init'], { env: isolatedGitEnv() });",
      "execFileSync('git', ['init'], { cwd, env: isolatedGitEnv() });",
      "spawn('git', ['init'], { env: isolatedGitEnv() });",
      "spawnSync('git', ['init'], { env: isolatedGitEnv() });",
      "spawnSync('git', { env: isolatedGitEnv() });",
      "exec('git init', { env: isolatedGitEnv() });",
      'execSync(`git -C ${dir} init`, { env: isolatedGitEnv() });',
      "execFile('git', ['init'], { env: isolatedGitEnv() }, callback);",
    ].map((call) => valid(`${IMPORT}\n${call}`)),
    // Any other expression is accepted: an identifier, a shorthand, a call, a literal object.
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { env: plainEnv });`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { env });`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { env: clean });`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { env: { PATH: process.env.PATH } });`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { env: isolatedGitEnv(process.env) });`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { 'env': isolatedGitEnv() });`),
    // Options that are not an object literal cannot be known: not reported.
    valid(`${IMPORT}\nexecFileSync('git', ['init'], options);`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], buildOptions());`),
    valid(`${IMPORT}\nexecFileSync('git', ['init'], ...rest);`),
    // A spread may carry the env of its own.
    valid(`${IMPORT}\nexecFileSync('git', ['init'], { ...options, cwd });`),
    // An alias, the other module name, a namespace and a promisified function.
    valid(
      "import { execFileSync as runGit } from 'child_process';\nrunGit('git', ['init'], { env: isolatedGitEnv() });",
    ),
    valid(
      "import * as cp from 'node:child_process';\ncp.spawnSync('git', ['init'], { env: isolatedGitEnv() });",
    ),
    valid(
      "import cp from 'node:child_process';\ncp.execFileSync('git', ['init'], { env: isolatedGitEnv() });",
    ),
    valid(
      "import { execFile } from 'node:child_process';\nimport { promisify } from 'node:util';\nconst execFileAsync = promisify(execFile);\nawait execFileAsync('git', ['init'], { env: isolatedGitEnv() });",
    ),
    // Another command, or a git that is not the command.
    valid(`${IMPORT}\nexecFileSync('node', ['-v']);`),
    valid(`${IMPORT}\nspawnSync('gitk', ['--all']);`),
    valid(`${IMPORT}\nexecSync('echo git status');`),
    valid(`${IMPORT}\nspawn(command, ['init']);`),
    valid(`${IMPORT}\nspawn(\`\${tool}\`, ['init']);`),
    // A function of another module, or one never imported from child_process.
    valid("import { spawnSync } from './spawn.js';\nspawnSync('git', ['init']);"),
    valid("spawnSync('git', ['init']);"),
    // Production code inherits the environment on purpose.
    valid(`${IMPORT}\nspawnSync('git', ['status']);`, 'src/workbook/check.helper.ts'),
    valid(`${IMPORT}\nexecSync('git status', { env: process.env });`, 'src/run.helper.ts'),
    // A test file of another name pattern is told by its folder, not by a list of names.
    valid(`${IMPORT}\nspawnSync('git', ['init'], { env: isolatedGitEnv() });`, FAKE_FILE),
    // A `*.fake.*` file is read wherever it is; a file that is neither a test nor a fake is not.
    valid(`${IMPORT}\nspawnSync('git', ['init'], { env: isolatedGitEnv() });`, FAKE_OUTSIDE),
    valid(`${IMPORT}\nspawnSync('git', ['init']);`, 'src/thing.ts'),
    // TypeScript wrappers around a clean env, the options or the command.
    ...[
      "spawnSync('git', ['init'], { env: isolatedGitEnv() as NodeJS.ProcessEnv });",
      "spawnSync('git', ['init'], { env: isolatedGitEnv()! });",
      "spawnSync('git', ['init'], { env: (isolatedGitEnv()) });",
      "spawnSync('git' as string, ['init'], { env: isolatedGitEnv() });",
      "spawnSync('git', ['init'], { env: isolatedGitEnv() } as SpawnSyncOptions);",
      "spawnSync('git', ['init'], { env: isolatedGitEnv() } satisfies SpawnSyncOptions);",
      "spawnSync('other' as string, ['init'], { env: process.env });",
    ].map((call) => valid(`${IMPORT}\n${call}`)),
    // A same-file const that is not the process environment.
    valid(`${IMPORT}\nconst env = isolatedGitEnv();\nspawnSync('git', ['init'], { env });`),
    valid(`${IMPORT}\nconst env = isolatedGitEnv();\nspawnSync('git', ['init'], { env: env });`),
    valid(`${IMPORT}\nconst opts = { env: isolatedGitEnv() };\nspawnSync('git', ['init'], opts);`),
    valid(`${IMPORT}\nlet env = process.env;\nspawnSync('git', ['init'], { env });`),
    valid(`${IMPORT}\nspawnSync('git', ['init'], { env: Object.assign({}, isolatedGitEnv()) });`),
  ],
  invalid: [
    // Every API, with no options at all.
    ...[
      "execFile('git', ['init']);",
      "execFileSync('git', ['init']);",
      "spawn('git', ['init']);",
      "spawnSync('git', ['init']);",
      "spawnSync('git');",
      "exec('git init');",
      "execSync('git init');",
      'execSync(`git -C ${dir} init`);',
      "execFile('git', ['init'], () => {});",
      "exec('git init', function () {});",
      "execFileSync('git', args);",
    ].map((call) => invalid(`${IMPORT}\n${call}`)),
    // The environment of the process, in every spelling.
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { env: process.env });`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { env: { ...process.env } });`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { env: { ...process.env, LANG: 'C' } });`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { env: undefined });`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { cwd });`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { cwd, stdio: 'pipe' });`),
    invalid(`${IMPORT}\nspawnSync('git', { cwd });`),
    invalid(`${IMPORT}\nexecSync('git init', { cwd });`),
    invalid(`${IMPORT}\nexec('git init', { env: process.env }, callback);`),
    invalid(`${IMPORT}\nexecFileSync('git', ['init'], { 'env': process.env });`),
    // Aliases, the other module name, a namespace, a binding and a promisified function.
    invalid("import { execFileSync as runGit } from 'child_process';\nrunGit('git', ['init']);"),
    invalid("import * as cp from 'node:child_process';\ncp.spawnSync('git', ['init']);"),
    invalid("import cp from 'node:child_process';\ncp.execSync('git init');"),
    invalid(
      "import { spawnSync } from 'node:child_process';\nconst run = spawnSync;\nrun('git', ['init']);",
    ),
    invalid(
      "import { execFile } from 'node:child_process';\nimport { promisify } from 'node:util';\nconst execFileAsync = promisify(execFile);\nawait execFileAsync('git', ['init']);",
    ),
    invalid(
      "import util from 'node:util';\nimport * as cp from 'node:child_process';\nconst run = util.promisify(cp.execFile);\nawait run('git', ['init'], { env: process.env });",
    ),
    // A shell string that only starts with git.
    invalid(`${IMPORT}\nexecSync('git');`),
    invalid(`${IMPORT}\nexecSync(\`git \${args}\`);`),
    // A test, a fake and a `.mjs` helper under `__tests__` are all read.
    invalid(`${IMPORT}\nspawnSync('git', ['init']);`, FAKE_FILE),
    invalid(`${IMPORT}\nspawnSync('git', ['init']);`, MJS_HELPER),
    invalid(`${IMPORT}\nspawnSync('git', ['init']);`, 'packages/testing/src/repo.fake.ts'),
    invalid(`${IMPORT}\nspawnSync('git', ['init']);`, 'src/git/repo.test.mjs'),
    invalid(`${IMPORT}\nspawnSync('git', ['init']);`, FAKE_OUTSIDE),
    // TypeScript wrappers do not hide the inherited environment.
    ...[
      "spawnSync('git', ['init'], { env: process.env as NodeJS.ProcessEnv });",
      "spawnSync('git', ['init'], { env: process.env! });",
      "spawnSync('git', ['init'], { env: <NodeJS.ProcessEnv>process.env });",
      "spawnSync('git', ['init'], { env: (process.env) });",
      "spawnSync('git', ['init'], { env: ((process.env as X)!) });",
      "spawnSync('git', ['init'], { env: { ...process.env } satisfies X });",
      "spawnSync('git', ['init'], { env: { ...(process.env as X) } });",
      "spawnSync('git', ['init'], { cwd } as SpawnSyncOptions);",
      "spawnSync('git', ['init'], { env: process.env } as SpawnSyncOptions);",
      "spawnSync('git', ['init'], { env: process.env } satisfies SpawnSyncOptions);",
      "spawnSync('git' as string, ['init']);",
      "spawnSync(<string>'git', ['init']);",
      "spawnSync(('git'), ['init'], { env: process.env });",
    ].map((call) => invalid(`${IMPORT}\n${call}`)),
    // Other spellings of the process environment.
    ...[
      "spawnSync('git', ['init'], { env: process['env'] });",
      "spawnSync('git', ['init'], { env: globalThis.process.env });",
      "spawnSync('git', ['init'], { env: global.process.env });",
      "spawnSync('git', ['init'], { env: Object.assign({}, process.env) });",
      "spawnSync('git', ['init'], { env: Object.assign({}, process.env, { LANG: 'C' }) });",
      "spawnSync('git', ['init'], { env: Object.assign({}, { LANG: 'C' }, process.env) });",
      "spawnSync('git', ['init'], { env: Object.assign({}, { ...process.env }) });",
    ].map((call) => invalid(`${IMPORT}\n${call}`)),
    // A same-file const bound to the process environment.
    invalid(`${IMPORT}\nconst env = process.env;\nspawnSync('git', ['init'], { env });`),
    invalid(`${IMPORT}\nconst env = process.env;\nspawnSync('git', ['init'], { env: env });`),
    invalid(`${IMPORT}\nconst env = { ...process.env };\nspawnSync('git', ['init'], { env });`),
    invalid(
      `${IMPORT}\nconst env = process.env as NodeJS.ProcessEnv;\nspawnSync('git', ['init'], { env });`,
    ),
    invalid(`${IMPORT}\nconst opts = { env: process.env };\nspawnSync('git', ['init'], opts);`),
    invalid(`${IMPORT}\nconst opts = { cwd };\nspawnSync('git', ['init'], opts);`),
    invalid(
      `${IMPORT}\nconst base = process.env;\nconst env = base;\nspawnSync('git', ['init'], { env });`,
    ),
    invalid(
      `${IMPORT}\nconst env = process.env;\nfunction run() {\n  spawnSync('git', ['init'], { env });\n}`,
    ),
  ],
});
