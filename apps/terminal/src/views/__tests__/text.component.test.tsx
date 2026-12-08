import { describe, expect, it } from 'vitest';
import { TONES } from '@sheavly/protocol/view/view.constants';
import { TextView } from '../text.component.js';
import { drawRows } from '../testing/draw-view.fake.js';

const MODES = [
  { name: 'default', noColor: false, theme: 'default' },
  { name: 'NO_COLOR', noColor: true, theme: 'default' },
  { name: 'colourblind', noColor: false, theme: 'colorblind' },
  { name: 'colourblind with NO_COLOR', noColor: true, theme: 'colorblind' },
] as const;

describe('TextView tones', () => {
  it.each(MODES)('tells all seven tones apart by their text alone ($name)', (mode) => {
    const drawn = TONES.map((tone) =>
      drawRows({
        node: <TextView component={{ type: 'text', content: 'same words', tone }} />,
        columns: 40,
        ...mode,
      }).join('\n'),
    );

    expect(new Set(drawn).size).toBe(TONES.length);
  });

  it.each(MODES)('tells the tones of runs apart by their text alone ($name)', (mode) => {
    const drawn = TONES.map((tone) =>
      drawRows({
        node: (
          <TextView
            component={{ type: 'text', content: [{ text: 'same' }, { text: 'words', tone }] }}
          />
        ),
        columns: 40,
        ...mode,
      }).join('\n'),
    );

    expect(new Set(drawn).size).toBe(TONES.length);
  });

  it('draws the mark of each tone before the text, none for neutral', () => {
    const first = (tone: (typeof TONES)[number]) =>
      drawRows({
        node: <TextView component={{ type: 'text', content: 'x', tone }} />,
        columns: 40,
        noColor: true,
      })[0];

    expect(first('danger')).toBe('✗ x');
    expect(first('success')).toBe('✓ x');
    expect(first('warning')).toBe('⚠ x');
    expect(first('info')).toBe('ℹ x');
    expect(first('accent')).toBe('▸ x');
    expect(first('muted')).toBe('· x');
    expect(first('neutral')).toBe('x');
  });
});

describe('TextView', () => {
  it('draws a string as it is, and a line break as a row', () => {
    const rows = drawRows({
      node: <TextView component={{ type: 'text', content: 'one\ntwo' }} />,
      columns: 40,
    });

    expect(rows).toEqual(['one', 'two']);
  });

  it('draws runs in order, code between backticks without colour', () => {
    const rows = drawRows({
      node: (
        <TextView
          component={{
            type: 'text',
            content: [{ text: 'run ' }, { text: 'npm test', code: true }, { text: ' now' }],
          }}
        />
      ),
      columns: 40,
      noColor: true,
    });

    expect(rows).toEqual(['run `npm test` now']);
  });

  it('draws a run with a destination as its words and the destination', () => {
    const rows = drawRows({
      node: (
        <TextView
          component={{
            type: 'text',
            content: [
              { text: 'see ' },
              { text: 'the docs', href: { url: 'https://example.com/docs' } },
              { text: ' first' },
            ],
          }}
        />
      ),
      columns: 80,
    });

    expect(rows).toEqual(['see the docs <https://example.com/docs> first']);
  });

  it('keeps a `truncate` text to one row per line, cut with …', () => {
    const rows = drawRows({
      node: (
        <TextView component={{ type: 'text', content: 'long '.repeat(30), wrap: 'truncate' }} />
      ),
      columns: 30,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('…');
  });
});
