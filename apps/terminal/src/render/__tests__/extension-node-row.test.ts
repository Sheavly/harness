import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ExtensionNodeCard } from '../../transcript/transcript.types.js';
import { extensionNodeRow } from '../extension-node.utils.js';
import { EXTENSION_NODE_FIELD_MAX } from '../render.constants.js';

function card(params: { title: string; text: string }): ExtensionNodeCard {
  return {
    id: nodeIdSchema.parse('node-1'),
    kind: 'lint.check',
    state: 'running',
    ...params,
  };
}

describe('extensionNodeRow', () => {
  it('leaves out a text that only repeats the title, even when the title is cut at its cap', () => {
    const title = 'a very long title '.repeat(10);
    const row = extensionNodeRow(card({ title, text: title }));

    expect(title.length).toBeGreaterThan(EXTENSION_NODE_FIELD_MAX);
    expect(row.title.endsWith('…')).toBe(true);
    expect(row.preview).toBe('');
  });

  it('leaves out a text that repeats the title with other white space', () => {
    expect(extensionNodeRow(card({ title: 'one two', text: 'one\n two ' })).preview).toBe('');
  });

  it('keeps a text that says something else', () => {
    const row = extensionNodeRow(card({ title: 'lint', text: 'checked 12 files' }));

    expect(row.preview).toBe('checked 12 files');
  });
});
