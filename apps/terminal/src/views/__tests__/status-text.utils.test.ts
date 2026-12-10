import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { snapshotEvent, snapshotView } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { barRoot, textRoot } from '../../testing/views-footer.fake.js';
import { FLASH_CELLS, STATUS_VIEW_CELLS } from '../status-views.constants.js';
import { flashText, statusViewText } from '../status-text.utils.js';
import { terminalCatalogue } from '../terminal-catalogue.utils.js';

/** The status view `root` owned by `owner`, as the runtime of a chat that announces `status` holds it. */
function statusViewOf(params: {
  root: unknown;
  owner?: string;
  surface?: string;
  extra?: Record<string, unknown>;
}) {
  const runtime = createUiRuntime({
    feed: fakeViewFeed({
      deliverOnSubscribe: [
        snapshotEvent({
          views: [
            snapshotView({
              root: params.root,
              surface: params.surface ?? 'status',
              ...(params.owner && { owner: params.owner }),
              ...(params.extra && { extra: params.extra }),
            }),
          ],
        }),
      ],
    }).feed,
    capabilities: capabilitiesOf({
      catalogue: terminalCatalogue,
      surfaces: ['status', 'notification'],
    }),
    widthClass: 'wide',
  });
  const [view] = runtime.views(params.surface === 'notification' ? 'notification' : 'status');

  if (!view) throw new Error('the status view was not placed');

  return { runtime, view };
}

const textOf = (params: { root: unknown; maxCells?: number; owner?: string }) =>
  statusViewText({ ...statusViewOf(params), maxCells: params.maxCells ?? 60 });

/** The segment text of a view whose owner fits: a test that expects one fails when there is none. */
const shownOf = (params: { root: unknown; maxCells?: number; owner?: string }) => {
  const text = textOf(params);

  if (text === undefined) throw new Error('the segment was not made');

  return text;
};

const flashOf = (params: { text: string; maxCells: number; more?: number; title?: string }) => {
  const { runtime, view } = statusViewOf({
    root: textRoot(params.text),
    surface: 'notification',
    extra: { title: params.title ?? 'Done' },
  });

  return flashText({ view, runtime, maxCells: params.maxCells, more: params.more ?? 0 });
};

describe('flashText', () => {
  it('is the owner, the title and the text of a notification on one line', () => {
    expect(flashOf({ text: '3 warnings', maxCells: 70 })).toBe('⬡ build: Done — 3 warnings');
  });

  it('is the owner and the title when the notification says nothing more', () => {
    expect(flashOf({ text: ' ', maxCells: 70 })).toBe('⬡ build: Done');
  });

  it('ends with the count of the others, which is never cut', () => {
    const text = flashOf({ text: 'w'.repeat(200), maxCells: 30, more: 12 }) ?? '';

    expect(visibleWidth(text)).toBe(30);
    expect(text.endsWith('… +12')).toBe(true);
  });

  it('with minCells keeps the count whole and is not shown when too little text would stay', () => {
    const { runtime, view } = statusViewOf({
      root: textRoot('Build done — all green'),
      surface: 'notification',
      extra: { title: 'Done' },
    });
    const at = (maxCells: number) => flashText({ view, runtime, maxCells, more: 2, minCells: 4 });

    // `⬡ build: ` and ` +2` are 12 cells.
    expect(at(16)).toBe('⬡ build: Don… +2');
    expect(at(15)).toBeUndefined();
  });

  it('is the owner and the count alone when no room is left for the text', () => {
    expect(flashOf({ text: 'compiled', maxCells: 11, more: 2 })).toBe('⬡ build +2');
  });

  it('is not shown when its attribution and count alone do not fit', () => {
    // `⬡ build:` and ` +2` are 11 cells.
    expect(flashOf({ text: 'compiled', maxCells: 10, more: 2 })).toBeUndefined();
    expect(flashOf({ text: 'compiled', maxCells: 8 })).toBe('⬡ build');
    expect(flashOf({ text: 'compiled', maxCells: 7 })).toBeUndefined();
  });

  it('is not shown, never with a cut owner, when a 128 character owner leaves no room', () => {
    const { runtime, view } = statusViewOf({
      root: textRoot('compiled'),
      surface: 'notification',
      owner: 'o'.repeat(128),
      extra: { title: 'Done' },
    });

    for (const maxCells of Object.values(FLASH_CELLS)) {
      expect(flashText({ view, runtime, maxCells, more: 3 })).toBeUndefined();
    }

    expect(flashText({ view, runtime, maxCells: 200, more: 0 })?.startsWith('⬡ ooo')).toBe(true);
  });

  it('makes the separator dot of the status line another in the title and the text', () => {
    const text = flashOf({ text: 'a · b', title: 'x · y', maxCells: 70 });

    expect(text).toBe('⬡ build: x ∙ y — a ∙ b');
  });
});

