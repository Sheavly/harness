// The license check (part of `npm run layout`): every third-party package a shipped workspace
// needs at run time has a permissive license. It walks package-lock.json from each workspace whose
// domain is not `tooling` (the lint and build tools are not shipped) through `dependencies` and
// `optionalDependencies`, resolving each name the way Node does (the nearest `node_modules`), and
// reports a package with no license or one outside ALLOWED. A dependency is a decision, so a new
// license is added here, in review, with the reason.
//
// Limit: the licenses of code BUNDLED inside a package (PDF.js inside unpdf) are invisible to a
// lockfile check. They are recorded by hand in extensions/pdf/docs/design.md and, for a package
// that bundles code, machine-readably in OVERRIDES below.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

/**
 * Licenses the lock cannot see, by `package@version`: the effective license, with the reason. The
 * entry only matches that exact version, so an upgrade fails the check until the bundled
 * licenses are vetted again and the entry is updated.
 */
const OVERRIDES = {
  'unpdf@2.2.3': {
    license: 'MIT AND Apache-2.0 AND BSD-3-Clause',
    reason:
      'unpdf is MIT but bundles PDF.js (Apache-2.0, with BSD-3-Clause parts), see extensions/pdf/docs/design.md',
  },
};

/**
 * A license a package may hold beyond ALLOWED_LICENSES, by the names it applies to. Each is one
 * license id for packages of exactly these names, so nothing else of that license, and no other
 * license of these packages, is let through. A new entry is a decision made in review, with the
 * reason: the harness's own code is never linked to what is excepted here.
 */
const LICENSE_EXCEPTIONS = [
  {
    // sharp's prebuilt binaries: libvips (LGPL-3.0-or-later) and the per-platform packages that
    // carry it (Apache-2.0 for the wrapper, LGPL for the library inside). Both are named in full by
    // platform, so a look-alike name is not covered.
    names: /^@img\/sharp-(libvips-)?(darwin|linux|linuxmusl|win32|wasm32)(-[a-z0-9]+)?$/u,
    license: 'LGPL-3.0-or-later',
    reason:
      'libvips is LGPL-3.0-or-later, loaded by sharp as an unmodified shared library the user may replace; the image-scale extension runs it in a worker thread and no code of this repository is linked into it, see extensions/image-scale/docs/design.md',
  },
];

/** The licenses an exception allows for the package called `name`, as SPDX ids. */
function exceptedLicenses(name) {
  return LICENSE_EXCEPTIONS.filter(({ names }) => names.test(name)).map(({ license }) => license);
}

/** Splits an SPDX expression into parentheses, `AND`, `OR` and license ids (`X WITH Y` is one id). */
function tokenize(expression) {
  const tokens = expression.match(/[()]|[^\s()]+/gu) ?? [];
  const merged = [];

  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].toUpperCase() === 'WITH' && merged.length > 0) {
      merged[merged.length - 1] += ` WITH ${tokens[i + 1] ?? ''}`;
      i += 1;
    } else {
      merged.push(tokens[i]);
    }
  }

  return merged;
}

/** Evaluates `tokens` from `cursor.at` as `or := and (OR and)*`, `and := atom (AND atom)*`. */
function evaluateOr(tokens, cursor) {
  let result = evaluateAnd(tokens, cursor);

  while (tokens[cursor.at]?.toUpperCase() === 'OR') {
    cursor.at += 1;
    // Evaluated first so the operands are always consumed: no short circuit.
    const next = evaluateAnd(tokens, cursor);

    result = result || next;
  }

  return result;
}

function evaluateAnd(tokens, cursor) {
  let result = evaluateAtom(tokens, cursor);

  while (tokens[cursor.at]?.toUpperCase() === 'AND') {
    cursor.at += 1;

    const next = evaluateAtom(tokens, cursor);

    result = result && next;
  }

  return result;
}

