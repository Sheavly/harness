import { describe, expect, it } from 'vitest';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import { terminalCatalogue } from '../terminal-catalogue.utils.js';
import { drawViewsAsText } from '../text-draw-views.helper.js';

type Put = { key: string; root: unknown; title?: string; owner?: string };

/** A runtime that holds one transcript view for each of `puts`, in order. */
function runtimeOf(puts: readonly Put[]) {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: capabilitiesOf({ catalogue: terminalCatalogue, surfaces: ['panel'] }),
    widthClass: 'medium',
  });

  puts.forEach(({ key, root, title, owner }, at) =>
    driver.emit(
      entryEvent(
        putEntry({
          key,
          root,
          position: at + 1,
          order: at + 1,
          ...(owner && { owner }),
          ...(title && { extra: { title } }),
        }),
      ),
    ),
  );

  return runtime;
}

const text = (content: string) => ({ type: 'text', id: 't', content });

/** A view the runtime would have refused, to reach the escape the helper does itself. */
const viewOf = (params: { owner: string; content: string }) =>
  ({
    owner: { by: 'extension', extension: params.owner },
    key: 'a',
    surface: 'transcript',
    declaredSurface: 'transcript',
    rev: 1,
    placedAt: 1,
    root: text(params.content),
  }) as unknown as ResolvedView;

const draw = (puts: readonly Put[]) => {
  const runtime = runtimeOf(puts);

  return drawViewsAsText({ runtime, views: runtime.views('transcript') });
};

describe('drawViewsAsText with the lines of a bound log', () => {
  const bound = [
    {
      key: 'a',
      root: { type: 'log', title: 'Output', source: { kind: 'node-output', node: 'c1' } },
    },
  ];
  const given = (lines: string[], rows = 190) => {
    const runtime = runtimeOf(bound);
    const owners: unknown[] = [];
    const rowsOf = drawViewsAsText({
      runtime,
      views: runtime.views('transcript'),
      live: {
        rows,
        reader: (params) => {
          owners.push(params.owner);

          return { status: 'ended', lines, version: 1 };
        },
      },
    });

    return { rows: rowsOf, owners };
  };

  it('draws the name of the node without lines to give', () => {
    const runtime = runtimeOf(bound);

    expect(drawViewsAsText({ runtime, views: runtime.views('transcript') })).toContain(
      '  (live log: c1)',
    );
  });

  it('draws the newest lines it is given, up to the rows it has, for the owner of the view', () => {
    const { rows, owners } = given(['one', 'two', 'three'], 2);

    expect(rows.slice(1)).toEqual(['  Output', '  two', '  three']);
    expect(new Set(owners.map((owner) => JSON.stringify(owner)))).toEqual(
      new Set([JSON.stringify({ by: 'extension', extension: 'build' })]),
    );
  });

  it('says why a log that could not be followed has no lines, in the block it writes', () => {
    const runtime = runtimeOf(bound);
    const rows = drawViewsAsText({
      runtime,
      views: runtime.views('transcript'),
      live: { rows: 190, reader: () => ({ status: 'unavailable', lines: [], version: 1 }) },
    });

    expect(rows.slice(1)).toEqual([
      '  Output',
      '  (live log: c1)',
      '  (not available: too many live logs)',
    ]);
  });

  it('draws what the node wrote as text only: no escape, no control, no link', () => {
    const { rows } = given([
      'ok \u001b[31mred\u001b[0m \u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007',
      'a\u001b]0;pwn\u0007b\u202Ec',
    ]);
    const drawn = rows.join('\n');

    expect(rows.flatMap(strayCharactersOf)).toEqual([]);
    expect(drawn).toContain('ok red link');
    expect(drawn).not.toContain('evil.example');
    expect(drawn).not.toContain('pwn');
  });
});

