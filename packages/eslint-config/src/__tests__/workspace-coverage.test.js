// Every workspace gets the harness rules, so a new package can't skip them. The shared config is
// the source of truth: whatever `baseConfig` enables in a synthetic workspace (named like nothing
// in this repo) must be enabled in every real one, on a module file at a path no workspace
// special-cases. Each workspace also needs the scripts turbo runs, since turbo silently skips a
// workspace without one. The workspaces are read from the root `package.json`, never listed here.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { workspaceDirs } from '../rules/workspace-types.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const BASE_CONFIG = pathToFileURL(path.join(import.meta.dirname, '..', 'base.js')).href;
/** A module file of a kind every rule applies to, in a folder no workspace special-cases. */
const PROBE = 'src/zz-probe/zz-probe.utils.ts';
const REQUIRED_SCRIPTS = ['typecheck', 'lint', 'test'];

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

const eslintByDir = new Map();
const configByFile = new Map();

/**
 * The resolved config of a file, computed once per file for the whole run: the tests of a workspace
 * ask about the same files, and resolving a config is what makes this suite slow. Safe to share,
 * as nothing here changes a config file while the tests run.
 */
function configFor(dir, file) {
  if (!eslintByDir.has(dir)) eslintByDir.set(dir, new ESLint({ cwd: dir }));

  const key = `${dir}\0${file}`;

  if (!configByFile.has(key)) {
    configByFile.set(key, eslintByDir.get(dir).calculateConfigForFile(file));
  }

  return configByFile.get(key);
}

async function enabledRules(dir) {
  const config = await configFor(dir, path.join(dir, PROBE));
  const severity = (entry) => (Array.isArray(entry) ? entry[0] : entry);

  return Object.entries(config?.rules ?? {})
    .filter(([, entry]) => ![0, 'off'].includes(severity(entry)))
    .map(([rule]) => rule)
    .sort();
}

/**
 * A workspace that only calls `baseConfig`: what every workspace gets at the least. A test-only
 * one (`sheavly.testOnly`, like `@sheavly/testing`) has the test rules on all its source; an app
 * may read env, print and use the terminal.
 */
async function baselineRules(params = {}) {
  const { testOnly = false, app = false } = params;
  const parent = mkdtempSync(path.join(tmpdir(), 'zz-synthetic-workspace-'));
  // An app is a workspace in an `apps/` folder: baseConfig reads that from where it is.
  const dir = path.join(parent, app ? 'apps' : 'packages', 'zz');

  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ include: ['src'] }));
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'zz', sheavly: { testOnly } }),
  );
  writeFileSync(
    path.join(dir, 'eslint.config.js'),
    `import { baseConfig } from '${BASE_CONFIG}';\n\nexport default baseConfig({ tsconfigRootDir: import.meta.dirname });\n`,
  );

  return enabledRules(dir);
}

const isTestOnly = (dir) => readJson(path.join(dir, 'package.json')).sheavly?.testOnly === true;
const isApp = (dir) => path.basename(path.dirname(dir)) === 'apps';
const isTooling = (dir) => readJson(path.join(dir, 'package.json')).sheavly?.domain === 'tooling';
/** What only an app may do: read env, use the terminal, print. */
const APP_ONLY_RULES = ['harness/no-process-env', 'harness/no-terminal-io', 'no-console'];
const isOn = (entry) => {
  const severity = Array.isArray(entry) ? entry[0] : entry;

  return severity === 2 || severity === 'error' || severity === 1 || severity === 'warn';
};
/** The one module allowed to name the credentials file: its folder in `@sheavly/storage`. */
const CREDENTIAL_STORE_FILES = /^packages[/\\]storage[/\\]src[/\\]credential-store[/\\]/;
/**
 * Where the server's runtime folder and discovery file are resolved: storage's two folders, and
 * the protocol's constant that holds the file's name.
 */
