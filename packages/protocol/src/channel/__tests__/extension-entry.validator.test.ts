import { describe, expect, it } from 'vitest';
import { MAX_EXTENSION_DATA_BYTES } from '../../extension/extension.constants.js';
import {
  MAX_NODE_ENTRIES,
  MAX_NODE_ENTRY_BYTES,
  MAX_NODE_STATUS_CHARS,
  MAX_NODE_TITLE_CHARS,
} from '../../node/node.constants.js';
import { nodeStatusSchema, nodeTitleSchema } from '../../node/node.validator.js';
import { channelEntrySchema, extensionEntryBodySchema } from '../channel.validator.js';

const entry = {
  channel: 'node-1',
  cursor: 's1',
  at: 5,
  type: 'notes.progress',
  version: 2,
  data: { done: 1 },
  text: 'one done',
};

const accepts = (fields: object) => channelEntrySchema.safeParse({ ...entry, ...fields }).success;

describe('an entry an extension wrote on its node’s channel', () => {
  it('is read with its type, version, data and text', () => {
    expect(channelEntrySchema.parse(entry)).toEqual(entry);
  });

  it('is numbered after the opened entry, on a numbered channel', () => {
    expect(accepts({ cursor: 's2' })).toBe(true);
    expect(accepts({ cursor: 's0' })).toBe(false);
    expect(accepts({ cursor: 'b4' })).toBe(false);
  });

  // `opened`, `closed` and every other built-in type have no dot, so an extension cannot write one.
  it.each(['opened', 'closed', 'updated', 'event', 'item', 'notes', 'Notes.row', 'notes.a.b'])(
    'cannot have the type %j',
    (type) => {
      expect(extensionEntryBodySchema.safeParse({ ...entry, type }).success).toBe(false);
    },
  );

  it.each(['agent.opened', 'command.x', 'service.x', 'tree.x', 'usage.x'])(
    'cannot be under the extension name the harness keeps: %s',
    (type) => {
      expect(accepts({ type })).toBe(false);
    },
  );

  it('holds text of 1 to 2,000 characters, a positive version and data of at most 16 KiB', () => {
    expect(accepts({ text: '' })).toBe(false);
    expect(accepts({ text: 'x'.repeat(2000) })).toBe(true);
    expect(accepts({ text: 'x'.repeat(2001) })).toBe(false);
    expect(accepts({ version: 0 })).toBe(false);
    expect(accepts({ data: 'x'.repeat(MAX_EXTENSION_DATA_BYTES) })).toBe(false);
    expect(accepts({ data: 'x'.repeat(MAX_EXTENSION_DATA_BYTES - 2) })).toBe(true);
  });

  it('is still read as one of the other entries when it names a built-in type', () => {
    expect(
      channelEntrySchema.safeParse({ ...entry, type: 'closed', state: 'completed' }).success,
    ).toBe(true);
  });
});

describe('the quota of a node and the title and status an extension sets', () => {
  it('is 1,000 entries and 1 MiB', () => {
    expect(MAX_NODE_ENTRIES).toBe(1_000);
    expect(MAX_NODE_ENTRY_BYTES).toBe(1_048_576);
  });

  it.each([
    ['a newline', 'a\nb'],
    ['an escape sequence', '\u001b[31mred'],
    ['a zero-width joiner', 'a\u200db'],
    ['only blanks', '   '],
  ])('refuses a title and a status with %s', (_what, text) => {
    expect(nodeTitleSchema.safeParse(text).success).toBe(false);
    expect(nodeStatusSchema.safeParse(text).success).toBe(false);
  });

  it('caps both at 200 characters', () => {
    expect(nodeTitleSchema.safeParse('x'.repeat(MAX_NODE_TITLE_CHARS)).success).toBe(true);
    expect(nodeTitleSchema.safeParse('x'.repeat(MAX_NODE_TITLE_CHARS + 1)).success).toBe(false);
    expect(nodeStatusSchema.safeParse('x'.repeat(MAX_NODE_STATUS_CHARS + 1)).success).toBe(false);
  });
});
