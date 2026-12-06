import { createElement, Fragment, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import { patchEntry, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { defineReactCatalogue } from '../../react-catalogue/react-catalogue.utils.js';
import type { ReactCatalogueProps } from '../../react-catalogue/react-catalogue.types.js';
import { startSession } from '../../testing/session.fake.js';
import { useViews } from '../../views/views.helper.js';
import { Surface } from '../surface.helper.js';
import { ViewFrame } from '../view-frame.helper.js';

const BOOM = 'boom';

/** Every core component draws nothing but a text, which throws for the content `boom`. */
function throwingCatalogue() {
  const none = () => null;

  function Text(props: ReactCatalogueProps<{ content: unknown }>): ReactNode {
    if (props.component.content === BOOM) throw new Error(BOOM);

    return String(props.component.content);
  }

  return defineReactCatalogue({
    stack: ({ children }) => createElement(Fragment, null, children),
    section: none,
    divider: none,
    text: Text,
    code: none,
    list: none,
    table: none,
    kv: none,
    progress: none,
    link: none,
    image: none,
    log: none,
    button: none,
    form: none,
    choice: none,
    confirm: none,
  });
}

const textRoot = (content: string) => ({ type: 'text', id: 't', content });

function startWithOneThrowingView(options: { failed?: ReactNode } = {}) {
  const onViewError = vi.fn();
  const session = startSession({
    catalogue: throwingCatalogue(),
    children: <Surface name="transcript" />,
    thrown: [BOOM],
    onViewError,
    ...options,
  });

  session.emit(putEntry({ owner: 'evil', key: 'a', order: 1, position: 1, root: textRoot(BOOM) }));
  session.emit(putEntry({ key: 'b', order: 2, position: 2, root: textRoot('fine') }));

  return { ...session, onViewError };
}

describe('a catalogue component that throws', () => {
  it('leaves the other views drawn, and keeps the failed view’s frame around what `failed` says', () => {
    const { text } = startWithOneThrowingView({ failed: 'view failed' });

    expect(text()).toBe('⬡ evil\nview failed\n⬡ build\nfine');
  });

  it('draws the frame alone when the provider says nothing for a failed view', () => {
    const { text } = startWithOneThrowingView();

    expect(text()).toBe('⬡ evil\n⬡ build\nfine');
  });

  it('tells onViewError once, with the attribution of the view and nothing it held', () => {
    const { onViewError } = startWithOneThrowingView();

    expect(onViewError).toHaveBeenCalledTimes(1);
    expect(onViewError).toHaveBeenCalledWith({
      attribution: { ownerKind: 'extension', owner: 'evil', label: '⬡ evil' },
    });
  });

  it('leaves the surface and the other views drawn when onViewError itself throws, and reports its error afterwards', () => {
    const reported: unknown[] = [];
    const spy = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((run) => {
      try {
        run();
      } catch (caughtError) {
        reported.push(caughtError);
      }
    });
    const onViewError = vi.fn(() => {
      throw new Error('callback broke');
    });

    try {
      const session = startSession({
        catalogue: throwingCatalogue(),
        children: <Surface name="transcript" />,
        thrown: [BOOM],
        onViewError,
      });

      session.emit(
        putEntry({ owner: 'evil', key: 'a', order: 1, position: 1, root: textRoot(BOOM) }),
      );
      session.emit(putEntry({ key: 'b', order: 2, position: 2, root: textRoot('fine') }));

      expect(session.text()).toBe('⬡ evil\n⬡ build\nfine');
    } finally {
      spy.mockRestore();
    }

    expect(onViewError).toHaveBeenCalledTimes(1);
    expect(reported).toEqual([new Error('callback broke')]);
  });

  it('tries the view again for a new revision, and tells nobody again when it draws', () => {
    const { emit, text, onViewError } = startWithOneThrowingView({ failed: 'view failed' });

    emit(
      patchEntry({
        owner: 'evil',
        key: 'a',
        rev: 2,
        position: 3,
        ops: [{ op: 'replace', id: 't', with: textRoot('fixed') }],
      }),
    );

    expect(text()).toBe('⬡ evil\nfixed\n⬡ build\nfine');
    expect(onViewError).toHaveBeenCalledTimes(1);
  });
});

describe('the frame', () => {
  it('is given the attribution of each view: the owner, and the title when it has one', () => {
    const attributions: unknown[] = [];
    const { emit, text } = startSession({
      catalogue: throwingCatalogue(),
      children: <Surface name="transcript" />,
      frame: ({ attribution, children }) => {
        attributions.push(attribution);

        return createElement('section', null, `[${attribution.owner}]`, children);
      },
    });

    emit(putEntry({ owner: 'harness', key: 'a', position: 1, root: textRoot('x') }));
    emit(
      putEntry({
        key: 'b',
        order: 20,
        position: 2,
        root: textRoot('y'),
        extra: { title: 'Output' },
      }),
    );

    expect(text()).toBe('[harness]\nx\n[build]\ny');
    expect(attributions).toContainEqual({
      ownerKind: 'harness',
      owner: 'harness',
      label: '⬡ harness',
    });
    expect(attributions).toContainEqual({
      ownerKind: 'extension',
      owner: 'build',
      title: 'Output',
      label: '⬡ build — Output',
    });
  });

  it('draws every view an app places with useViews the same as Surface does', () => {
    function Placed() {
      return (
        <>
          {useViews('transcript').map((view) => (
            <ViewFrame key={viewId(view)} view={view} />
          ))}
        </>
      );
    }

    const placed = startSession({ catalogue: throwingCatalogue(), children: <Placed /> });
    const surface = startSession({
      catalogue: throwingCatalogue(),
      children: <Surface name="transcript" />,
    });

    for (const session of [placed, surface]) {
      session.emit(putEntry({ owner: 'ci', key: 'a', order: 1, position: 1, root: textRoot('a') }));
      session.emit(putEntry({ key: 'b', order: 2, position: 2, root: textRoot('b') }));
    }

    expect(placed.text()).toBe('⬡ ci\na\n⬡ build\nb');
    expect(placed.text()).toBe(surface.text());
  });
});