function evaluateAtom(tokens, cursor) {
  const token = tokens[cursor.at];

  cursor.at += 1;

  if (token === '(') {
    const inner = evaluateOr(tokens, cursor);

    if (tokens[cursor.at] !== ')') return false;

    cursor.at += 1;

    return inner;
  }

  return token !== undefined && cursor.allowed.includes(token);
}

/**
 * Whether an SPDX expression is satisfied by ALLOWED_LICENSES plus `extra` (the licenses an
 * exception allows for one package): `AND` needs every side allowed, `OR` any one side, `AND`
 * binds tighter than `OR`. A malformed expression is not allowed.
 */
export function isAllowedLicense(expression, extra = []) {
  const tokens = tokenize(expression);
  const cursor = { at: 0, allowed: [...ALLOWED_LICENSES, ...extra] };
  const result = evaluateOr(tokens, cursor);

  return result && cursor.at === tokens.length;
}

/** The license of a lock entry as one SPDX expression, or undefined when it declares none usable. */
function declaredLicense(entry) {
  const { license, licenses } = entry;

  if (typeof license === 'string' && license !== '') return license;

  if (typeof license?.type === 'string') return license.type;

  if (Array.isArray(licenses)) {
    const types = licenses.map((one) => (typeof one === 'string' ? one : one?.type));

    // The deprecated array lists alternatives to choose from.
    if (types.length > 0 && types.every((type) => typeof type === 'string')) {
      return `(${types.join(' OR ')})`;
    }
  }

  return undefined;
}

/** Whether the installed package at lock `key` has a LICENSE file, found under `root`. */
function hasLicenseFile(root, key) {
  const dir = path.join(root, key);

  return existsSync(dir) && readdirSync(dir).some((file) => /^licen[cs]e/iu.test(file));
}

/** The names an entry needs: dependencies, optional ones, and peers not marked optional. */
function requiredNames(entry) {
  const peers = Object.keys(entry.peerDependencies ?? {}).filter(
    (name) => entry.peerDependenciesMeta?.[name]?.optional !== true,
  );

  return [...Object.keys({ ...entry.dependencies, ...entry.optionalDependencies }), ...peers];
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

    for (const name of requiredNames(entry)) {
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
  const { lock, workspaceDirs, hasLicenseFile: hasFile = () => false } = params;

  return runTimeClosure({ lock, workspaceDirs }).flatMap(([key, entry]) => {
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const problem = packageProblem({ name, entry, licenseFile: hasFile(key) });

    return problem ? [`package-lock.json: ${name}@${entry.version} ${problem}`] : [];
  });
}

/** What is wrong with one package, as text continuing "name@version ", or undefined when nothing. */
function packageProblem(params) {
  const { name, entry, licenseFile } = params;
  const override = OVERRIDES[`${name}@${entry.version}`];
  const stale = Object.keys(OVERRIDES).some((id) => id.startsWith(`${name}@`));

  if (!override && stale) {
    return `is installed at a version scripts/licenses.mjs has no override for (it records bundled licenses a lockfile cannot show). Re-vet the licenses bundled in this version, then update OVERRIDES.`;
  }

  const license = override?.license ?? declaredLicense(entry);

  if (!license && licenseFile) {
    return `declares no license in its manifest but ships a LICENSE file. Read it and add an OVERRIDES entry in scripts/licenses.mjs with the reason, or refuse the package; a license is not guessed.`;
  }

  if (!license) {
    return `declares no license, and a shipped workspace needs it at run time. Refuse it, or (after reading its LICENSE file) say why it is acceptable in scripts/licenses.mjs.`;
  }

  if (isAllowedLicense(license, exceptedLicenses(name))) return undefined;

  return `is ${license}, which scripts/licenses.mjs does not allow in what a shipped workspace needs at run time (permissive licenses only: ${ALLOWED_LICENSES.join(', ')}). Choose another library.`;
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

  return licenseProblems({
    lock,
    workspaceDirs: shippedWorkspaceDirs(root),
    hasLicenseFile: (key) => hasLicenseFile(root, key),
  });
}
