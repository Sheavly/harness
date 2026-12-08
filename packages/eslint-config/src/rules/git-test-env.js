// A test that runs git passes an `env` with no `GIT_*` variable. A git hook or a `git rebase
// --exec` exports `GIT_DIR`, and a test that spawns git with the environment of the process that
// runs it points its `init`, `commit` and `worktree add` at the real repository instead of its
// temporary one. This reads the calls of `node:child_process` (`execFile`, `execFileSync`, `spawn`,
// `spawnSync`, `exec`, `execSync`: imported by name under any alias, through a namespace
// import, or promisified with `promisify`) whose command is `'git'` (or, for `exec`/`execSync`, a
// string starting `git `), in a test or a fake (by path, `isTestOrFake`, or a `*.fake.*` file),
// and reports one whose options are missing, have no `env`, or have an `env` that is the process
// environment: `process.env` (also `process['env']`, `globalThis.process.env`,
// `global.process.env`), `undefined`, an object spreading it, or `Object.assign` with it as a
// source. TypeScript casts, `!`, `satisfies`, `<T>x` and parentheses are looked through, on the
// command, the options and the `env`; so is a simple `const` of the same file (`const env =
// process.env`, `const opts = { env: process.env }`), resolved by scope.
//
// What it cannot see (each documented in docs/rules.md): an `env` or options that is a `let`, a
// parameter, an import or a call result (trusted: not known statically), a git run indirectly (the
// `run_command` tool, `testProcesses`, which strip `GIT_*` themselves), `require('child_process')`,
// a destructured namespace member, `import cp = require()`, a dynamic `import()`, `cp['spawnSync']`,
// a function passed on under another name, `execa`/`cross-spawn`, a command held in a variable or
// constant, `/usr/bin/git`, `sh -c 'git ...'`, `exec('cd x && git init')`, and other shell strings.
// Production code inherits the environment on purpose and is not read.

import { isTestOrFake } from '../test-paths.utils.js';
import { relativePath } from './relative-path.utils.js';

const MESSAGE =
  'A test that spawns git passes an `env` with no GIT_ variable: `env: isolatedGitEnv()` (`@sheavly/runtime/testing/git-env.fake`), or `spawnGit` from `scripts/__tests__/temp-repo.utils.mjs` in the root tests. A git hook or `git rebase --exec` exports GIT_DIR, so a git child that inherits the environment runs init, commit and worktree add against the real repository.';

const MODULES = new Set(['node:child_process', 'child_process']);
/** Take the command and its arguments, then the options. */
const SPAWNERS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync']);
/** Take a command line, then the options. */
const SHELLS = new Set(['exec', 'execSync']);
const FAKE_FILE = /\.fake\.[cm]?[jt]sx?$/;
const UNKNOWN = 'unknown';

function nameOf(node) {
  return node.type === 'Identifier' ? node.name : node.value;
}

const WRAPPERS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'ChainExpression',
]);
const GLOBAL_OBJECTS = new Set(['globalThis', 'global']);
const MAX_HOPS = 5;

/** The expression under TypeScript casts, `!` and `?.` (parentheses are not in the tree). */
function unwrap(node) {
  let current = node;

  while (current && WRAPPERS.has(current.type)) current = current.expression;

  return current;
}

/** Whether `node` is `object.name` or `object['name']`. */
function isMemberNamed(params) {
  const { node, name } = params;

  if (node?.type !== 'MemberExpression') return false;

  if (node.computed) return node.property.type === 'Literal' && node.property.value === name;

  return node.property.type === 'Identifier' && node.property.name === name;
}

/** `process`, `globalThis.process` or `global.process`. */
function isProcess(node) {
  const target = unwrap(node);

  if (target?.type === 'Identifier') return target.name === 'process';

  const holder = isMemberNamed({ node: target, name: 'process' }) && unwrap(target.object);

  return holder?.type === 'Identifier' && GLOBAL_OBJECTS.has(holder.name);
}

/** The initialiser of a simple `const x = ...` declared in this file, else undefined. */
function constInitOf(params) {
  const { name, scope } = params;
  let current = scope;

  while (current && !current.set.has(name)) current = current.upper;

  const definitions = current?.set.get(name).defs ?? [];
  const [definition] = definitions;
  const simple =
    definitions.length === 1 &&
    definition.type === 'Variable' &&
    definition.parent.kind === 'const' &&
    definition.node.id.type === 'Identifier';

  return simple ? definition.node.init : undefined;
}

/**
 * The expression a value stands for: casts removed, and a same-file `const` identifier replaced
 * by its initialiser (a few hops). Anything else comes back as it is.
 */
function resolveValue(params) {
  const { scope } = params;
  let node = unwrap(params.node);

  for (let hop = 0; hop < MAX_HOPS && node?.type === 'Identifier'; hop += 1) {
    const init = constInitOf({ name: node.name, scope });

    if (!init) break;

    node = unwrap(init);
  }

  return node;
}

function isProcessEnv(node) {
  const target = unwrap(node);

  return isMemberNamed({ node: target, name: 'env' }) && isProcess(target.object);
}

