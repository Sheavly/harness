import {
  BUILT_IN_NODE_ID_PREFIXES,
  COUNTER_NODE_ID_PATTERN,
  EXTENSION_NODE_ID_PREFIX,
} from './node.constants.js';

function isBuiltInKind(kind: string): kind is keyof typeof BUILT_IN_NODE_ID_PREFIXES {
  return Object.hasOwn(BUILT_IN_NODE_ID_PREFIXES, kind);
}

/**
 * The text of the id of the node numbered `counter` in a conversation: its kind's letter and the
 * number, such as `a1` or `c4`. The node registry parses it with `nodeIdSchema` to make the id.
 * `counter` is a whole number from 1 of at most 15 digits, which `counterOfNodeId` reads back; the
 * registry's own counter, which starts at 1 and only goes up, always is. Any `kind` that is not
 * built in is a kind an extension contributes.
 */
export function nodeIdTextFor(params: { kind: string; counter: number }): string {
  const { kind, counter } = params;
  const prefix = isBuiltInKind(kind) ? BUILT_IN_NODE_ID_PREFIXES[kind] : EXTENSION_NODE_ID_PREFIX;

  return `${prefix}${String(counter)}`;
}

/**
 * The counter of an id the node registry minted, or none for any other id: a UUID a conversation
 * stored before ids were short, or a name a test chose. A reopened conversation reads the stored
 * channel names with it to find where its counter goes on.
 */
export function counterOfNodeId(id: string): number | undefined {
  const digits = COUNTER_NODE_ID_PATTERN.exec(id)?.[1];

  if (digits === undefined) return undefined;

  return Number(digits);
}
