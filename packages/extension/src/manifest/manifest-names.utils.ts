import {
  EXTENSION_NAME_PATTERN,
  QUALIFIED_NAME_PATTERN,
} from '@sheavly/protocol/extension/extension.constants';
import { CONTROL_CHARACTERS, MAX_ECHOED_NAME } from './manifest.constants.js';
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