const DISCOVERY_PATH_FILES =
  /^packages[/\\](storage[/\\]src[/\\](server-runtime|discovery-file)[/\\]|protocol[/\\]src[/\\]discovery[/\\])/;
/** The one workspace allowed to import the credential store. */
const BACKEND_FILES = /^apps[/\\]backend[/\\]/;
const STORED_DATA_RULE = 'harness/no-stored-data-access';
/**
 * The only files of a front end (`apps/*`, `extensions/*`) that may read stored data, each with
 * why: the backend is exempt through `sheavly.storedData: "owner"` in its manifest, not listed
 * here. A new exception is a line here (and a `files:` override with a reason in the app's own
 * eslint.config.js), so review sees it; the tests below fail an override that is not listed, and
 * a listed one that no longer exists or has no override.
 */
const STORED_DATA_EXCEPTIONS = [
  {
    files: /^apps[/\\]terminal[/\\]src[/\\]replay[/\\]/,
    reason: 'replay reads a conversation stream with no server (`npm run replay`)',
  },
  {
    files: /^apps[/\\]terminal[/\\]src[/\\]workbook[/\\]/,
    reason: 'the workbook is a developer tool that keeps its own recorded runs',
  },
  {
    files: /^apps[/\\]sheavly[/\\]src[/\\]doctor[/\\]/,
    reason: 'doctor reports on a home when no server runs',
  },
  {
    files: /^apps[/\\]sheavly[/\\]src[/\\]service[/\\]/,
    reason: "the service's own file lives in the home, and its unit names the home variable",
  },
  {
    files: /^apps[/\\]sheavly[/\\]src[/\\]chat[/\\]find-server\.helper\.ts$/,
    reason: 'the finder is given the home path',
  },
  {
    files: /^apps[/\\]sheavly[/\\]src[/\\]serve[/\\]serve\.constants\.ts$/,
    reason: 'the serve help text names the home variable the server reads',
  },
];
/**
 * How many override blocks each front end's eslint.config.js has for the rule: one per group of
 * the exceptions above that it lists together. Counted by `ruleMentions`, so a block written in
 * another layout or with another value still has to be listed here.
 */
const STORED_DATA_OVERRIDE_BLOCKS = { 'apps/sheavly': 1, 'apps/terminal': 1 };
const STORED_DATA_ALLOWED = new RegExp(STORED_DATA_EXCEPTIONS.map((e) => e.files.source).join('|'));
/**
 * The only source files that may write a file by hand: the storage primitives every store writes
 * through (the one-server lock, its runtime folder and the discovery file, which make and remove
 * their files on purpose; and the output store's two files, which append a command's output as it arrives), the
 * agent's file-tool helper, the backend's model-call debug log, and the terminal's
 * developer tooling (its workbook: the recorder, the run store and the check runner), and the workspace's two scratch helpers, which create
 * the shared scratch folder and remove its stale entries (no user data; the same folder is exempt
 * in `packages/workspace/eslint.config.js`), the terminal's attachment reader (the same read-only
 * `fs.open` on one handle, bounded), and the confined reader, which calls `fs.open` with
 * `O_RDONLY` only to read through the open handle (`open` is on the rule's list because it can
 * write; this one never does), and the attachment store's files helper, which writes a file's
 * binary bytes (up to 32 MiB) atomically (exclusive temp file, fsync, rename) and reads them back
 * through a checked open handle: the text writers cannot hold bytes, and the browser extension's
 * profile helper, which makes a fresh private folder in the temp folder for one browser run and
 * removes it (it holds the browser's own files, no user data, and is nobody's store). Anything
 * else goes through `@sheavly/storage`.
 */
