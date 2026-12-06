import {
  EXTENSION_NAME_PATTERN,
  QUALIFIED_NAME_PATTERN,
} from '@sheavly/protocol/extension/extension.constants';
import { BASE_INSTRUCTIONS_SECTION } from '../instructions/instructions.constants.js';
import { CONTROL_CHARACTERS, CORE_NAMESPACE, MAX_ECHOED_NAME } from './manifest.constants.js';
import type { Problem } from './manifest.types.js';

/**
 * `name` made safe to put in a message: control and format characters become spaces and what is
 * past a few dozen characters is cut. A name comes from a file and can hold terminal escapes.
 */
export function echoable(name: string): string {
  const points = Array.from(name.replace(CONTROL_CHARACTERS, ' '));

  return points.length > MAX_ECHOED_NAME
    ? `${points.slice(0, MAX_ECHOED_NAME).join('')}…`
    : points.join('');
}

/** The names that appear more than once in `list`, reported at each repeat. */
export function repeats(params: { path: string[]; list: readonly string[] }): Problem[] {
  const { path, list } = params;

  return list.flatMap((name, index) =>
    list.indexOf(name) === index
      ? []
      : [{ path: [...path, index], message: `"${echoable(name)}" is listed twice` }],
  );
}

/**
 * The names outside `<extension>.`, reported at each one. A trailing `*` is a wildcard, so it is
 * the part before the `*` that must be inside the namespace.
 */
export function outsideNamespace(params: {
  path: string[];
  list: readonly string[];
  extension: string;
}): Problem[] {
  const { path, list, extension } = params;

  return list.flatMap((name, index) =>
    (name.endsWith('*') ? name.slice(0, -1) : name).startsWith(`${extension}.`)
      ? []
      : [
          {
            path: [...path, index],
            message: `"${echoable(name)}" must start with "${extension}."`,
          },
        ],
  );
}

/**
 * What may stand before the `*` of a work kind wildcard: `<extension>.` and then any number of
 * words each followed by a dot (`lint.`, `lint.deep.`), built from the protocol's name rule.
 */
function wildcardPrefixPattern(): RegExp {
  const word = EXTENSION_NAME_PATTERN.source.slice(1, -1);

  return new RegExp(`^${word}\\.(?:${word}\\.)*$`, 'u');
}

/**
 * Whether a work kind has the shape of a node kind, which is what it becomes: `<extension>.<name>`
 * as the protocol names one. A wildcard (a trailing `*`) must be a prefix of such a name. An entry
 * with a `*` anywhere else is not judged here: the wildcard check refuses it.
 */
function hasNodeKindShape(entry: string): boolean {
  if (entry.includes('*') && !entry.endsWith('*')) return true;

  return entry.endsWith('*')
    ? wildcardPrefixPattern().test(entry.slice(0, -1))
    : QUALIFIED_NAME_PATTERN.test(entry);
}

/**
 * The work kinds inside the extension's namespace that are not named as a node kind is: a work
 * kind becomes a node kind. The entry is not echoed, since it may hold control characters.
 */
export function workKindShapeProblems(params: {
  path: string[];
  list: readonly string[];
  extension: string;
}): Problem[] {
  const { path, list, extension } = params;

  const message =
    'a work kind is named <extension>.<name>, in lower-case words joined by hyphens (a wildcard ends in "*" after <extension>. and any number of such words, each followed by a dot)';

  return list
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => name.startsWith(`${extension}.`) && !hasNodeKindShape(name))
    .map(({ index }) => ({ path: [...path, index], message }));
}

/**
 * The wildcard entries that are not allowed: a `*` is only valid as the last character, as a
 * prefix wildcard (`project-hooks.*`). A bare `*`, which matches every name, is only for
 * `hooks`, whose names a project's own files may choose.
 */
export function wildcardProblems(params: {
  path: string[];
  list: readonly string[];
  allowBare: boolean;
}): Problem[] {
  const { path, list, allowBare } = params;

  return list.flatMap((name, index) => {
    const at = [...path, index];
    const stars = name.split('*').length - 1;

    if (stars === 0) return [];

    if (stars > 1 || !name.endsWith('*')) {
      return [
        {
          path: at,
          message: `"${echoable(name)}": a "*" is only allowed once, as the last character`,
        },
      ];
    }

    if (name === '*' && !allowBare) {
      return [{ path: at, message: 'a bare "*" is only allowed in hooks; give a prefix' }];
    }

    return [];
  });
}

/** The reserved replacement-base label, which no section may be named. */
export function reservedNameProblems(params: {
  path: string[];
  list: readonly string[];
}): Problem[] {
  const { path, list } = params;

  return list.flatMap((name, index) =>
    name === BASE_INSTRUCTIONS_SECTION
      ? [
          {
            path: [...path, index],
            message: `"${name}": a name here cannot be "${BASE_INSTRUCTIONS_SECTION}", which is reserved for a replacement base`,
          },
        ]
      : [],
  );
}

/**
 * The names in the core's own namespace (`core.image`): what the core provides is the app's to
 * register, so no extension may name a contribution as if it were the core's, whatever its own name.
 */
export function coreNamespaceProblems(params: {
  path: string[];
  list: readonly string[];
}): Problem[] {
  const { path, list } = params;

  return list.flatMap((name, index) =>
    name.startsWith(`${CORE_NAMESPACE}.`)
      ? [
          {
            path: [...path, index],
            message: `"${echoable(name)}" is in the "${CORE_NAMESPACE}." namespace, which is the core's own`,
          },
        ]
      : [],
  );
}

/** Every name containing a `*`: a section matches by exact name, so no wildcard is allowed. */
export function exactNameProblems(params: { path: string[]; list: readonly string[] }): Problem[] {
  const { path, list } = params;

  return list
    .map((name, index): Problem => ({
      path: [...path, index],
      message: `"${echoable(name)}": a name here cannot contain "*"`,
    }))
    .filter((_problem, index) => list[index]?.includes('*'));
}
