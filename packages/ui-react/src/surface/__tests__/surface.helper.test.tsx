import { describe, expect, it } from 'vitest';
import { patchEntry, putEntry, removedEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { countingCatalogue } from '../../testing/counting-catalogue.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { Surface } from '../surface.helper.js';

const text = (id: string, content: string) => ({ type: 'text', id, content });
const stack = (id: string, ...children: unknown[]) => ({ type: 'stack', id, children });

// What the test frame (`plainFrame`) and the counting catalogue draw for the two views below.
const FRAMED_A = '⬡ build\nstack\nA one\nA two';
const FRAMED_B = '⬡ build\nstack\nB one\nB two';

/** Two views on the transcript, A placed before B, each a stack of two texts. */
function startTwoViews(options: { strict?: boolean } = {}) {
  const counting = countingCatalogue();
  const session = startSession({
    catalogue: counting.catalogue,
    children: <Surface name="transcript" />,
    ...options,
  });

  session.emit(
    putEntry({
      key: 'a',
      order: 1,
      position: 1,
      root: stack('sa', text('a1', 'A one'), text('a2', 'A two')),
    }),
  );
  session.emit(
    putEntry({
      key: 'b',
      order: 2,
      position: 2,
      root: stack('sb', text('b1', 'B one'), text('b2', 'B two')),
    }),
  );

  return { ...session, counting };
}

describe('Surface', () => {
  it('draws the views of the surface through the catalogue, in the runtime’s order, each framed', () => {
    const { text: drawn } = startTwoViews();

    expect(drawn()).toBe(`${FRAMED_A}\n${FRAMED_B}`);
  });

  it('re-renders only the view that changed when a feed entry changes it', () => {
    const { emit, counting, text: drawn } = startTwoViews();

    counting.reset();
    emit(
      patchEntry({
        key: 'a',
        rev: 2,
        position: 3,
        ops: [{ op: 'replace', id: 'a1', with: text('a1', 'A changed') }],
      }),
    );

    expect(counting.renders()).toEqual(['stack', 'A changed', 'A two']);
    expect(drawn()).toBe(`⬡ build\nstack\nA changed\nA two\n${FRAMED_B}`);
  });

  it('re-renders the same view only when a component inside it is patched, and no other', () => {
    const { emit, counting } = startTwoViews();

    counting.reset();
    emit(
      patchEntry({
        key: 'b',
        rev: 2,
        position: 3,
        ops: [{ op: 'replace', id: 'b2', with: text('b2', 'B changed') }],
      }),
    );

    expect(counting.renders()).toEqual(['stack', 'B one', 'B changed']);
  });

  it('does not re-render a view when another is put or removed', () => {
    const { emit, counting, text: drawn } = startTwoViews();

    counting.reset();
    emit(putEntry({ key: 'c', order: 3, position: 3, root: text('c1', 'C') }));

    expect(counting.renders()).toEqual(['C']);

    counting.reset();
    emit(removedEntry({ key: 'a', position: 4 }));

    expect(counting.renders()).toEqual([]);
    expect(drawn()).toBe(`${FRAMED_B}\n⬡ build\nC`);
  });

  it('draws nothing on a surface the UI does not draw: its views are placed elsewhere', () => {
    const { emit, text: drawn } = startSession({
      catalogue: countingCatalogue().catalogue,
      children: <Surface name="panel" />,
    });

    emit(putEntry({ key: 'a', surface: 'panel', root: text('a1', 'a panel view') }));

    expect(drawn()).toBe('');
  });

  it('leaves no subscription behind when it unmounts, and none of the feed’s is React’s', () => {
    const { active, listening, unmount, closeRuntime } = startTwoViews();

    expect(active()).toBe(3);
    expect(listening()).toBe(1);

    unmount();

    expect(active()).toBe(0);
    expect(listening()).toBe(1);

    closeRuntime();

    expect(listening()).toBe(0);
  });

  it('holds the same subscriptions under StrictMode, which mounts every effect twice', () => {
    const { active, unmount } = startTwoViews({ strict: true });

    expect(active()).toBe(3);

    unmount();

    expect(active()).toBe(0);
  });

  it('draws the same under StrictMode as outside it', () => {
    const { text: drawn } = startTwoViews({ strict: true });

    expect(drawn()).toBe(`${FRAMED_A}\n${FRAMED_B}`);
  });
});