const FILE_WRITERS = new RegExp(
  [
    '^packages[/\\\\]storage[/\\\\]src[/\\\\](json-file|jsonl-file|safe-path|file-lock|server-lock|server-runtime|discovery-file)[/\\\\]',
    '^packages[/\\\\]storage[/\\\\]src[/\\\\]output-store[/\\\\]output-(store|writer)\\.service\\.ts$',
    '^packages[/\\\\]storage[/\\\\]src[/\\\\]attachment-store[/\\\\]attachment-files\\.helper\\.ts$',
    '^extensions[/\\\\]coding[/\\\\]src[/\\\\]files[/\\\\]file-effects\\.helper\\.ts$',
    '^extensions[/\\\\]browser[/\\\\]src[/\\\\]driver[/\\\\]profile-dir\\.helper\\.ts$',
    '^packages[/\\\\]workspace[/\\\\]src[/\\\\]scratch[/\\\\]scratch(-root)?\\.helper\\.ts$',
    '^packages[/\\\\]workspace[/\\\\]src[/\\\\]instruction-context[/\\\\]confined-read\\.helper\\.ts$',
    '^apps[/\\\\]backend[/\\\\]src[/\\\\]harness[/\\\\]model-calls\\.helper\\.ts$',
    '^apps[/\\\\]terminal[/\\\\]src[/\\\\]attachments[/\\\\]bounded-file\\.helper\\.ts$',
    '^apps[/\\\\]terminal[/\\\\]src[/\\\\]workbook[/\\\\](recorder\\.service|store\\.service|check\\.helper)\\.ts$',
  ].join('|'),
);

/** A workspace's TypeScript, tests and fakes included. */
function typescriptFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * The files of a workspace's `src/` that have `rule` off and are not among those `allowed`. With
 * `sourceOnly`, tests and fakes are left out: some rules are for the code that runs, and are off
 * for the fixtures a test writes into a temp folder.
 */
async function filesWithRuleOff(params) {
  const { dir, rule, allowed, sourceOnly = false } = params;
  const off = [];
  const files = sourceOnly
    ? sourceFiles(path.join(dir, 'src'))
    : typescriptFiles(path.join(dir, 'src'));

  for (const file of files) {
    const { rules } = await configFor(dir, file);

    if (!isOn(rules[rule])) off.push(path.relative(REPO_ROOT, file));
  }

  return off.filter((file) => !allowed.test(file));
}

/** A workspace's TypeScript source outside tests and fakes. */
function sourceFiles(dir) {
  return typescriptFiles(dir).filter((file) => !/[/\\](__tests__|testing)[/\\]/.test(file));
}

const isFrontEnd = (dir) => isApp(dir) || path.basename(path.dirname(dir)) === 'extensions';
const ownsStoredData = (dir) =>
  readJson(path.join(dir, 'package.json')).sheavly?.storedData === 'owner';

/**
 * The lines of `text` (an eslint.config.js) that turn the stored-data rule off in a block with no
 * comment right above it. Reads the config as prettier writes it: a block opens with `  {` on its
 * own line, and its reason is the comment line before that. It checks that a reason is there, not
 * what it says.
 */
