// The license check (part of `npm run layout`): every third-party package a shipped workspace
// needs at run time has a permissive license. It walks package-lock.json from each workspace whose
// domain is not `tooling` (the lint and build tools are not shipped) through `dependencies` and
// `optionalDependencies`, resolving each name the way Node does (the nearest `node_modules`), and
// reports a package with no license or one outside ALLOWED. A dependency is a decision, so a new
// license is added here, in review, with the reason.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { listWorkspaces } from '../packages/eslint-config/src/layout.utils.js';

/** The licenses the run-time closure may hold (SPDX identifiers): permissive ones only. */
const ALLOWED_LICENSES = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD'];

/** The domain whose workspaces are build and lint tools, not shipped. */
const TOOLING_DOMAIN = 'tooling';

/** The lock entry `name` resolves to from the package at `from`, by Node's nearest-`node_modules` rule. */
function resolveEntry(params) {
  const { lock, from, name } = params;
  const parts = from === '' ? [] : from.split('/node_modules/');
  const bases = [];

  for (let length = parts.length; length >= 0; length -= 1) {
    bases.push(parts.slice(0, length).join('/node_modules/'));
  }

  for (const base of bases) {
    const key = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`;

    if (lock.packages[key]) return key;
  }

  return undefined;
}

/** Whether an SPDX expression of `OR` and `AND` (parentheses ignored) holds only allowed licenses. */
export function isAllowedLicense(expression) {
  const bare = expression.replaceAll(/[()]/gu, '');

  return bare
    .split(' AND ')
    .every((all) => all.split(' OR ').some((any) => ALLOWED_LICENSES.includes(any.trim())));
}

/**
 * Every package a non-tooling workspace needs at run time, as `[key, entry]` of the lock, links
 * followed and workspaces themselves left out.
 */
function runTimeClosure(params) {
  const { lock, workspaceDirs } = params;
  const visited = new Set();
  const queue = [...workspaceDirs];

  while (queue.length > 0) {
    const key = queue.pop();
    const linked = lock.packages[key];
    const real = linked?.link ? linked.resolved : key;
    const entry = lock.packages[real];

    if (!entry || visited.has(real)) continue;

    visited.add(real);

    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const found = resolveEntry({ lock, from: real, name });

      if (found) queue.push(found);
    }
  }

  // A workspace's own entry is not under node_modules; what is, is a third-party package.
  return [...visited]
    .filter((key) => key.includes('node_modules/'))
    .map((key) => [key, lock.packages[key]]);
}

/** One problem per package of the closure whose license is missing or not allowed. */
export function licenseProblems(params) {
  const { lock, workspaceDirs } = params;

  return runTimeClosure({ lock, workspaceDirs }).flatMap(([key, entry]) => {
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);

    if (!entry.license) {
      return [
        `package-lock.json: ${name}@${entry.version} declares no license, and a shipped workspace needs it at run time. Refuse it, or (after reading its LICENSE file) say why it is acceptable in scripts/licenses.mjs.`,
      ];
    }

    if (isAllowedLicense(entry.license)) return [];

    return [
      `package-lock.json: ${name}@${entry.version} is ${entry.license}, which scripts/licenses.mjs does not allow in what a shipped workspace needs at run time (permissive licenses only: ${ALLOWED_LICENSES.join(', ')}). Choose another library.`,
    ];
  });
}

/** The lock's keys of the repo's non-tooling workspaces. */
function shippedWorkspaceDirs(root) {
  return listWorkspaces(root)
    .filter(({ manifest }) => manifest.sheavly?.domain !== TOOLING_DOMAIN)
    .map(({ dir }) => path.relative(root, dir).split(path.sep).join('/'));
}

/** Every license problem of the repo at `root`, read from its package-lock.json. */
export function findLicenseProblems(params) {
  const { root } = params;
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

  return licenseProblems({ lock, workspaceDirs: shippedWorkspaceDirs(root) });
}
