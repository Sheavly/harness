import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { CodeView } from '../code.component.js';
import { drawRaw, withoutOwnEscapes } from '../testing/draw-view.fake.js';
import { LOOKALIKE_PAYLOADS, strayLookalikes } from '../testing/lookalike-characters.fake.js';

type Code = ViewComponentOf<'code'>;

const WIDTHS = [20, 40, 80];
const COLOURS = [true, false];
const FIELDS = ['a code line', 'the title', 'the language', 'the attachment note'] as const;

type Field = (typeof FIELDS)[number];

/** A code component holding `payload` in the one place `field` names, ordinary text elsewhere. */
function codeWith(params: { field: Field; payload: string }): Code {
  const { field, payload } = params;

  if (field === 'the attachment note') {
    return { type: 'code', text: { attachment: `id${payload}` as never }, title: 'a.ts' };
  }

  return {
    type: 'code',
    text:
      field === 'a code line' ? `const a = "x"; // ${payload}\nlet b = ${payload};` : 'let b = 1;',
    language: field === 'the language' ? `ts${payload}` : 'ts',
    title: field === 'the title' ? `title ${payload}` : 'a.ts',
  };
}

function drawn(params: { component: Code; columns: number; colour: boolean }) {
  const { component, columns, colour } = params;
  const raw = drawRaw({ node: <CodeView component={component} />, columns, noColor: !colour });

  return { raw, shown: withoutOwnEscapes(raw) };
}

describe('CodeView draws invisible and lookalike characters as text', () => {
  describe.each(Object.entries(LOOKALIKE_PAYLOADS))('%s', (_class, payload) => {
    it.each(FIELDS)('in %s, at 20, 40 and 80 columns, with colour and without', (field) => {
      for (const columns of WIDTHS) {
        for (const colour of COLOURS) {
          const { shown } = drawn({
            component: codeWith({ field, payload }),
            columns,
            colour,
          });
          const where = `${field} at ${String(columns)} columns, colour ${String(colour)}`;

          expect(strayControls(shown), where).toEqual([]);
          expect(strayLookalikes(shown), where).toEqual([]);
        }
      }
    });
  });

  it('shows a no-break space, an ideographic space, a filler and a Braille blank as the chat never did', () => {
    const { shown } = drawn({
      component: { type: 'code', text: 'a\u00a0b\u3000c\u3164d\u2800e' },
      columns: 80,
      colour: true,
    });

    expect(shown).toContain('a b c\\u3164d\\u2800e');
  });

  it('cuts a run of 12 combining accents and of 10 Hangul vowels to two and a cut mark', () => {
    const accents = drawn({
      component: { type: 'code', text: `a${'\u0301'.repeat(12)}b` },
      columns: 80,
      colour: true,
    });
    const vowels = drawn({
      component: { type: 'code', text: `\u1100${'\u1161'.repeat(10)}b` },
      columns: 80,
      colour: false,
    });

    expect(accents.shown).toContain('a\u0301\u0301…b');
    expect(vowels.shown).toContain('\u1100\u1161\u1161…b');
  });

  it('keeps the highlighter colours, which are not escaped, over a line that holds such characters', () => {
    const { raw } = drawn({
      component: { type: 'code', language: 'ts', text: 'const a\u3164 = 1;' },
      columns: 80,
      colour: true,
    });

    expect(raw).toContain('\u001b[1mconst\u001b[22m');
    expect(stripVTControlCharacters(raw)).toContain('const a\\u3164 = 1;');
  });

  it('keeps every row within its columns when the lines hold such characters', () => {
    for (const columns of WIDTHS) {
      const { raw } = drawn({
        component: codeWith({
          field: 'a code line',
          payload: LOOKALIKE_PAYLOADS['Hangul fillers'] ?? '',
        }),
        columns,
        colour: false,
      });

      for (const row of raw.split('\n')) {
        expect(visibleWidth(row)).toBeLessThanOrEqual(columns);
      }
    }
  });
});