function overridesWithoutReason(text) {
  const lines = text.split('\n');
  const bare = [];

  lines.forEach((line, index) => {
    if (!line.includes(`'${STORED_DATA_RULE}': 'off'`)) return;

    const opening = lines.slice(0, index).findLastIndex((other) => /^ {2}\{$/.test(other));

    if (opening < 1 || !/^\s*\/\//.test(lines[opening - 1])) bare.push(index + 1);
  });

  return bare;
}

/**
 * The lines of `text` that name the stored-data rule outside a `//` comment, whatever the value,
 * quoting or layout: the code that configures it, which `overridesWithoutReason` reads only in
 * prettier's layout.
 */
function ruleMentions(text) {
  return text
    .split('\n')
    .filter((line) => line.includes('no-stored-data-access') && !/^\s*\/\//.test(line)).length;
}

const WORKSPACES = workspaceDirs(REPO_ROOT);
const BASELINE = await baselineRules();
const TEST_ONLY_BASELINE = await baselineRules({ testOnly: true });
const APP_BASELINE = await baselineRules({ app: true });

/**
 * What a workspace of this kind gets from the shared config alone. The one that owns the stored
 * data (`sheavly.storedData`) is not given the rule that keeps front ends off it.
 */
function baselineFor(dir) {
  if (isTestOnly(dir)) return TEST_ONLY_BASELINE;
  if (!isApp(dir)) return BASELINE;

  return ownsStoredData(dir)
    ? APP_BASELINE.filter((rule) => rule !== STORED_DATA_RULE)
    : APP_BASELINE;
}

it('gives an app the stored-data rule, and a package not', () => {
  expect(APP_BASELINE).toContain(STORED_DATA_RULE);
  expect(BASELINE).not.toContain(STORED_DATA_RULE);
});

it('reads the packages and the apps from the root workspaces', () => {
  expect(WORKSPACES.some((dir) => isApp(dir))).toBe(true);
  expect(WORKSPACES.some((dir) => !isApp(dir))).toBe(true);
});

it('lets an app, and only an app, read env, print and use the terminal', () => {
  expect(BASELINE).toEqual(expect.arrayContaining(APP_ONLY_RULES));
  expect(APP_BASELINE.filter((rule) => APP_ONLY_RULES.includes(rule))).toEqual([]);
});

it('gets the harness rules from the shared config alone', () => {
  expect(BASELINE).toEqual(
    expect.arrayContaining([
      'harness/file-kind',
      'harness/kind-contents',
      'harness/pure-imports',
      'harness/single-definition',
      'harness/layout',
      'harness/imports',
      'harness/no-raw-error',
      'harness/no-silent-catch',
      'harness/git-test-env',
    ]),
  );
});

describe.each(WORKSPACES.map((dir) => [path.relative(REPO_ROOT, dir) || '.', dir]))(
  '%s',
  (name, dir) => {
    it('has an eslint.config.js', () => {
      expect(
        existsSync(path.join(dir, 'eslint.config.js')),
        'Add one calling `baseConfig({ tsconfigRootDir: import.meta.dirname })` from @sheavly/eslint-config.',
      ).toBe(true);
    });

    it('enables every rule the shared config does', async () => {
      const enabled = new Set(await enabledRules(dir));

      expect(
        baselineFor(dir).filter((rule) => !enabled.has(rule)),
        `${name} turns off shared rules. Keep them on; a justified exception is a files: override with a reason, on the files it is for.`,
      ).toEqual([]);
    });

    // A package is a library: env comes in as options, and only an app prints or uses the
    // terminal. Checked on every source file, so a `files:` override can't carve one out.
    // Tooling (the ESLint config) and test-only packages never run inside the harness.
    it.skipIf(isApp(dir) || isTestOnly(dir) || isTooling(dir))(
      'keeps env, the terminal and printing out of every source file',
      async () => {
        const files = sourceFiles(path.join(dir, 'src'));
        const off = [];

        for (const file of files) {
          const { rules } = await configFor(dir, file);

          for (const rule of APP_ONLY_RULES) {
            if (!isOn(rules[rule])) off.push(`${path.relative(dir, file)}: ${rule}`);
          }
        }

        expect(
          off,
          `${name} turns these off for some files. Only an app reads env or does terminal I/O: take the value as an option, and let the app pass it in.`,
        ).toEqual([]);
      },
    );

    // Only the credential store may name the credentials file, and only the backend app may import
    // the store. Pinned here, so an override that widens an exception (a whole workspace, its
    // tests) fails this instead of passing quietly.
    it('keeps the credentials file named only inside the credential store', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: 'harness/no-credentials-file',
          allowed: CREDENTIAL_STORE_FILES,
        }),
        `${name} lets files outside the credential store name the credentials file. Go through CredentialStore (apps/backend only) instead of turning \`harness/no-credentials-file\` off.`,
      ).toEqual([]);
    });

    it('keeps the server runtime folder and the discovery file named only where they are resolved', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: 'harness/no-discovery-path',
          allowed: DISCOVERY_PATH_FILES,
          sourceOnly: true,
        }),
        `${name} lets files outside the server runtime and discovery file folders name the runtime variable or the discovery file. Import serverRuntimeDirectory, the discovery file module or DISCOVERY_FILE_NAME instead of turning \`harness/no-discovery-path\` off.`,
      ).toEqual([]);
    });

    // The rule itself exempts the server and storage; no `files:` override may carve out more.
    it('keeps every source file on the server finder', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: 'harness/server-through-finder',
          allowed: /$^/,
          sourceOnly: true,
        }),
        `${name} turns \`harness/server-through-finder\` off for some files. Reach the running server through findRunningServer with verifyServer instead.`,
      ).toEqual([]);
    });

    it('keeps the key holders imported only by the backend app', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: 'harness/no-key-holder-import',
          allowed: BACKEND_FILES,
        }),
        `${name} lets files outside the backend app import the credential store or the profile registry. Only the backend reads a key: ask it over the API, or take the secret as an option.`,
      ).toEqual([]);
    });

    // A front end reads no stored data: the rule is on for every source file but the listed
    // exceptions, and the backend is exempt as a whole through its manifest flag. A
    // whole-workspace override fails here, and so does a flag on any other workspace.
    it.skipIf(!isFrontEnd(dir))('keeps stored data behind the backend', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: STORED_DATA_RULE,
          allowed: ownsStoredData(dir) ? BACKEND_FILES : STORED_DATA_ALLOWED,
          sourceOnly: true,
        }),
        `${name} lets files read stored data. Use the API (@sheavly/client); a justified exception is a \`files:\` override with a reason in its eslint.config.js and a line in STORED_DATA_EXCEPTIONS; only apps/backend sets sheavly.storedData.`,
      ).toEqual([]);
    });

    // Files are written in a few named places. Pinned here, so an override that widens the
    // exception (a whole workspace, its tests, one more file) fails this instead of passing
    // quietly: a new writer is added to `FILE_WRITERS` in review, with a reason.
    it('keeps hand-rolled file writes to the few modules that are for it', async () => {
      expect(
        await filesWithRuleOff({
          dir,
          rule: 'harness/no-direct-file-writes',
          allowed: FILE_WRITERS,
          sourceOnly: true,
        }),
        `${name} lets files outside the storage primitives write files by hand. Write the user's data through @sheavly/storage (writeJsonFile, DocumentFile, a store), and a project through the agent's file tools; do not turn \`harness/no-direct-file-writes\` off for more files.`,
      ).toEqual([]);
    });

    it.skipIf(isApp(dir) || isTooling(dir))(
      'keeps metadata-based import boundaries enabled on every package source file',
      async () => {
        expect(
          await filesWithRuleOff({
            dir,
            rule: 'harness/imports',
            allowed: /$^/,
            sourceOnly: true,
          }),
          `${name} disables harness/imports for source. Keep marked app-only implementations injected by apps, including from package tools.`,
        ).toEqual([]);
      },
    );

    it('has the scripts turbo runs', () => {
      const scripts = readJson(path.join(dir, 'package.json')).scripts ?? {};

      expect(
        REQUIRED_SCRIPTS.filter((script) => !scripts[script]),
        'Add them like the other packages (`tsc --noEmit`, `eslint .`, `vitest run --config ../../vitest.config.ts`).',
      ).toEqual([]);
    });
  },
);

