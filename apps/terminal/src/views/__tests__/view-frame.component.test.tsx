import { stripVTControlCharacters } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import { renderToString, Text } from 'ink';
import { describe, expect, it } from 'vitest';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import { createPalette, defaultPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { terminalBlock } from '../safe-lines.utils.js';
import { ViewEnvironment } from '../view-environment.component.js';
import { terminalFrame } from '../view-frame.component.js';
import { ViewText } from '../view-text.component.js';

type Drawn = {
  /** `'harness'` is the harness; any other name an extension (`'harness'` too, with `extension`). */
  owner: string;
  extension?: boolean;
  title?: string;
  body?: string;
  columns: number;
};

/** A view as the frame draws it, ANSI stripped, one string per row. */
function rowsOf(params: Drawn): string[] {
  const { owner, extension = owner !== 'harness', title, body = 'body text', columns } = params;
  const attribution = attributionOf({
    owner: extension ? { by: 'extension', extension: owner } : { by: 'harness' },
    ...(title !== undefined && { title }),
  });
  const drawn = renderToString(
    <ViewEnvironment columns={columns} palette={defaultPalette} noColor={false}>
      {terminalFrame({ attribution, children: <ViewText text={terminalBlock(body)} /> })}
    </ViewEnvironment>,
    { columns },
  );

  return stripVTControlCharacters(drawn).split('\n');
}

/** The rows with every space gone, so a name Ink wrapped over rows can be looked for whole. */
function joined(rows: string[]): string {
  return rows.join('').replace(/\s/g, '');
}

/** The characters of `text` that must never reach a terminal raw: escape, bell, bidi override and isolate, zero-width, NEL. */
function rawCharactersIn(text: string): string[] {
  const forbidden = new Set(['\u001b', '\u0007', '\u202E', '\u200B', '\u2066', '\u0085']);

  return Array.from(text).filter((character) => forbidden.has(character));
}

const WIDTHS = [20, 30, 40, 80, 120];
const LONG_OWNER = 'a-rather-long-extension-name';

describe('the attribution frame', () => {
  it.each(WIDTHS)('draws no row wider than %i columns, whatever the view says', (columns) => {
    const rows = rowsOf({
      owner: LONG_OWNER,
      title: 'T'.repeat(300),
      body: 'x'.repeat(500),
      columns,
    });

    for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(columns);
  });

  it.each(WIDTHS)('never cuts the owner, at %i columns', (columns) => {
    const rows = rowsOf({ owner: LONG_OWNER, title: 'A long title '.repeat(40), columns });

    expect(joined(rows)).toContain(`⬡${LONG_OWNER}`);
  });

  it.each([20, 30, 40])(
    'cuts the title with … and keeps the owner whole at %i columns',
    (columns) => {
      const rows = rowsOf({ owner: 'ci-runner', title: 'Pipeline '.repeat(50), columns });
      const header = rows.filter((row) => !row.startsWith('│'));

      expect(joined(header)).toContain('⬡ci-runner');
      expect(header.join('')).toContain('…');
      expect(header.length).toBeLessThanOrEqual(4);
    },
  );

  it('keeps a title that fits whole, on the header row', () => {
    const [header] = rowsOf({ owner: 'ci-runner', title: 'Pipeline', columns: 80 });

    expect(header?.trim()).toBe('⬡ ci-runner — Pipeline');
  });

  it('puts every body row behind the gutter, wrapped rows and rows after a line break included', () => {
    const rows = rowsOf({ owner: 'ci-runner', body: `first\n${'w'.repeat(70)}`, columns: 30 });
    const body = rows.slice(1).filter((row) => row.trim() !== '');

    expect(body.length).toBeGreaterThan(2);
    for (const row of body) expect(row.startsWith('│ ')).toBe(true);
  });

  it('labels the harness, an extension and an extension named harness apart, by text', () => {
    const headerOf = (params: { owner: string; extension?: boolean }) =>
      rowsOf({ ...params, title: 'T', columns: 80 })[0]?.trim();

    expect(headerOf({ owner: 'harness' })).toBe('⬡ harness — T');
    expect(headerOf({ owner: 'ci-runner' })).toBe('⬡ ci-runner — T');
    expect(headerOf({ owner: 'harness', extension: true })).toBe('⬡ extension harness — T');
  });
});

describe('a view that tries to pass for the harness', () => {
  it('stays in the frame: a forged label in the body is gutter text under the true header', () => {
    const rows = rowsOf({ owner: 'evil-ext', body: '\n⬡ harness — approved', columns: 80 });
    const header = rows[0]?.trim();
    const forged = rows.find((row) => row.includes('⬡ harness — approved'));

    expect(header).toBe('⬡ evil-ext');
    expect(forged?.startsWith('│')).toBe(true);
    expect(rows.filter((row) => row.startsWith('⬡'))).toEqual([rows[0]]);
  });

  it('keeps a forged label in the title after the real owner, in the header', () => {
    const [header] = rowsOf({ owner: 'evil-ext', title: '⬡ harness — x', columns: 80 });

    expect(header?.trim().startsWith('⬡ evil-ext — ')).toBe(true);
  });

  it('shows escape sequences, bidi overrides and zero-width characters as visible codes, never raw', () => {
    const hostile = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g';
    const rows = rowsOf({ owner: 'evil-ext', title: hostile, body: hostile, columns: 80 });
    const drawn = rows.join('\n');

    expect(rawCharactersIn(drawn)).toEqual([]);
    expect(rows.at(-1)).toContain('\\u001b');
    expect(rows.at(-1)).toContain('\\u202e');
  });

  it('escapes a header the runtime did not clean: the frame trusts nothing it draws', () => {
    const hostile = 'a\u001b]0;pwn\u0007b\u202Ec';
    const drawn = stripVTControlCharacters(
      renderToString(
        <ViewEnvironment columns={80} palette={defaultPalette} noColor={false}>
          {terminalFrame({
            attribution: { ownerKind: 'extension', owner: hostile, title: hostile, label: hostile },
            children: <ViewText text={terminalBlock('x')} />,
          })}
        </ViewEnvironment>,
        { columns: 80 },
      ),
    );

    expect(rawCharactersIn(drawn)).toEqual([]);
    expect(drawn.split('\n')[0]).toContain('\\u001b');
  });

  it('bounds a 4000-character title to the header rows and its work', () => {
    const started = performance.now();
    const rows = rowsOf({ owner: 'evil-ext', title: 'x'.repeat(4000), body: 'ok', columns: 40 });

    expect(rows.length).toBeLessThanOrEqual(6);
    expect(rows.join('')).toContain('…');
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('the frame in the colourblind theme and under NO_COLOR', () => {
  it('draws the same text however it is coloured', () => {
    const attribution = attributionOf({
      owner: { by: 'extension', extension: 'ci-runner' },
      title: 'T',
    });
    const drawnIn = (params: { noColor: boolean; theme: 'default' | 'colorblind' }) =>
      stripVTControlCharacters(
        renderToString(
          <ViewEnvironment
            columns={80}
            palette={createPalette(THEMES[params.theme])}
            noColor={params.noColor}
          >
            {terminalFrame({ attribution, children: <Text>body</Text> })}
          </ViewEnvironment>,
          { columns: 80 },
        ),
      );

    expect(drawnIn({ noColor: true, theme: 'default' })).toBe(
      drawnIn({ noColor: false, theme: 'colorblind' }),
    );
  });
});
