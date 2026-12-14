import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView, ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { UiRuntimeProvider } from '../../provider/provider.helper.js';
import { Surface } from '../../surface/surface.helper.js';
import { ViewFrame } from '../../surface/view-frame.helper.js';
import { minimalReactCatalogue } from '../../testing/minimal-react-catalogue.fake.js';
import { plainFrame } from '../../testing/plain-frame.fake.js';
import { inAct, mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { MissingViewRefError } from '../view-ref.errors.js';
import { useViewRef } from '../view-ref.helper.js';

function mountProbe() {
  const seen: ViewRef[] = [];

  function Probe(): null {
    seen.push(useViewRef('Probe'));

    return null;
  }

  const catalogue = defineCatalogue<ReactNode>({
    ...minimalReactCatalogue(),
    divider: () => createElement(Probe),
  });
  const session = startSession({
    catalogue,
    children: createElement(Surface, { name: 'transcript' }),
  });

  return { seen, ...session };
}

const divider = { type: 'divider' };

describe('useViewRef', () => {
  it('gives a component the owner and key of the view it is drawn in', () => {
    const { seen, emit } = mountProbe();

    emit(putEntry({ owner: 'notes', key: 'todo', root: divider }));

    expect(seen.at(-1)).toEqual({ owner: { by: 'extension', extension: 'notes' }, key: 'todo' });
  });

  it('gives each view its own ref, the harness one included', () => {
    const { seen, emit } = mountProbe();

    emit(putEntry({ owner: 'harness', key: 'a', root: divider, position: 1 }));
    emit(putEntry({ owner: 'notes', key: 'b', order: 20, root: divider, position: 2 }));

    expect(seen.map(({ owner, key }) => `${owner.by}:${key}`)).toEqual(
      expect.arrayContaining(['harness:a', 'extension:b']),
    );
  });

  it('is the same object when the view is put again, so it can be a subscription’s dependency', () => {
    const { seen, emit } = mountProbe();

    emit(putEntry({ root: divider }));

    const first = seen.at(-1);

    emit(putEntry({ root: divider, rev: 2, position: 2 }));

    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(first);
  });
});

describe('useViewRef when a frame is given another view', () => {
  const viewOf = (owner: ViewOwner): ResolvedView => ({
    owner,
    key: 'main',
    surface: 'transcript',
    declaredSurface: 'transcript',
    rev: 1,
    placedAt: 1,
    root: { type: 'divider' },
  });
  const build = { by: 'extension', extension: 'build' } as const;
  const notes = { by: 'extension', extension: 'notes' } as const;

  it('gives a new ref when the owner changes under the same key, and keeps it while they are the same', () => {
    const seen: ViewRef[] = [];

    function Probe(): null {
      seen.push(useViewRef('Probe'));

      return null;
    }

    const catalogue = defineCatalogue<ReactNode>({
      ...minimalReactCatalogue(),
      divider: () => createElement(Probe),
    });
    const runtime = createUiRuntime({
      feed: fakeViewFeed().feed,
      capabilities: { components: [], surfaces: [] },
    });
    const frameOf = (view: ResolvedView) =>
      createElement(
        UiRuntimeProvider,
        { runtime, catalogue, frame: plainFrame() },
        createElement(ViewFrame, { view }),
      );
    const renderer = mountElement(frameOf(viewOf(build)));
    const first = seen.at(-1);

    // The same owner and key in another object: nothing to re-subscribe to.
    inAct(() => {
      renderer.update(frameOf(viewOf({ ...build })));
    });

    expect(seen.at(-1)).toBe(first);

    inAct(() => {
      renderer.update(frameOf(viewOf(notes)));
    });

    const second = seen.at(-1);

    expect(second).not.toBe(first);
    expect(second).toEqual({ owner: notes, key: 'main' });

    inAct(() => {
      renderer.update(frameOf(viewOf({ ...notes })));
    });

    expect(seen.at(-1)).toBe(second);
  });
});

describe('useViewRef outside its place', () => {
  function Probe(): null {
    useViewRef('Probe');

    return null;
  }

  it('throws an error that names it with no provider at all, as no frame is there either', () => {
    expect(() => mountElement(createElement(Probe))).toThrow(MissingViewRefError);
  });

  it('throws an error that names it outside a ViewFrame', () => {
    const mount = () =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) });

    expect(mount).toThrow(MissingViewRefError);
    expect(mount).toThrow('Probe must be used inside a ViewFrame');
  });
});
