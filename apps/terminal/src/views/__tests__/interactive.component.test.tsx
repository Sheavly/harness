import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { withoutOwnEscapes } from '../testing/draw-view.fake.js';
import { drawTreeRaw, drawTreeRows } from '../testing/draw-tree.fake.js';

const WIDTHS = [20, 30, 59, 60, 80, 119, 120];
const HOSTILE = 'a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u2066f\u0085g\u0000h\uD800i\u2028j';
const TONES = ['neutral', 'muted', 'accent', 'info', 'success', 'warning', 'danger'] as const;

/** A component the schema might refuse (over its limits): hostile input reaches the view unparsed. */
const raw = (component: unknown) => component as ViewComponent;

const button = (label: string, style?: string) =>
  raw({ type: 'button', id: 'b', label, action: { name: 'go' }, ...(style && { style }) });

const form = (fields: unknown[], more: object = {}) =>
  raw({
    type: 'form',
    id: 'f',
    fields,
    submit: { label: 'Save', action: { name: 's' } },
    ...more,
  });

const options = (count: number, label = 'Option') =>
  Array.from({ length: count }, (_, at) => ({ value: `v${at}`, label: `${label} ${at}` }));

const choice = (list: unknown[], more: object = {}) =>
  raw({ type: 'choice', id: 'c', options: list, action: { name: 'x' }, ...more });

const confirm = (more: object = {}) =>
  raw({
    type: 'confirm',
    id: 'k',
    title: 'Delete?',
    message: 'Gone for good.',
    confirmLabel: 'Delete',
    cancelLabel: 'Keep',
    tone: 'danger',
    child: button('Delete'),
    ...more,
  });

describe('button', () => {
  it.each([
    [undefined, '[ Save ]'],
    ['primary', '[ ▸ Save ]'],
    ['subtle', '[ · Save ]'],
    ['danger', '[ ✗ Save ]'],
  ])('draws style %s as %s, a mark in text and not only a look', (style, row) => {
    expect(drawTreeRows({ component: button('Save', style), columns: 40, noColor: true })).toEqual([
      row,
    ]);
  });

  it('tells the four styles apart as text under NO_COLOR and the colourblind theme', () => {
    const styles = [undefined, 'primary', 'subtle', 'danger'];

    for (const theme of ['default', 'colorblind'] as const) {
      const drawn = styles.map((style) =>
        drawTreeRows({
          component: button('Save', style),
          columns: 40,
          noColor: true,
          theme,
        }).join(),
      );

      expect(new Set(drawn).size).toBe(4);
    }
  });

  it('does not draw the action it names', () => {
    const component = raw({ type: 'button', id: 'b', label: 'Go', action: { name: 'secret.id' } });

    expect(drawTreeRows({ component, columns: 40 }).join('')).not.toContain('secret');
  });

  it('cuts a long label inside its brackets, so it still reads as a button', () => {
    const rows = drawTreeRows({ component: button('x'.repeat(64), 'danger'), columns: 20 });

    expect(rows).toEqual(['[ ✗ xxxxxxxxxxx… ]']);
  });

  it.each(WIDTHS)(
    'is no wider than %i columns with a label the schema allows or beyond',
    (cols) => {
      for (const label of ['x'.repeat(64), HOSTILE.repeat(50), 'word '.repeat(20_000)]) {
        for (const row of drawTreeRows({ component: button(label, 'danger'), columns: cols })) {
          expect(visibleWidth(row), row).toBeLessThanOrEqual(cols);
        }
      }
    },
  );
});