function isObjectAssign(node) {
  return (
    node.type === 'CallExpression' &&
    unwrap(node.callee)?.type === 'MemberExpression' &&
    unwrap(node.callee).object.type === 'Identifier' &&
    unwrap(node.callee).object.name === 'Object' &&
    isMemberNamed({ node: unwrap(node.callee), name: 'assign' })
  );
}

/**
 * The `env` a call gives the child is the environment of this process. `resolve` follows a
 * same-file `const` to its initialiser.
 */
function isInheritedEnv(params) {
  const { resolve } = params;
  const value = resolve(params.value);

  if (isProcessEnv(value)) return true;
  if (value.type === 'Identifier') return value.name === 'undefined';

  if (value.type === 'ObjectExpression') {
    return value.properties.some(
      (item) => item.type === 'SpreadElement' && isInheritedEnv({ value: item.argument, resolve }),
    );
  }

  // `Object.assign({}, process.env, extra)`: any source that is the environment copies it.
  return (
    isObjectAssign(value) &&
    value.arguments.some((arg) => isInheritedEnv({ value: arg.argument ?? arg, resolve }))
  );
}

function isEnvProperty(item) {
  return (
    item.type === 'Property' &&
    !item.computed &&
    ['Identifier', 'Literal'].includes(item.key.type) &&
    nameOf(item.key) === 'env'
  );
}

/** Whether an options object literal lets the child inherit the environment. */
function optionsInheritEnv(params) {
  const { options, resolve } = params;
  const envProperty = options.properties.find(isEnvProperty);

  if (envProperty) return isInheritedEnv({ value: envProperty.value, resolve });

  // A spread may carry an `env` of its own: not known here.
  return !options.properties.some((item) => item.type === 'SpreadElement');
}

/**
 * The options argument of a call: an object literal, `null` when there is none, or `UNKNOWN` for
 * what is not an object literal. With two arguments, `execFile('git', x)`, the second is the
 * argument list unless it is an object literal.
 */
function optionsOf(params) {
  const { api, args, resolve } = params;

  if (args.some((arg) => arg.type === 'SpreadElement')) return UNKNOWN;

  const second = args[1] && resolve(args[1]);
  const candidate = SHELLS.has(api) || second?.type === 'ObjectExpression' ? second : args[2];
  const value = candidate && resolve(candidate);

  if (!value || /Function/.test(value.type)) return null;

  return value.type === 'ObjectExpression' ? value : UNKNOWN;
}

/** The text a command argument starts with, and whether that is all of it. */
function commandText(command) {
  const node = unwrap(command);

  if (node?.type === 'Literal' && typeof node.value === 'string') {
    return { text: node.value, whole: true };
  }

  if (node?.type === 'TemplateLiteral') {
    return { text: node.quasis[0].value.cooked ?? '', whole: node.expressions.length === 0 };
  }

  return { text: '', whole: false };
}

function isGitCommand(params) {
  const { api, command } = params;
  const { text, whole } = commandText(command);

  if (whole && text === 'git') return true;

  return SHELLS.has(api) && text.startsWith('git ');
}

export const gitTestEnv = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { inheritedEnv: MESSAGE },
  },
  create(context) {
    const file = relativePath(context);

    if (!isTestOrFake(file) && !FAKE_FILE.test(file)) return {};

    const { sourceCode } = context;

    /** Local name -> the child_process function it is (an alias or a promisified one). */
    const functions = new Map();
    const namespaces = new Set();

    const apiOf = (node) => {
      if (node.type === 'Identifier') return functions.get(node.name);

      const isMember =
        node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier';

      if (!isMember || !namespaces.has(node.object.name)) return undefined;

      const name = nameOf(node.property);

      return SPAWNERS.has(name) || SHELLS.has(name) ? name : undefined;
    };
    const isPromisify = (callee) =>
      (callee.type === 'Identifier' && callee.name === 'promisify') ||
      (callee.type === 'MemberExpression' && nameOf(callee.property) === 'promisify');
    const bindingOf = (init) => {
      if (init?.type === 'CallExpression' && isPromisify(init.callee) && init.arguments[0]) {
        return apiOf(init.arguments[0]);
      }

      return init ? apiOf(init) : undefined;
    };

    return {
      ImportDeclaration(node) {
        if (!MODULES.has(node.source.value)) return;

        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier') {
            const imported = nameOf(specifier.imported);

            if (SPAWNERS.has(imported) || SHELLS.has(imported)) {
              functions.set(specifier.local.name, imported);
            }
          } else {
            namespaces.add(specifier.local.name);
          }
        }
      },
      VariableDeclarator(node) {
        const api = node.id.type === 'Identifier' ? bindingOf(node.init) : undefined;

        if (api) functions.set(node.id.name, api);
      },
      CallExpression(node) {
        const api = apiOf(node.callee);

        if (!api || !isGitCommand({ api, command: node.arguments[0] })) return;

        const resolve = (value) => resolveValue({ node: value, scope: sourceCode.getScope(node) });
        const options = optionsOf({ api, args: node.arguments, resolve });

        if (options === UNKNOWN) return;

        if (options === null || optionsInheritEnv({ options, resolve })) {
          context.report({ node, messageId: 'inheritedEnv' });
        }
      },
    };
  },
};
