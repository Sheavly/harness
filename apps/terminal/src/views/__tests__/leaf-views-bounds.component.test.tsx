import { visibleWidth } from '@earendil-works/pi-tui';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { CodeView } from '../code.component.js';
import { DividerView } from '../divider.component.js';
import { ImageView } from '../image.component.js';
import { LinkView } from '../link.component.js';
import { ProgressView } from '../progress.component.js';
import { TextView } from '../text.component.js';
import { drawRaw, drawRows, withoutOwnEscapes } from '../testing/draw-view.fake.js';

const WIDTHS = [20, 30, 60, 80, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';
const ATTACHMENT = attachmentRefSchema.parse('0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b');

/** One hostile instance of every leaf component: its text is `HOSTILE` wherever the wire lets an author put text. */
function hostileViews(text: string): Record<string, ReactNode> {
  return {
    text: <TextView component={{ type: 'text', tone: 'danger', content: text }} />,
    'text runs': (
      <TextView
        component={{
          type: 'text',
          content: [
            { text, tone: 'warning', strong: true, em: true },
            { text, code: true },
            { text, href: { url: 'https://example.com/a' } },
          ],
        }}
      />
    ),
    code: (
      <CodeView
        component={{
          type: 'code',
          language: 'ts',
          title: text,
          text: `${text}\nconst a = "${text}";`,
        }}
      />
    ),
    link: <LinkView component={{ type: 'link', label: text, to: { view: 'a.b' } }} />,
    'link url': (
      <LinkView component={{ type: 'link', label: text, to: { url: 'https://example.com/a' } }} />
    ),
    progress: (
      <ProgressView component={{ type: 'progress', value: 0.4, label: text, state: 'running' }} />
    ),
    image: <ImageView component={{ type: 'image', alt: text, attachment: ATTACHMENT }} />,
    divider: <DividerView />,
  };
}

/** Whether `raw` holds a character that must never reach a terminal: a control, bidi or zero-width one, a line separator, half a surrogate pair. */
function holdsStrayCharacter(raw: string): boolean {
  return strayControls(raw).length > 0 || raw.includes('\u2028') || /[\uD800-\uDFFF]/u.test(raw);
}

describe.each(WIDTHS)('every leaf view at %i columns', (columns) => {
  it('draws no row wider than the columns, whatever it is given', () => {
    for (const [name, node] of Object.entries(hostileViews(HOSTILE))) {
      for (const row of drawRows({ node, columns })) {
        expect(visibleWidth(row), `${name}: ${row}`).toBeLessThanOrEqual(columns);
      }
    }
  });

  it('draws no row wider than the columns for text of 100,000 characters', () => {
    for (const [name, node] of Object.entries(hostileViews('word '.repeat(20_000)))) {
      for (const row of drawRows({ node, columns })) {
        expect(visibleWidth(row), name).toBeLessThanOrEqual(columns);
      }
    }
  });

  it.each([false, true])(
    'shows hostile text as visible codes, never raw (noColor %s)',
    (noColor) => {
      for (const [name, node] of Object.entries(hostileViews(HOSTILE))) {
        const raw = withoutOwnEscapes(drawRaw({ node, columns, noColor }));

        expect(holdsStrayCharacter(raw), name).toBe(false);
      }
    },
  );
});

describe('leaf views given 100,000 characters', () => {
  it('draw them within a time budget and cut the text with …', () => {
    const huge = `x${'abc def '.repeat(12_500)}`;
    const started = performance.now();

    for (const [name, node] of Object.entries(hostileViews(huge))) {
      const text = drawRows({ node, columns: 40 }).join('\n');

      if (name !== 'divider') expect(text, name).toContain('…');
    }

    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('draw a single 100,000-character word in a bounded number of rows', () => {
    const rows = drawRows({
      node: <TextView component={{ type: 'text', content: 'w'.repeat(100_000) }} />,
      columns: 20,
    });

    expect(rows.length).toBeLessThan(300);
  });
});

describe('the escapes of the hostile text', () => {
  it('are named in the rows: the reader sees what was sent', () => {
    const text = drawRows({
      node: <TextView component={{ type: 'text', content: HOSTILE }} />,
      columns: 120,
    }).join('');

    for (const code of [
      '\\u001b',
      '\\u0007',
      '\\u202e',
      '\\u200b',
      '\\u2066',
      '\\u0085',
      '\\u0000',
    ]) {
      expect(text).toContain(code);
    }
  });
});
