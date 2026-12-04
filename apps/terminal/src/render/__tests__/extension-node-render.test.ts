import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { recordingChat } from '../../chat/testing/chat-session.fake.js';
import type { ExtensionNodeCard } from '../../transcript/transcript.types.js';
import { createChatLook } from '../chat-look.utils.js';
import { extensionLine } from '../extension-node.utils.js';
import { logLook } from '../log-look.utils.js';
import { EXTENSION_NODE_FIELD_MAX, EXTENSION_NODE_PREVIEW_MAX } from '../render.constants.js';

const ESCAPE = String.fromCodePoint(27);
const COLOUR_CODE = new RegExp(`${ESCAPE}\\[\\d+m`, 'g');
const RAW_HAZARD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** What the look itself painted is removed, so anything hazardous left came from the node. */
const unpainted = (output: string) => output.replaceAll(COLOUR_CODE, '');

const card = (overrides: Partial<ExtensionNodeCard> = {}): ExtensionNodeCard => ({
  id: nodeIdSchema.parse('ext-1'),
  kind: 'lint.check',
  title: 'Lint the repo',
  state: 'running',
  text: 'Lint the repo',
  ...overrides,
});

/** The widest a row can be: the four capped fields, and the words and marks between them. */
const ROW_MAX = 3 * EXTENSION_NODE_FIELD_MAX + EXTENSION_NODE_PREVIEW_MAX + 60;

describe.each([
  { name: 'chat', look: createChatLook() },
  { name: 'log', look: logLook },
])('a node of a kind the terminal does not know, drawn by the $name look', ({ look }) => {
  /** Hears each node as the chat does, in order; the rows it wrote, painting removed. */
  function rowsOf(...nodes: ExtensionNodeCard[]): string[] {
    const chat = recordingChat({ look });

    for (const node of nodes) chat.session.hear({ type: 'extension_node', node });

    return unpainted(chat.output())
      .split('\n')
      .filter((line) => line !== '');
  }

  it('is a row with its title, its kind as a label and its state', () => {
    const [row, ...rest] = rowsOf(card());

    expect(rest).toEqual([]);
    expect(row).toContain('Lint the repo');
    expect(row).toContain('lint.check');
    expect(row).toContain('running');
  });

  it.each(['completed', 'failed', 'cancelled', 'lost'] as const)(
    'says it is %s once it ended',
    (state) => {
      expect(rowsOf(card({ state })).join('')).toContain(state);
    },
  );

  it('adds its status text and a preview of its text', () => {
    const [row] = rowsOf(card({ status: 'half way', text: 'Five of ten files checked' }));

    expect(row).toContain('half way');
    expect(row).toContain('Five of ten files checked');
  });

  it('leaves out a text that only repeats the title', () => {
    const [row] = rowsOf(card());

    expect(row?.split('Lint the repo')).toHaveLength(2);
  });

  it('draws a row for each change of the node, in order', () => {
    const rows = rowsOf(
      card(),
      card({ status: 'half way' }),
      card({ state: 'completed', status: 'all clean' }),
    );

    expect(rows).toHaveLength(3);
    expect(rows[2]).toContain('completed');
    expect(rows[2]).toContain('all clean');
  });

  it('shows no data and no id', () => {
    const [row] = rowsOf(card());

    expect(row).not.toContain('ext-1');
  });

  describe('with third-party text', () => {
    const hostile = {
      ansi: `Clear${ESCAPE}[2J${ESCAPE}[31mfake prompt> `,
      newline: 'first\n✓ t1 completed\n\nlast',
      bidi: 'safe\u202Eevil.exe',
      zeroWidth: 'a\u200Bb\u200Dc\uFEFFd',
      tags: `tag${String.fromCodePoint(0xe0041)}${String.fromCodePoint(0xe0042)}ged`,
      control: 'bell\u0007null\u0000c1\u009B',
      separators: 'line\u2028para\u2029end',
      huge: 'x'.repeat(10_000),
      emptyText: '',
    };

    it.each(Object.entries(hostile))(
      'draws a %s title, status and text as one escaped line within the caps',
      (_name, value) => {
        const rows = rowsOf(
          card({ title: value, status: value, text: value }),
          card({ kind: `ext.${value}`, title: 'x', status: value, text: value, state: 'failed' }),
        );

        expect(rows).toHaveLength(2);

        for (const row of rows) {
          expect(RAW_HAZARD.test(row)).toBe(false);
          expect(row.length).toBeLessThanOrEqual(ROW_MAX);
        }
      },
    );

    it('shows the escapes where the hazards were, never the characters', () => {
      const [row] = rowsOf(card({ title: hostile.bidi, text: hostile.ansi }));

      expect(row).toContain('safe\\u202eevil.exe');
      expect(row).toContain('Clear\\u001b[2J\\u001b[31mfake prompt>');
    });

    it('draws a newline as a space, so a text cannot imitate another line of output', () => {
      const [row, ...rest] = rowsOf(card({ text: hostile.newline }));

      expect(rest).toEqual([]);
      expect(row).toContain('first ✓ t1 completed last');
    });

    it('marks a cut with an ellipsis', () => {
      // The text differs from the title, or the row would leave it out as a repeat of it.
      const [row] = rowsOf(
        card({ title: hostile.huge, status: hostile.huge, text: `${hostile.huge} and more` }),
      );

      expect(row?.split('…')).toHaveLength(4);
    });
  });
});

describe('extensionLine', () => {
  it('keeps a text within its cap as it is', () => {
    expect(extensionLine({ text: 'abc', max: 3 })).toBe('abc');
  });

  it('cuts a longer text to the cap, the ellipsis included', () => {
    expect(extensionLine({ text: 'abcdef', max: 4 })).toBe('abc…');
  });

  it('counts an escape by what is drawn and never cuts one in half', () => {
    const line = extensionLine({ text: '\u202E'.repeat(50), max: 20 });

    expect(line.length).toBeLessThanOrEqual(20);
    expect(line).toBe(`${'\\u202e'.repeat(3)}…`);
  });

  it('never splits an emoji', () => {
    const line = extensionLine({ text: '😀'.repeat(10), max: 4 });

    expect(line).toBe('😀…');
  });

  it('is empty for white space', () => {
    expect(extensionLine({ text: ' \n\t ', max: 10 })).toBe('');
  });
});
