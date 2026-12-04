// The layout check (`npm run layout`, part of `npm run check`): the workspaces on disk hold
// together as the layout reads them (packages/eslint-config/src/layout.utils.js): each has a
// domain, is named `@sheavly/<folder>`, and depends on no app, and a generic one on no coding one;
// an extension depends on the host only in its tests (a dev dependency).
// Every workspace also has an `eslint.config.js` calling `baseConfig`, a `tsconfig.json`
// extending `tsconfig.base.json` with `rootDir: "src"`, a `tsconfig.build.json` referencing
// exactly the workspaces it depends on (and a `build` script that runs it, which the gate runs),
// and source of its own. And TypeScript
// lives only in a workspace's `src/`, apart from what `NOT_SOURCE` lists and why. Every workspace
// has a README.md and a docs/ folder the README links each file of. The workspace
// graph in docs/overview.md is the one drawn from the workspaces (`graph.mjs`), and no other doc
// draws its own; nothing names the root `src/` from before the split, and code names no issue
// (`stale-references.mjs`); and every code reference in AGENTS.md and the skills names code that
// exists (`rule-references.mjs`); and a router skill's guides are linked, mapped in its
// harness.json and cover every workspace (`skill-guides.mjs`); and every package a shipped
// workspace needs at run time has a permissive license (`licenses.mjs`). Lint runs the same checks on each workspace's files; this one also covers a
// workspace with no source.
//
//   node scripts/check-layout.mjs   prints each problem and exits 1, or exits 0
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { brokenLinkProblems } from './doc-links.mjs';
import { copiedGraphProblems, generatedProblems } from './graph.mjs';
import { findLicenseProblems } from './licenses.mjs';
import { ruleReferenceProblems } from './rule-references.mjs';
import { skillGuideProblems } from './skill-guides.mjs';
import { staleReferenceProblems } from './stale-references.mjs';
import { NOT_SOURCE } from '../packages/eslint-config/src/layout.js';
import { harnessPlugin } from '../packages/eslint-config/src/plugin.js';
import {
  isStraySource,
  layoutProblems,
  listWorkspaces,
  readLayout,
  STRAY_SOURCE,
} from '../packages/eslint-config/src/layout.utils.js';

/** A tsconfig (JSON with comments), or null when it isn't there. */
function readTsconfig(file) {
  if (!existsSync(file)) return null;

  const { config, error } = ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf8'));

  if (error) return { unreadable: ts.flattenDiagnosticMessageText(error.messageText, '\n') };

  return config;
}

function configProblems(params) {
  const { workspace } = params;
  const at = (file) => path.join(workspace.dir, file);
  const problems = [];
  const eslintConfig = at('eslint.config.js');

  if (!existsSync(eslintConfig) || !readFileSync(eslintConfig, 'utf8').includes('baseConfig(')) {
    problems.push(
      `${workspace.relative}: eslint.config.js must call baseConfig({ tsconfigRootDir: import.meta.dirname }) from @sheavly/eslint-config.`,
    );
  }

  const tsconfig = readTsconfig(at('tsconfig.json'));

  if (!tsconfig || tsconfig.unreadable) {
    problems.push(
      `${workspace.relative}: tsconfig.json is missing or unreadable${tsconfig ? `: ${tsconfig.unreadable}` : ''}.`,
    );
  } else {
    if (!String(tsconfig.extends ?? '').endsWith('tsconfig.base.json')) {
      problems.push(
        `${workspace.relative}: tsconfig.json must extend the root tsconfig.base.json.`,
      );
    }

    if (tsconfig.compilerOptions?.rootDir !== 'src') {
      problems.push(
        `${workspace.relative}: tsconfig.json must set "rootDir": "src", so an import from outside the workspace is a type error.`,
      );
    }
  }

  return problems;
}

/** Whether the workspace at `dir` (relative to the root) has source files of its own. */
function hasSource(params) {
  const { files, dir } = params;
  const src = `${dir.split(path.sep).join('/')}/src/`;

  return files.some((file) => file.startsWith(src) && /\.[cm]?[jt]s$/.test(file));
}

