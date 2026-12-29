import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isolatedGitEnv } from './temp-repo.utils.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file) => readFileSync(path.join(REPO_ROOT, file), 'utf8');
const manifestIn = (folder) => (name) => `${folder}/${name}/package.json`;

/** The names of the workspaces that have tests. */
function testedWorkspaces() {
  const { workspaces } = JSON.parse(read('package.json'));
  const manifests = workspaces.flatMap((glob) => {
    const folder = glob.replace(/\/\*$/, '');

    return readdirSync(path.join(REPO_ROOT, folder)).map(manifestIn(folder));
  });

  return manifests
    .filter((file) => existsSync(path.join(REPO_ROOT, file)))
    .map((file) => JSON.parse(read(file)))
    .filter((manifest) => manifest.scripts?.test)
    .map((manifest) => manifest.name);
}

/** The workspace names in a script's `--filter` flags, each with its `!` when it has one. */
function filtersOf(script) {
  return script
    .split(' ')
    .filter((word) => word.startsWith('--filter='))
    .map((word) => word.slice('--filter='.length));
}

/** Turbo runs the named workspaces, or with only `!` filters all but the named ones. */
function picks(filters, name) {
  const named = filters.filter((filter) => !filter.startsWith('!'));

  return named.length > 0 ? named.includes(name) : !filters.includes(`!${name}`);
}

