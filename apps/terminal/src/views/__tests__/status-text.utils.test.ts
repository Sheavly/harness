import { describe, expect, it } from 'vitest';
import { visibleWidth } from '@earendil-works/pi-tui';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { snapshotEvent, snapshotView } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { barRoot, textRoot } from '../../testing/views-footer.fake.js';
import { STATUS_VIEW_CELLS } from '../status-views.constants.js';
import { statusViewText } from '../status-text.utils.js';
import { terminalCatalogue } from '../terminal-catalogue.utils.js';

/** The status view `root` owned by `owner`, as the runtime of a chat that announces `status` holds it. */
function statusViewOf(params: { root: unknown; owner?: string; extra?: Record<string, unknown> }) {
  const runtime = createUiRuntime({
    feed: fakeViewFeed({
      deliverOnSubscribe: [
        snapshotEvent({
          views: [
            snapshotView({
              root: params.root,
              surface: 'status',
              ...(params.owner && { owner: params.owner }),
              ...(params.extra && { extra: params.extra }),
            }),
          ],
        }),
      ],
    }).feed,
    capabilities: capabilitiesOf({
      catalogue: terminalCatalogue,
      surfaces: ['status'],
    }),
    widthClass: 'wide',
  });
  const [view] = runtime.views('status');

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