/**
 * `tsc -b` builds a workspace after the ones its `tsconfig.build.json` references, so those are
 * exactly its runtime dependencies on other workspaces (`dependsOn`), as the scaffold writes them.
 * A missing one builds against a stale `dist/`; an extra one is a dependency nobody declared. A
 * workspace with no source yet is skipped: the scaffold references its planned dependencies, and
 * installs each with its first import.
 */
function referenceProblems(params) {
  const { root, layout, files } = params;

  return Object.entries(layout).flatMap(([name, entry]) => {
    const config = readTsconfig(path.join(root, entry.dir, 'tsconfig.build.json'));

    if (!config || config.unreadable || !hasSource({ files, dir: entry.dir })) return [];

    const referenced = (config.references ?? []).map(({ path: ref }) =>
      path.posix.normalize(path.posix.join(entry.dir, path.posix.dirname(ref))),
    );
    const wanted = entry.dependsOn.map((dep) => layout[dep].dir);
    const missing = wanted.filter((dir) => !referenced.includes(dir));
    const extra = referenced.filter((dir) => !wanted.includes(dir));

    return [
      ...missing.map(
        (dir) =>
          `${entry.dir}/tsconfig.build.json: add a reference to ${dir}, which ${name} depends on, so tsc -b builds it first.`,
      ),
      ...extra.map(
        (dir) =>
          `${entry.dir}/tsconfig.build.json: drop the reference to ${dir}: ${name} doesn't depend on it at runtime (add it to dependencies if its source imports it).`,
      ),
    ];
  });
}

/** The script every workspace with a `tsconfig.build.json` runs for `npm run build`. */
const BUILD_SCRIPT = 'tsc -b tsconfig.build.json';

/**
 * The gate runs the `build` task of every workspace that has one, and turbo skips a workspace
 * without the script without a word, so a workspace with a build config and no script would
 * escape the check that its build compiles.
 */
function buildScriptProblems(params) {
  const { root, layout, files } = params;

  return Object.values(layout).flatMap((entry) => {
    const hasBuildConfig = existsSync(path.join(root, entry.dir, 'tsconfig.build.json'));

    if (!hasBuildConfig || !hasSource({ files, dir: entry.dir })) return [];

    const manifest = JSON.parse(readFileSync(path.join(root, entry.dir, 'package.json'), 'utf8'));

    if (manifest.scripts?.build === BUILD_SCRIPT) return [];

    return [
      `${entry.dir}/package.json: set "scripts.build" to "${BUILD_SCRIPT}": the gate builds every workspace with a tsconfig.build.json, and turbo skips one without that script.`,
    ];
  });
}

/** TypeScript files outside every workspace's `src/`, apart from what `NOT_SOURCE` lists. */
function strayProblems(params) {
  const { workspaces, files, notSource } = params;

  return files
    .filter((file) => isStraySource({ workspaces, file, notSource }))
    .map((file) => `${file}: ${STRAY_SOURCE}`);
}

/**
 * Which backend a run uses is the UI's choice: a package takes a `Provider` and never depends at
 * runtime on one that holds model backends (`*.adapter.ts` files, read from the files). Tests may
 * use them as dev dependencies, to drive the real code.
 */
function providerProblems(params) {
  const { root, workspaces, layout, files } = params;
  const relativeOf = (workspace) => path.relative(root, workspace.dir).split(path.sep).join('/');
  const backends = new Set(
    workspaces
      .filter((workspace) =>
        files.some(
          (file) =>
            file.startsWith(`${relativeOf(workspace)}/src/`) && file.endsWith('.adapter.ts'),
        ),
      )
      .map(({ name }) => name),
  );

  return Object.entries(layout)
    .filter(([, entry]) => entry.kind !== 'app')
    .flatMap(([name, entry]) =>
      entry.dependsOn
        .filter((dependency) => backends.has(dependency))
        .map(
          (dependency) =>
            `${name} depends on ${dependency}, which holds the model backends: which backend a run uses is the UI's choice. Take a Provider as an option, and let the app build it (make it a dev dependency if only tests need it).`,
        ),
    );
}

const HOST = '@sheavly/host';
/** Every manifest field that makes a package a run-time edge of the workspace that lists it. */
const RUN_TIME_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];

/**
 * An extension takes its contract from `@sheavly/extension` and never depends at run time on the
 * host, the app's own wiring; its tests may, as a dev dependency, to build a harness. Optional and
 * peer dependencies ship with the package too, so they count as run-time ones.
 */
