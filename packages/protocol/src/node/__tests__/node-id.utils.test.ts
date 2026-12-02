import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_NODE_ID_PREFIXES,
  CONVERSATION_CHANNEL_NAMES,
  EXTENSION_NODE_ID_PREFIX,
  MAX_NODE_COUNTER,
  MAX_NODE_ID_CHARS,
} from '../node.constants.js';
import { counterOfNodeId, nodeIdTextFor } from '../node-id.utils.js';
import { nodeIdSchema } from '../node.validator.js';

const KINDS = [
  ['an agent', 'agent', 'a'],
  ['a command', 'command', 'c'],
  ['a service', 'service', 's'],
  ['a kind an extension adds', 'notes.sync', 'x'],
] as const;

describe('the id of a node', () => {
  it.each(KINDS)('is the letter of %s and its number', (_name, kind, letter) => {
    expect(nodeIdTextFor({ kind, counter: 7 })).toBe(`${letter}7`);
  });

  it.each(KINDS)('for %s is a node id the schema accepts', (_name, kind) => {
    for (const counter of [1, 9, 10, 123_456, 999_999_999_999_999]) {
      const text = nodeIdTextFor({ kind, counter });

      expect(nodeIdSchema.parse(text)).toBe(text);
      expect(text.length).toBeLessThanOrEqual(MAX_NODE_ID_CHARS);
    }
  });

  it.each(KINDS)('for %s gives its counter back', (_name, kind) => {
    for (const counter of [1, 2, 10, 4_096, 999_999_999_999_999]) {
      expect(counterOfNodeId(nodeIdTextFor({ kind, counter }))).toBe(counter);
    }
  });

  it('has a letter of its own for each built-in kind, and one for every extension kind', () => {
    const letters = [...Object.values(BUILT_IN_NODE_ID_PREFIXES), EXTENSION_NODE_ID_PREFIX];

    expect(new Set(letters).size).toBe(letters.length);
  });

  it('can be read back up to MAX_NODE_COUNTER, and the number after it cannot', () => {
    const last = nodeIdTextFor({ kind: 'agent', counter: MAX_NODE_COUNTER });
    const past = nodeIdTextFor({ kind: 'agent', counter: MAX_NODE_COUNTER + 1 });

    expect(counterOfNodeId(last)).toBe(MAX_NODE_COUNTER);
    expect(counterOfNodeId(past)).toBeUndefined();
    expect(nodeIdSchema.safeParse(past).success).toBe(true);
  });

  it('is never the name of one of the conversation’s own channels', () => {
    for (const name of CONVERSATION_CHANNEL_NAMES) expect(counterOfNodeId(name)).toBeUndefined();
  });
});

describe('the counter of an id', () => {
  it('is read from the letters the registry uses and from no other', () => {
    const used = new Set([...Object.values(BUILT_IN_NODE_ID_PREFIXES), EXTENSION_NODE_ID_PREFIX]);

    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      expect(counterOfNodeId(`${letter}1`) !== undefined).toBe(used.has(letter));
    }
  });

  it.each([
    ['a UUID a conversation stored earlier', '3f2b8c1e-5d4a-4e7b-9c0d-1a2b3c4d5e6f'],
    ['a name a test chose', 'node-1'],
    ['a counter of zero', 'a0'],
    ['a counter with a leading zero', 'a01'],
    ['a letter with no counter', 'a'],
    ['a counter with no letter', '12'],
    ['a counter that is not whole', 'a1.5'],
    ['a counter followed by text', 'a1x'],
    ['an upper-case letter', 'A1'],
    ['a counter of sixteen digits, which would not be read back exactly', 'a1234567890123456'],
    ['an empty id', ''],
  ])('is none for %s', (_name, id) => {
    expect(counterOfNodeId(id)).toBeUndefined();
  });
});