describe('the quality gate', () => {
  // A baseline lets old findings pass, and once it is empty it is only machinery: fix the
  // finding in code instead.
  it.each(['knip-baseline.json', '.jscpd-baseline.json', 'eslint-suppressions.json'])(
    'has no %s: every finding fails',
    (file) => {
      expect(
        existsSync(path.join(REPO_ROOT, file)),
        `${file} is a baseline; fix the findings`,
      ).toBe(false);
    },
  );

  it('runs knip and jscpd with nothing that hides a finding', () => {
    const { scripts } = JSON.parse(read('package.json'));

    expect(scripts.knip).not.toMatch(/--preprocessor|--no-exit-code/);
    expect(read('scripts/jscpd.mjs')).not.toMatch(/--baseline|--fail-on-new-clones/);
    expect(JSON.parse(read('.jscpd.json')).threshold).toBe(0);
  });

  it('always runs prompt review outside affected-workspace filtering and caching', () => {
    const { scripts } = JSON.parse(read('package.json'));
    const turbo = JSON.parse(read('turbo.json').replace(/^\s*\/\/.*$/gm, ''));
    const reviewStep = scripts['check:repo'];

    expect(scripts['check:affected']).toMatch(/&& npm run check:repo$/);
    expect(scripts.check).toContain('lint:prompt');
    expect(reviewStep).toContain('turbo run lint:prompt');
    expect(reviewStep).not.toMatch(/--affected|--filter/);
    expect(turbo.tasks['//#lint:prompt']).toEqual({ cache: false, outputs: [] });
    expect(scripts['lint:prompt']).toBe(
      'npm exec -w @sheavly/host -- eslint src/instructions/instructions.prompt.ts',
    );
    expect(scripts['lint:prompt']).not.toContain('--cache');
  });

  // `typecheck` compiles with each workspace's `tsconfig.json`, the build with its
  // `tsconfig.build.json`, whose file list differs (it leaves out tests and fakes): a change can pass
  // the first and break the second, and nothing else ran the build.
  it('runs the build, in the gate and in the typecheck group', () => {
    const { scripts } = JSON.parse(read('package.json'));

    expect(scripts.check).toMatch(/^turbo run (?:\S+ )*build(?: |$)/);
    expect(scripts['check:typecheck']).toMatch(/^turbo run typecheck build$/);
    expect(scripts['check:affected']).toMatch(/^turbo run (?:\S+ )*build(?: |$)/);
  });

  // The Check workflow runs these groups as parallel jobs; together they must be `npm run check`.
  it('splits into CI groups that run every task of `npm run check`', () => {
    const { scripts } = JSON.parse(read('package.json'));
    const GROUPS = [
      'check:typecheck',
      'check:lint',
      'check:test',
      'check:test-slow',
      'check:eslint-config',
      'check:root',
      'check:repo',
    ];
    // The tasks a script runs, without the turbo filters that only choose which workspaces.
    const tasksOf = (script) =>
      script
        .replace(/^turbo run /, '')
        .replace(/ --(filter=\S+|affected|concurrency=\d+)/g, '')
        .split(/\s+/);
    const grouped = new Set(GROUPS.flatMap((name) => tasksOf(scripts[name])));
    const workflow = read('.github/workflows/check.yml');

    expect([...grouped].sort()).toEqual([...new Set(tasksOf(scripts.check))].sort());
    // A task in two groups would run twice; only `test` is, in the three groups that split it.
    const everyTask = GROUPS.flatMap((name) => tasksOf(scripts[name]));
    const twice = everyTask.filter((task, i) => everyTask.indexOf(task) !== i);

    expect(twice).toEqual(['test', 'test']);

    // Any other group with a filter would silently skip workspaces.
    for (const name of ['check:typecheck', 'check:lint', 'check:root', 'check:repo']) {
      expect(scripts[name], `${name} must not filter workspaces`).not.toContain('--filter');
    }

    // The repo-wide checks are never filtered, by a script flag any more than by the matrix.
    expect(scripts['check:repo']).not.toContain('--affected');

    // `check:affected` is the local form of the same gate: the same tasks, filtered.
    const [filtered] = scripts['check:affected'].split('&&');

    expect(new Set(tasksOf(filtered.trim()))).toEqual(
      new Set(GROUPS.filter((name) => name !== 'check:repo').flatMap((n) => tasksOf(scripts[n]))),
    );

    const live = workflow.replace(/^\s*#.*$/gm, '');

    // Only the repo-wide group runs unfiltered; the others are filtered on a PR.
    expect(live).toMatch(/script: check:repo\n\s+affected: false/);

    for (const name of GROUPS.filter((group) => group !== 'check:repo')) {
      expect(live).toMatch(new RegExp(`script: ${name}\n\\s+affected: true`));
    }

    // Full history on a PR for `--affected`; strings, as a number 0 is falsy and `&& 0 || 1` is 1.
    expect(live).toContain("fetch-depth: ${{ github.event_name == 'pull_request' && '0' || '1' }}");
    // Without a base, turbo warns "unable to detect git range" and `--affected` runs everything.
    // The base comes in through env, never through the script text.
    expect(live).toContain(
      "TURBO_SCM_BASE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || '' }}",
    );
    // The turbo summary lives in the hidden `.turbo` folder, which upload-artifact skips unless
    // told otherwise; without this the diagnostic would silently upload nothing.
    expect(live).toContain("TURBO_RUN_SUMMARY: 'true'");
    expect(live).toContain('path: .turbo/runs');
    expect(live).toContain('include-hidden-files: true');
    // An artifact name may not contain a colon, which every `matrix.script` has.
    expect(live).toContain('name: turbo-summary-${{ matrix.name }}');
    // `npm ci` always runs, without the audit and fund network calls that made it take 48s instead
    // of 6s. `node_modules` itself is not cached: it would save 6s and add a cache to keep clean.
    expect(live).toMatch(/name: Install\n\s+run: npm ci --no-audit --no-fund\n/);
    expect(live).not.toContain('actions/cache/save');
    expect(live).not.toMatch(/^\s+(?:path: \|?\s*)?\S*node_modules\S*$/m);

    // Every action is pinned to a full commit SHA, in every workflow. Local (`./`) actions have no
    // ref to pin.
    for (const file of readdirSync(path.join(REPO_ROOT, '.github/workflows'))) {
      const uses = read(`.github/workflows/${file}`).match(/^\s*(?:- )?uses: \S+/gm) ?? [];

      for (const line of uses.filter((entry) => !entry.includes('uses: ./'))) {
        expect(line, `${file} must pin actions to a commit SHA`).toMatch(/@[0-9a-f]{40}$/);
      }
    }

    // Exactly one entry per group, so a duplicate unfiltered or filtered one can't slip in.
    expect(live.match(/^\s+script: /gm)).toHaveLength(GROUPS.length);
    // The whole step line: filtered only on a PR, so a push to main runs (and caches) every task.
    expect(live).toContain(
      "run: npm run ${{ matrix.script }}${{ matrix.affected && github.event_name == 'pull_request' && ' -- --affected' || '' }}",
    );
  });

  // A workspace no test group picks up would never be tested in CI, and one in two groups twice.
  it('runs the tests of every workspace in exactly one of the CI test groups', () => {
    const { scripts } = JSON.parse(read('package.json'));
    const tested = testedWorkspaces();
    const groups = ['check:test', 'check:test-slow', 'check:eslint-config'].map((script) =>
      filtersOf(scripts[script]),
    );
    const timesRun = (name) => groups.filter((filters) => picks(filters, name)).length;

    expect(tested.length).toBeGreaterThan(20);
    expect(tested.filter((name) => timesRun(name) !== 1)).toEqual([]);

    // A misspelt name in a filter would leave the workspace it meant in the wrong group.
    const filtered = groups.flat().map((filter) => filter.replace(/^!/, ''));

    expect(filtered.filter((name) => !tested.includes(name))).toEqual([]);
  });

  // With `^test` a test group would run the tests of everything its workspaces import, so the groups
  // would overlap; with no dependency at all a cached test would outlive a change in an import.
  it('runs only a group’s own tests, keyed on the sources they import', () => {
    const { tasks } = JSON.parse(read('turbo.json').replace(/^\s*\/\/.*$/gm, ''));

    expect(tasks.test.dependsOn).toEqual(['transit']);
    expect(tasks.transit).toEqual({ dependsOn: ['^transit'] });

    // Nothing orders the test runs now, and each starts its own workers: on a CI runner more than
    // two at once time the slow tests out.
    const { scripts } = JSON.parse(read('package.json'));

    for (const name of ['check:test', 'check:test-slow']) {
      expect(scripts[name]).toContain('--concurrency=2');
    }
  });

  // The branch rules require a check named `workspace tests`, which the split jobs are not.
  it('keeps the required `workspace tests` check as the sum of the check jobs', () => {
    const live = read('.github/workflows/check.yml').replace(/^\s*#.*$/gm, '');
    const [, summary] = live.split(/\n {2}workspace-tests:\n/);

    expect(summary).toContain('name: workspace tests\n');
    expect(summary).toContain('needs: check\n');
    // Without this it is skipped when a job fails, and GitHub counts a skipped check as passed.
    expect(summary).toContain('if: ${{ always() }}');
    expect(summary).toContain('RESULT: ${{ needs.check.result }}');
    expect(summary).toContain('run: test "$RESULT" = success');
  });

  it('connects the independent prompt check to the stop gate without report scoping', () => {
    const hook = read('.cursor/hooks/check-on-stop.mjs');

    expect(hook).toContain('promptReviewFailure({ scope, run: runNpmScript })');
    expect(hook).toContain('if (promptFailure) failures.push(promptFailure)');
    expect(hook).not.toContain('scoped(promptFailure)');
  });

  // A test that only reads its own package.json repeats what the layout check already holds
  // every workspace to (its name, its domain): it is a test count, not a check.
  it('has no test that only checks its own manifest', () => {
    const tests = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: isolatedGitEnv(),
    })
      .split('\n')
      // Git's index includes unstaged deletions; only existing tests can contain manifest checks.
      .filter(
        (file) =>
          /\/__tests__\/[^/]+\.test\.[cm]?[jt]s$/.test(file) &&
          existsSync(path.join(REPO_ROOT, file)),
      );
    const manifestOnly = tests.filter((file) => {
      const source = read(file);

      return (
        /package\.json/.test(source) &&
        !/^import .* from '\.\.?\//m.test(source) &&
        /toMatchObject\(\{ name:/.test(source)
      );
    });

    expect(manifestOnly, 'The layout check covers a manifest; test the code instead').toEqual([]);
  });
});