describe('statusViewText', () => {
  it('is the owner and the text of the view on one line', () => {
    expect(textOf({ root: textRoot('compiling 12/40') })).toBe('⬡ build: compiling 12/40');
  });

  it('joins the texts of a stack with a space, and draws a progress as its text', () => {
    const text = shownOf({ root: barRoot(0.5) });

    expect(text.startsWith('⬡ build: Building')).toBe(true);
    expect(text).not.toContain('\n');
  });

  it.each(Object.entries(STATUS_VIEW_CELLS))('is cut to the cap of a %s screen', (_, cap) => {
    const text = shownOf({ root: textRoot('w'.repeat(500)), maxCells: cap });

    expect(visibleWidth(text)).toBe(cap);
    expect(text.startsWith('⬡ build: www')).toBe(true);
    expect(text.endsWith('…')).toBe(true);
  });

  it('never cuts the owner: it stands alone when no room is left for the text', () => {
    const owner = 'a-long-extension-name';

    expect(textOf({ root: textRoot('compiling'), owner, maxCells: owner.length + 4 })).toBe(
      `⬡ ${owner}`,
    );
  });

  it('is not shown when the attribution `⬡ owner:` alone does not fit', () => {
    const owner = 'a-long-extension-name';
    const fits = `⬡ ${owner}:`.length;

    expect(textOf({ root: textRoot('compiling'), owner, maxCells: 10 })).toBeUndefined();
    expect(textOf({ root: textRoot('compiling'), owner, maxCells: fits - 1 })).toBeUndefined();
    expect(textOf({ root: textRoot('compiling'), owner, maxCells: fits })).toBe(`⬡ ${owner}`);
  });

  it('is not shown for a 128 character owner at any cap, and is for a normal one', () => {
    const owner = 'o'.repeat(128);

    for (const maxCells of Object.values(STATUS_VIEW_CELLS)) {
      expect(textOf({ root: textRoot('compiling'), owner, maxCells })).toBeUndefined();
      expect(textOf({ root: textRoot('compiling'), maxCells })).toBe('⬡ build: compiling');
    }
  });

  it('with minCells is not shown when a text that must be cut would keep fewer cells', () => {
    const { runtime, view } = statusViewOf({ root: textRoot('compiling a lot') });
    const at = (maxCells: number) => statusViewText({ view, runtime, maxCells, minCells: 4 });

    // `⬡ build: ` is 9 cells.
    expect(at(13)).toBe('⬡ build: com…');
    expect(at(12)).toBeUndefined();
    expect(at(9)).toBeUndefined();
    expect(at(8)).toBeUndefined();
    expect(at(60)).toBe('⬡ build: compiling a lot');
  });

  it('with minCells still shows a text that fits whole in fewer cells', () => {
    const { runtime, view } = statusViewOf({ root: textRoot('ok') });

    expect(statusViewText({ view, runtime, maxCells: 11, minCells: 4 })).toBe('⬡ build: ok');
  });

  it('is the owner alone when the view says nothing', () => {
    expect(textOf({ root: textRoot('  ') })).toBe('⬡ build');
  });

  it('shows an extension named like the harness as one, never as the harness', () => {
    const { runtime, view } = statusViewOf({
      root: textRoot('approved'),
      extra: { owner: { by: 'extension', extension: 'harness' } },
    });

    expect(statusViewText({ view, runtime, maxCells: 60 })).toBe('⬡ extension harness: approved');
  });

  it('makes the status line separator in the text another dot', () => {
    const text = textOf({ root: textRoot('a · mode: allow all · b') });

    expect(text).toBe('⬡ build: a ∙ mode: allow all ∙ b');
    expect(text).not.toContain(' · ');
  });

  it('leaves no control, bidi, zero-width or look-alike character, and one line', () => {
    const text = shownOf({
      root: textRoot('a\u001b[2Kb\u001b]0;x\u0007\u202Ec\u200Bd\u3164e\u2800f\ng'),
      maxCells: 200,
    });

    expect(text).not.toMatch(/[\p{Cc}\p{Cf}\u3164\u2800]/u);
    // The protocol's text already drops what it can; what is left (the Braille blank) is shown as a code.
    expect(text).toContain('\\u2800');
    expect(text).not.toContain('\n');
  });
});