function extensionHostProblems(params) {
  const { workspaces, layout } = params;

  return workspaces
    .filter(({ name }) => layout[name].kind === 'extension')
    .flatMap(({ name, manifest }) =>
      RUN_TIME_FIELDS.filter((field) => manifest[field]?.[HOST] !== undefined).map(
        (field) =>
          `${name} lists ${HOST} under ${field}: an extension takes the contract from @sheavly/extension and may use the host only in its tests. Move ${HOST} to devDependencies.`,
      ),
    );
}

/**
 * Every workspace documents itself in two layers: its README.md, the first place to look (what it
 * is for, its public API, an example), and its docs/ folder, which goes deeper. The README links
 * every doc in docs/, so none is left where nobody finds it.
 */
function docsProblems(params) {
  const { root, workspaces, files } = params;

  return workspaces.flatMap((workspace) => {
    const dir = path.relative(root, workspace.dir).split(path.sep).join('/');
    const readme = `${dir}/README.md`;
    const docs = files.filter((file) => file.startsWith(`${dir}/docs/`) && file.endsWith('.md'));

    if (!files.includes(readme) || !existsSync(path.join(root, readme))) {
      return [
        `${readme} is missing: a workspace's README is the first place someone looks. Say what it is for, show its public API and an example, and link its docs/.`,
      ];
    }

    if (docs.length === 0) {
      return [
        `${dir}/docs/ is missing or empty: put what goes beyond the README there (how it works, how to extend it), one topic per file, linked from the README.`,
      ];
    }

    const text = readFileSync(path.join(root, readme), 'utf8');

    return docs
      .filter((doc) => !text.includes(`(${doc.slice(dir.length + 1)}`))
      .map(
        (doc) => `${readme} doesn't link ${doc.slice(dir.length + 1)}: list it under "## Docs".`,
      );
  });
}

/** A workspace with no source of its own: nothing to typecheck, test or import yet. */
function emptyProblems(params) {
  const { root, workspaces, files } = params;

  return workspaces
    .filter((workspace) => !hasSource({ files, dir: path.relative(root, workspace.dir) }))
    .map(
      (workspace) =>
        `${workspace.relative}: has no source yet. Add its first module, ${workspace.relative}/src/<module>/<module>.<kind>.ts, with its tests in <module>/__tests__/; a workspace with nothing in it is dead weight.`,
    );
}

/** Every layout problem in the repo at `root`, given its tracked and untracked `files`. */
export function findLayoutProblems(params) {
  const { root, files, notSource = NOT_SOURCE } = params;
  const workspaces = listWorkspaces(root);
  const layout = readLayout({ root });

  return [
    ...layoutProblems(layout).map((problem) => `${problem}.`),
    ...workspaces.flatMap((workspace) => configProblems({ workspace })),
    ...referenceProblems({ root, layout, files }),
    ...buildScriptProblems({ root, layout, files }),
    ...emptyProblems({ root, workspaces, files }),
    ...docsProblems({ root, workspaces, files }),
    ...providerProblems({ root, workspaces, layout, files }),
    ...extensionHostProblems({ workspaces, layout }),
    ...strayProblems({ workspaces, files, notSource }),
  ];
}

/**
 * The repo's own words: the generated graph is current, nothing else draws one, nothing names
 * the layout before the split or promises what an issue will do, and the rule files name only
 * code that exists.
 */
export function findGraphProblems(params) {
  const { root, files } = params;

  return [
    ...generatedProblems(root),
    ...copiedGraphProblems({ root, files }),
    ...brokenLinkProblems({ root, files }),
    ...staleReferenceProblems({ root, files }),
    ...ruleReferenceProblems({ root, files }),
    ...skillGuideProblems({ root, files, ruleNames: Object.keys(harnessPlugin.rules) }),
  ].filter(Boolean);
}

function listRepoFiles(root) {
  const result = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);

  return result.stdout.split('\n').filter(Boolean);
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, '..');
  const files = listRepoFiles(root);
  const problems = [
    ...findLayoutProblems({ root, files }),
    ...findGraphProblems({ root, files }),
    ...findLicenseProblems({ root }),
  ];

  for (const problem of problems) console.error(problem);

  process.exit(problems.length === 0 ? 0 : 1);
}
