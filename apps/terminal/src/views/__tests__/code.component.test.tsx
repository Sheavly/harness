import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { strayControls, withoutSgr } from '../../markdown/testing/terminal-escapes.fake.js';
import { CodeView } from '../code.component.js';
import { drawRaw, drawRows } from '../testing/draw-view.fake.js';

type Code = ViewComponentOf<'code'>;

const SOURCE = 'const a: number = 1; // one\nlet s = "x";\nfunction f() { return 2; }';

function codeRows(params: { component: Partial<Code> & { text: Code['text'] }; columns?: number }) {
  const { component, columns = 80 } = params;

  return drawRows({ node: <CodeView component={{ type: 'code', ...component }} />, columns });
}

describe('CodeView', () => {
  it('draws numbered rows of the code, with no fence', () => {
    const rows = codeRows({ component: { text: SOURCE, language: 'ts' } });

    expect(rows).toEqual(
      ['1│ const a: number = 1; // one', '2│ let s = "x";', '3│ function f() { return 2; }'].map(
        (row) => ` ${row}`,
      ),
    );
    expect(rows.join('\n')).not.toContain('```');
  });

  it('starts counting at startLine, widening the number column to fit, and marks highlighted lines', () => {
    const rows = codeRows({
      component: { text: SOURCE, startLine: 9, highlight: [{ from: 10, to: 10 }] },
    });

    expect(rows).toEqual([
      '  9│ const a: number = 1; // one',
      '▌10│ let s = "x";',
      ' 11│ function f() { return 2; }',
    ]);
  });

  it('draws the title above the code', () => {
    const rows = codeRows({ component: { text: 'x', title: 'a.ts' } });

    expect(rows[0]).toBe('a.ts');
    expect(rows).toHaveLength(2);
  });

  it('highlights a language it knows with the existing highlighter, and only escapes the rest', () => {
    const known = drawRaw({
      node: <CodeView component={{ type: 'code', language: 'ts', text: SOURCE }} />,
      columns: 80,
    });
    const unknown = drawRaw({
      node: <CodeView component={{ type: 'code', language: 'nolang', text: SOURCE }} />,
      columns: 80,
    });

    expect(known).toContain('\u001b[1mconst\u001b[22m');
    expect(unknown).not.toContain('\u001b[');
  });

  it('draws no colour codes under NO_COLOR, the text the same', () => {
    const node = <CodeView component={{ type: 'code', language: 'ts', text: SOURCE }} />;
    const plain = drawRaw({ node, columns: 80, noColor: true });

    expect(plain).not.toContain('\u001b[');
    expect(plain.split('\n')[0]).toBe(drawRows({ node, columns: 80 })[0]);
  });

  it('draws at most 40 rows, then says how many lines were left out', () => {
    const text = Array.from({ length: 100 }, (_, at) => `line ${String(at + 1)}`).join('\n');
    const rows = codeRows({ component: { text } });

    expect(rows).toHaveLength(41);
    expect(rows[39]).toContain('line 40');
    expect(rows[40]).toBe('… 60 more lines not shown');
  });

  it('draws code kept in an attachment as a note, never fetched', () => {
    const rows = codeRows({
      component: { text: { attachment: '0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b' as never } },
    });

    expect(rows).toEqual(['[code in attachment:0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b, not shown]']);
  });

  it.each([20, 30, 60, 80, 120])(
    'cuts a long line with … and never wraps it, at %i columns',
    (columns) => {
      const rows = codeRows({ component: { text: `${'x'.repeat(500)}\nshort` }, columns });

      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain('…');
      expect(visibleWidth(rows[0] ?? '')).toBeLessThanOrEqual(columns);
    },
  );

  it('wraps a long line over a few rows when asked, and still cuts it', () => {
    const rows = codeRows({ component: { text: 'y'.repeat(500), wrap: true }, columns: 30 });

    expect(rows.length).toBeGreaterThan(1);
    expect(rows.length).toBeLessThanOrEqual(4);
    expect(rows.join('')).toContain('…');
  });

  it('shows escape sequences in code as codes, in the highlighted text too', () => {
    const raw = drawRaw({
      node: (
        <CodeView
          component={{ type: 'code', language: 'ts', text: 'const a = "\u001b]0;x\u0007\u202E";' }}
        />
      ),
      columns: 80,
    });
    const own = withoutSgr({ text: raw });

    expect(strayControls(own)).toEqual([]);
    expect(own).toContain('\\u001b');
  });

  it('reads only the lines it draws: a text of 48,000 characters is fast', () => {
    const started = performance.now();

    codeRows({ component: { text: 'const a = 1;\n'.repeat(3600), language: 'ts' } });

    expect(performance.now() - started).toBeLessThan(2000);
  });
});