describe('stored data exceptions', () => {
  const frontEnds = WORKSPACES.filter((dir) => isFrontEnd(dir));
  const toRepoPath = (file) => path.relative(REPO_ROOT, file);

  it('lets only the backend own the stored data', () => {
    expect(frontEnds.filter((dir) => ownsStoredData(dir)).map(toRepoPath)).toEqual([
      'apps/backend',
    ]);
  });

  it.each(STORED_DATA_EXCEPTIONS.map((exception) => [exception.reason, exception]))(
    'keeps the exception for %s: it has files, each with the rule off',
    async (reason, exception) => {
      const files = frontEnds
        .flatMap((dir) => sourceFiles(path.join(dir, 'src')))
        .map(toRepoPath)
        .filter((file) => exception.files.test(file));
      const on = [];

      for (const file of files) {
        const dir = frontEnds.find((other) => file.startsWith(toRepoPath(other)));
        const { rules } = await configFor(dir, path.join(REPO_ROOT, file));

        if (isOn(rules[STORED_DATA_RULE])) on.push(file);
      }

      expect(files, 'A listed exception with no files is stale: remove it.').not.toEqual([]);
      expect(on, 'A listed exception needs its files: override in the app config.').toEqual([]);
    },
  );

  it('allows a path only when it is listed', () => {
    for (const file of [
      'apps/sheavly/src/doctor/profile-check.helper.ts',
      'apps/sheavly/src/service/install.helper.ts',
      'apps/sheavly/src/chat/find-server.helper.ts',
      'apps/terminal/src/replay/stream-text.utils.ts',
      'apps\\terminal\\src\\workbook\\store.service.ts',
    ]) {
      expect(STORED_DATA_ALLOWED.test(file), file).toBe(true);
    }

    for (const file of [
      'apps/terminal/src/chat/chat.helper.ts',
      'apps/terminal/src/replay-tools/x.helper.ts',
      'apps/sheavly/src/serve/serve.helper.ts',
      'apps/sheavly/src/chat/find-server.helper.tsx',
      'apps/sheavly/src/chat/chat.helper.ts',
      'apps/vscode/src/x.helper.ts',
      'extensions/coding/src/files/files.helper.ts',
    ]) {
      expect(STORED_DATA_ALLOWED.test(file), file).toBe(false);
    }
  });

  // Independent of formatting: a block that `overridesWithoutReason` cannot read (another layout,
  // a double-quoted key, an array value) is still counted, and must be in the table above.
  it('lists every override of the rule in a front end config', () => {
    expect(ruleMentions("  rules: { 'harness/no-stored-data-access': 'off' },")).toBe(1);
    expect(ruleMentions('rules:{"harness/no-stored-data-access":["off"]}')).toBe(1);
    expect(ruleMentions('// the rule `harness/no-stored-data-access`\nrules: {}')).toBe(0);

    for (const dir of frontEnds) {
      const text = readFileSync(path.join(dir, 'eslint.config.js'), 'utf8');

      expect(
        ruleMentions(text),
        `${toRepoPath(dir)}/eslint.config.js configures the rule a different number of times than STORED_DATA_OVERRIDE_BLOCKS lists.`,
      ).toBe(STORED_DATA_OVERRIDE_BLOCKS[toRepoPath(dir)] ?? 0);
    }
  });

  it('gives every override in an app config a comment above it', () => {
    const rule = `'${STORED_DATA_RULE}': 'off'`;
    const reasoned = `  // Why.\n  {\n    files: ['src/a/**'],\n    rules: { ${rule} },\n  },`;

    expect(overridesWithoutReason(reasoned)).toEqual([]);
    expect(overridesWithoutReason(reasoned.replace('  // Why.\n', ''))).toEqual([3]);
    expect(overridesWithoutReason(`  {\n    rules: { ${rule} },\n  },`)).toEqual([2]);

    for (const dir of frontEnds) {
      const text = readFileSync(path.join(dir, 'eslint.config.js'), 'utf8');

      expect(
        overridesWithoutReason(text),
        `${toRepoPath(dir)}/eslint.config.js turns the rule off without a reason comment above the override.`,
      ).toEqual([]);
    }
  });
});