describe('form', () => {
  const full = form(
    [
      {
        kind: 'text',
        name: 'a',
        label: 'Name',
        required: true,
        placeholder: 'my-app',
        minLength: 3,
        maxLength: 20,
        format: 'identifier',
        help: 'Shown in the list',
        pattern: { source: '^a', message: 'start with a' },
      },
      { kind: 'text', name: 'a2', label: 'Notes', multiline: true, default: 'one\ntwo' },
      { kind: 'number', name: 'b', label: 'Replicas', default: 3, min: 1, max: 9, integer: true },
      { kind: 'toggle', name: 'c', label: 'Dry run', default: true },
      { kind: 'toggle', name: 'c2', label: 'Loud' },
      {
        kind: 'select',
        name: 'd',
        label: 'Env',
        required: true,
        default: 'prod',
        options: [
          { value: 'dev', label: 'Development' },
          { value: 'prod', label: 'Production', tone: 'danger' },
        ],
      },
      {
        kind: 'multiselect',
        name: 'e',
        label: 'Regions',
        default: ['eu'],
        minItems: 1,
        maxItems: 2,
        options: [
          { value: 'eu', label: 'Europe' },
          { value: 'us', label: 'US', description: 'east and west' },
        ],
      },
    ],
    { title: 'Deploy', description: 'Pick one', cancel: { label: 'Cancel' } },
  );

  it('draws every field kind as labelled rows a reader can follow without colour', () => {
    expect(drawTreeRows({ component: full, columns: 80, noColor: true })).toEqual([
      'Deploy',
      'Pick one',
      'Name (text, required)',
      '  [ (placeholder: my-app) ]',
      '  min length 3 · max length 20 · format identifier · pattern: start with a',
      '  Shown in the list',
      'Notes (multiline text)',
      '  [ one two ]',
      'Replicas (number)',
      '  [ 3 ]',
      '  whole numbers · min 1 · max 9',
      'Dry run (toggle)',
      '  [x] on',
      'Loud (toggle)',
      '  [ ] off',
      'Env (select, required)',
      '  ( ) Development',
      '  (•) ✗ Production',
      'Regions (multiselect)',
      '  [x] Europe',
      '  [ ] US — east and west',
      '  choose at least 1 · choose at most 2',
      '[ ▸ Save ]  [ Cancel ]',
    ]);
  });

  it('wraps the buttons and cuts the rows at 20 columns', () => {
    const rows = drawTreeRows({ component: full, columns: 20 });

    expect(rows.at(-2)).toBe('[ ▸ Save ]');
    expect(rows.at(-1)).toBe('[ Cancel ]');
    expect(rows).toContain('Name (text, requi…');
  });

  it('shows an empty value as (empty), and no submit action', () => {
    const rows = drawTreeRows({
      component: form([{ kind: 'number', name: 'n', label: 'N' }]),
      columns: 40,
    });

    expect(rows).toEqual(['N (number)', '  [ (empty) ]', '[ ▸ Save ]']);
  });

  it('cuts a field with 100 options to 12 and counts the rest', () => {
    const rows = drawTreeRows({
      component: form([{ kind: 'select', name: 's', label: 'S', options: options(100) }]),
      columns: 40,
    });

    expect(rows.filter((row) => row.startsWith('  ( )'))).toHaveLength(12);
    expect(rows).toContain('  … 88 more options');
  });

  describe.each(WIDTHS)('at %i columns', (columns) => {
    const hostile = form(
      [
        {
          kind: 'text',
          name: 't',
          label: HOSTILE.repeat(10),
          default: HOSTILE.repeat(1000),
          placeholder: HOSTILE,
          help: HOSTILE.repeat(300),
          pattern: { source: 'a', message: HOSTILE.repeat(20) },
        },
        {
          kind: 'select',
          name: 's',
          label: 'S',
          options: options(100, HOSTILE),
          default: 'v1',
        },
        { kind: 'number', name: 'n', label: 'N', default: 1e21, min: -1e300 },
      ],
      { title: HOSTILE.repeat(100), description: 'word '.repeat(20_000) },
    );

    it('draws no row wider than the columns, whatever the labels, values and options', () => {
      for (const row of drawTreeRows({ component: full, columns })) {
        expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
      }

      for (const row of drawTreeRows({ component: hostile, columns })) {
        expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
      }
    });

    it('sends no escape of its own and shows the ones it was given as codes', () => {
      const frame = withoutOwnEscapes(drawTreeRaw({ component: hostile, columns }));

      expect(strayControls(frame)).toEqual([]);
      expect(frame.includes('\u2028') || /[\uD800-\uDFFF]/u.test(frame)).toBe(false);
    });
  });

  it('draws 32 fields of 100 options in bounded time', () => {
    const fields = Array.from({ length: 32 }, (_, at) => ({
      kind: 'multiselect',
      name: `f${at}`,
      label: 'x'.repeat(100_000),
      help: 'y'.repeat(100_000),
      options: options(100, 'z'.repeat(100_000)),
    }));
    const started = performance.now();

    drawTreeRows({ component: form(fields), columns: 30 });

    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('choice', () => {
  const toned = choice(
    TONES.map((tone) => ({ value: tone, label: `Option ${tone}`, tone })),
    { prompt: 'Which?' },
  );

  it('draws each option with its tone as a mark, the seven told apart without colour', () => {
    expect(drawTreeRows({ component: toned, columns: 40, noColor: true })).toEqual([
      'Which?',
      '( ) Option neutral',
      '( ) · Option muted',
      '( ) ▸ Option accent',
      '( ) ℹ Option info',
      '( ) ✓ Option success',
      '( ) ⚠ Option warning',
      '( ) ✗ Option danger',
    ]);
  });

  it('is the same text in the colourblind theme, where colours are confused', () => {
    expect(
      drawTreeRows({ component: toned, columns: 40, noColor: true, theme: 'colorblind' }),
    ).toEqual(drawTreeRows({ component: toned, columns: 40, noColor: true }));
  });

  it('draws [ ] boxes and what is asked of a multiple choice, as text', () => {
    const rows = drawTreeRows({
      component: choice(options(2), { multiple: { min: 1, max: 2 } }),
      columns: 40,
    });

    expect(rows).toEqual(['[ ] Option 0', '[ ] Option 1', 'choose at least 1, at most 2']);
  });

  it('says any number when a multiple choice names no limit', () => {
    const rows = drawTreeRows({ component: choice(options(1), { multiple: {} }), columns: 40 });

    expect(rows.at(-1)).toBe('choose any number');
  });

  it.each(WIDTHS)('escapes and bounds a hostile prompt, label and description at %i', (columns) => {
    const hostile = choice(
      options(50, HOSTILE.repeat(1000)).map((option) => ({
        ...option,
        description: HOSTILE.repeat(1000),
        tone: 'danger',
      })),
      { prompt: HOSTILE.repeat(1000), multiple: { min: 0, max: 99 } },
    );
    const frame = withoutOwnEscapes(drawTreeRaw({ component: hostile, columns }));

    expect(strayControls(frame)).toEqual([]);

    for (const row of drawTreeRows({ component: hostile, columns })) {
      expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
    }
  });
});

describe('confirm', () => {
  it.each([
    ['danger', '✗ Delete?', '[ ✗ Delete ]'],
    ['warning', '⚠ Delete?', '[ ▸ Delete ]'],
  ])('draws a %s confirm with the tone as text: %s, then %s', (tone, title, confirmButton) => {
    const rows = drawTreeRows({ component: confirm({ tone }), columns: 40, noColor: true });

    expect(rows).toEqual([title, 'Gone for good.', '  [ Delete ]', `${confirmButton}  [ Keep ]`]);
  });

  it('draws the danger apart from the warning without colour, in either theme', () => {
    for (const theme of ['default', 'colorblind'] as const) {
      const [danger, warning] = ['danger', 'warning'].map((tone) =>
        drawTreeRows({ component: confirm({ tone }), columns: 40, noColor: true, theme }).join(),
      );

      expect(danger).not.toBe(warning);
    }
  });

  it('draws the child it gates (a form, a choice) set in, and the default Cancel when none is named', () => {
    const child = choice(options(2));
    const rows = drawTreeRows({
      component: confirm({ child, cancelLabel: undefined }),
      columns: 40,
      noColor: true,
    });

    expect(rows).toEqual([
      '✗ Delete?',
      'Gone for good.',
      '  ( ) Option 0',
      '  ( ) Option 1',
      '[ ✗ Delete ]  [ Cancel ]',
    ]);
  });

  it.each(WIDTHS)(
    'keeps a hostile title, message and labels to %i columns, as codes',
    (columns) => {
      const hostile = confirm({
        title: HOSTILE.repeat(1000),
        message: HOSTILE.repeat(1000),
        confirmLabel: HOSTILE.repeat(1000),
        cancelLabel: 'word '.repeat(20_000),
        child: form([{ kind: 'text', name: 't', label: HOSTILE, default: HOSTILE.repeat(500) }]),
      });
      const frame = withoutOwnEscapes(drawTreeRaw({ component: hostile, columns }));

      expect(strayControls(frame)).toEqual([]);

      for (const row of drawTreeRows({ component: hostile, columns })) {
        expect(visibleWidth(row), row).toBeLessThanOrEqual(columns);
      }
    },
  );
});
