import { describe, expect, it } from 'vitest';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { putEntry, removedEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { MissingUiRuntimeProviderError } from '../../provider/provider.errors.js';
import { countingCatalogue } from '../../testing/counting-catalogue.fake.js';
import { mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { useView, useViews, useWidthClass } from '../views.helper.js';

const text = (content: string) => ({ type: 'text', id: 't', content });
const buildMain = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;

/** What a hook returned on each render, so a test can read what a component saw. */
function probe<Value>(read: () => Value) {
  const seen: Value[] = [];

  function Probe() {
    seen.push(read());

    return null;
  }

  return { element: <Probe />, seen, last: () => seen.at(-1) };
}

const keysOf = (views: readonly ResolvedView[] | undefined) => views?.map(({ key }) => key);

describe('useViews', () => {
  it('returns the views of the surface, ordered by when they were first placed', () => {
    const { element, last } = probe(() => useViews('transcript'));
    const { emit } = startSession({ catalogue: countingCatalogue().catalogue, children: element });

    emit(putEntry({ key: 'second', order: 20, position: 1, root: text('two') }));
    emit(putEntry({ key: 'first', order: 10, position: 2, root: text('one') }));

    expect(keysOf(last())).toEqual(['first', 'second']);
  });

  it('re-renders when a view of the surface is removed', () => {
    const { element, last } = probe(() => useViews('transcript'));
    const { emit } = startSession({ catalogue: countingCatalogue().catalogue, children: element });

    emit(putEntry({ key: 'a', position: 1, root: text('a') }));

    expect(keysOf(last())).toEqual(['a']);

    emit(removedEntry({ key: 'a', position: 2 }));

    expect(last()).toEqual([]);
  });

  it('gives no view of a surface the UI does not draw: the runtime placed it elsewhere', () => {
    const { element, last } = probe(() => useViews('panel'));
    const { emit } = startSession({ catalogue: countingCatalogue().catalogue, children: element });

    emit(putEntry({ key: 'p', surface: 'panel', root: text('p') }));

    expect(last()).toEqual([]);
  });

  it('returns the runtime’s own array until the surface changes, so React can compare it', () => {
    const { element, seen } = probe(() => useViews('transcript'));
    const { emit, runtime } = startSession({
      catalogue: countingCatalogue().catalogue,
      children: element,
    });

    emit(putEntry({ key: 'a', root: text('a') }));

    expect(seen.at(-1)).toBe(runtime.views('transcript'));
  });
});

describe('useView', () => {
  it('is undefined while there is no view, then the view, then undefined once it is removed', () => {
    const { element, last } = probe(() => useView({ owner: buildMain.owner, key: 'main' }));
    const { emit } = startSession({ catalogue: countingCatalogue().catalogue, children: element });

    expect(last()).toBeUndefined();

    emit(putEntry({ root: text('hello') }));

    expect(last()).toMatchObject({ key: 'main', rev: 1, root: { content: 'hello' } });

    emit(removedEntry({ position: 2 }));

    expect(last()).toBeUndefined();
  });

  it('does not render again for another view’s change, even with a ref written inline', () => {
    const { element, seen } = probe(() => useView({ owner: buildMain.owner, key: 'main' }));
    const { emit, active } = startSession({
      catalogue: countingCatalogue().catalogue,
      children: element,
    });

    emit(putEntry({ position: 1, root: text('mine') }));

    const rendered = seen.length;

    emit(putEntry({ key: 'other', position: 2, root: text('theirs') }));

    expect(seen).toHaveLength(rendered);
    expect(active()).toBe(1);
  });
});

describe('useWidthClass', () => {
  it('reads the width class the runtime was created with', () => {
    const { element, last } = probe(() => useWidthClass());

    startSession({
      catalogue: countingCatalogue().catalogue,
      children: element,
      widthClass: 'narrow',
    });

    expect(last()).toBe('narrow');
  });
});

describe('outside a UiRuntimeProvider', () => {
  const hooks: [string, () => unknown][] = [
    ['useViews', () => useViews('transcript')],
    ['useView', () => useView(buildMain)],
    ['useWidthClass', () => useWidthClass()],
  ];

  it.each(hooks)('%s throws an error that names it', (name, hook) => {
    const { element } = probe(hook);

    expect(() => mountElement(element)).toThrow(MissingUiRuntimeProviderError);
    expect(() => mountElement(element)).toThrow(`${name} must be used inside a UiRuntimeProvider`);
  });
});