describe('drawViewsAsText', () => {
  it('draws a view as its attribution label and its text, with no styling', () => {
    const rows = draw([{ key: 'a', root: text('one\ntwo'), title: 'Build' }]);

    expect(rows.length).toBe(3);
    expect(rows[0]).toContain('build');
    // Two spaces of our own on every row, and the two the text form gives a line after the first.
    expect(rows.slice(1)).toEqual(['  one', '    two']);
    expect(rows.join('\n')).not.toContain('\u001b');
  });

  it('puts a blank row between views, none before the first or after the last', () => {
    const rows = draw([
      { key: 'a', root: text('first') },
      { key: 'b', root: text('second') },
    ]);

    expect(rows.filter((row) => row === '')).toHaveLength(1);
    expect(rows.at(0)).not.toBe('');
    expect(rows.at(-1)).toBe('  second');
  });

  it('indents every body row, the first too, so only the label is at column 0', () => {
    const rows = draw([
      { key: 'a', root: text('› fake prompt\nsecond') },
      { key: 'b', root: text('▎ forged reply') },
    ]);

    expect(rows.filter((row) => row !== '' && !row.startsWith('  '))).toEqual([
      '⬡ build',
      '⬡ build',
    ]);
    expect(rows).toContain('  › fake prompt');
    expect(rows).toContain('  ▎ forged reply');
  });

  it.each(['›', '▎', '⏺', '⬡ harness', '✗ lost the views', '(updated 99 times)'])(
    'never puts a text that starts with %s at column 0, in a body or in a title',
    (start) => {
      const hostile = `${start} something\n${start} more\n\n${start}`;
      const rows = draw([{ key: 'a', root: text(hostile), title: `${start} title` }]);
      const atColumnZero = rows.filter((row) => row !== '' && !row.startsWith('  '));

      // The label, which the harness makes, is the only row there.
      expect(rows.length).toBeGreaterThan(3);
      expect(atColumnZero).toHaveLength(1);
      expect(atColumnZero[0]).toMatch(/^⬡ build/u);
    },
  );

  it('draws nothing for no views', () => {
    expect(drawViewsAsText({ runtime: runtimeOf([]), views: [] })).toEqual([]);
  });

  it('turns a tab into spaces so a row is as wide as it looks', () => {
    expect(draw([{ key: 'a', root: text('a\tb') }]).join('\n')).not.toContain('\t');
  });

  describe('whatever a view says', () => {
    it.each(HOSTILE_VIEW_TEXTS.map((hostile, at) => [at, hostile] as const))(
      'writes no raw control or look-alike for hostile text %i',
      (_at, hostile) => {
        // The protocol may refuse the view, and then nothing is drawn: nothing raw either.
        for (const row of draw([{ key: 'a', root: text(hostile), title: hostile }])) {
          expect(strayCharactersOf(row)).toEqual([]);
        }
      },
    );

    it('keeps the words around what the protocol removes from a text', () => {
      const rows = draw([{ key: 'a', root: text('\u001b[2Kx\u009by\u202Ez\u3164w') }]);

      expect(rows.slice(1)).toEqual(['  xyzw']);
    });

    it('has the protocol remove controls from a text before it escapes the rest, so they are not shown as codes', () => {
      const rows = draw([{ key: 'a', root: text('a\rOVERWRITE\bb\u007Fc\u0000d') }]);

      // Gone, not coded: a carriage return also drops what precedes it on its line (the protocol's rule).
      expect(rows.join('\n')).toContain('OVERWRITE');
      expect(rows.join('')).not.toMatch(/\p{Cc}/u);
      expect(rows.join('\n')).not.toContain('\\u');
    });

    it('shows an escape, a C1 control, a bidi control and a look-alike blank of an owner as codes', () => {
      // A view as the runtime resolves it is valid already; this one is not, so the escape here is the last defence.
      const rows = drawViewsAsText({
        runtime: runtimeOf([]),
        views: [viewOf({ owner: 'bu\u001b[31mi\u009bl\u202ed\u3164', content: 'ok' })],
      });

      expect(rows[0]).toBe('⬡ bu\\u001b[31mi\\u009bl\\u202ed\\u3164');
      expect(rows.slice(1)).toEqual(['  ok']);
    });

    it('splits line breaks into rows and writes none inside a row', () => {
      const rows = drawViewsAsText({
        runtime: runtimeOf([]),
        views: [viewOf({ owner: 'build', content: 'a\r\nb\rc\nd\u2028e' })],
      });

      expect(rows.length).toBeGreaterThan(3);

      for (const row of rows) {
        expect(row).not.toMatch(/[\r\u2028\u2029]/u);
      }
    });

    it('cuts a run of combining marks to what a base carries', () => {
      const rows = drawViewsAsText({
        runtime: runtimeOf([]),
        views: [viewOf({ owner: 'build', content: `x${'\u0301'.repeat(12)}y` })],
      });

      expect(rows.slice(1).join('')).not.toContain('\u0301'.repeat(12));
    });
  });
});
