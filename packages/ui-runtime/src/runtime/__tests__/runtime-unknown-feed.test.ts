import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { renderTree } from '../../render/render.utils.js';
import { recordingCatalogue } from '../../testing/recording-catalogue.fake.js';
import {
  entryEvent,
  patchEntry,
  putEntry,
  snapshotEvent,
  snapshotView,
} from '../../testing/view-entries.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { createUiRuntime } from '../runtime.helper.js';

const SECRET_CHILD = 'Delete everything';
const chart = {
  type: 'future-chart',
  id: 'chart',
  alt: 'a chart of the builds',
  children: [{ type: 'text', content: 'hidden series' }],
};
const gate = {
  type: 'future-gate',
  id: 'gate',
  children: [{ type: 'button', id: 'delete', label: SECRET_CHILD, action: { name: 'delete' } }],
};
const mainRef = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;

function started() {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
  });

  return { ...driver, runtime };
}

/** What a UI's catalogue was called with, and what it drew, for the view `main`. */
function drawn(runtime: ReturnType<typeof started>['runtime']) {
  const { catalogue, calls } = recordingCatalogue();
  const view = runtime.view(mainRef);

  if (!view) throw new Error('no view');

  return { calls, drawn: renderTree({ catalogue, root: view.root, widthClass: 'medium' }) };
}

describe('a feed that holds a component this version does not know', () => {
  it('reaches the UI only as core components, from a snapshot and from a later entry', () => {
    const { runtime, emit } = started();

    emit(
      snapshotEvent({
        position: 1,
        views: [
          snapshotView({
            root: {
              type: 'stack',
              id: 'root',
              children: [{ type: 'text', id: 'slot', content: 'old' }, chart, gate],
            },
          }),
        ],
      }),
    );

    const first = drawn(runtime);

    expect(
      first.calls.every((type) => (CORE_COMPONENT_TYPES as readonly string[]).includes(type)),
    ).toBe(true);
    expect(first.calls).toEqual(['stack', 'text', 'text', 'text']);
    expect(first.drawn).toBe('stack[text,text,text]');

    emit(
      entryEvent(
        patchEntry({
          rev: 2,
          ops: [{ op: 'replace', id: 'slot', with: { type: 'future-meter', id: 'slot' } }],
        }),
      ),
    );

    const second = drawn(runtime);

    expect(second.calls).toEqual(['stack', 'text', 'text', 'text']);
    expect(runtime.state()).toBe('live');
    expect(runtime.view(mainRef)?.rev).toBe(2);
  });

  it('degrades what a node holds: its alt, a marker, never its children', () => {
    const { runtime, emit } = started();

    emit(entryEvent(putEntry({ root: { type: 'stack', children: [chart, gate] } })));

    const view = runtime.view(mainRef);

    expect(view?.root).toEqual({
      type: 'stack',
      children: [
        { type: 'text', content: 'a chart of the builds' },
        { type: 'text', content: '[future-gate not shown]', tone: 'muted' },
      ],
    });
    expect(JSON.stringify(view)).not.toContain(SECRET_CHILD);
    expect(JSON.stringify(view)).not.toContain('hidden series');
  });

  it('refuses a hostile unknown node, deep or huge, as damage and never throws', () => {
    const { runtime, emit } = started();
    let deep: unknown = { type: 'text', content: 'x' };

    for (let level = 0; level < 100_000; level += 1) {
      deep = { type: 'future-box', children: [deep] };
    }

    const huge = { type: 'future-box', alt: 'x', payload: 'y'.repeat(300_000) };

    expect(() => {
      emit(entryEvent(putEntry({ root: deep })));
      emit(entryEvent(putEntry({ key: 'huge', root: huge })));
      emit(snapshotEvent({ views: [snapshotView({ root: deep }), snapshotView({ root: huge })] }));
    }).not.toThrow();
    expect(runtime.views('transcript')).toEqual([]);
    expect(runtime.diagnostics()).toMatchObject({ unknownComponents: 0, errors: 0 });
  });

  it('counts the same nodes once however often an unrelated part of the view is patched', () => {
    const { runtime, emit } = started();
    const root = {
      type: 'stack',
      id: 'root',
      children: [{ type: 'text', id: 'slot', content: 'v0' }, chart, gate],
    };

    emit(entryEvent(putEntry({ root })));

    for (let rev = 2; rev <= 6; rev += 1) {
      const content = `v${String(rev)}`;
      const ops = [{ op: 'replace', id: 'slot', with: { type: 'text', id: 'slot', content } }];

      emit(entryEvent(patchEntry({ rev, ops })));
    }

    expect(runtime.view(mainRef)?.rev).toBe(6);
    expect(runtime.diagnostics().unknownComponents).toBe(2);

    emit(
      entryEvent(
        patchEntry({
          rev: 7,
          ops: [{ op: 'append', id: 'root', items: [{ type: 'future-meter', id: 'meter' }] }],
        }),
      ),
    );

    expect(runtime.diagnostics().unknownComponents).toBe(3);
  });

  it('counts each node it degraded once for each view put, and nothing as damage', () => {
    const { runtime, emit } = started();

    emit(entryEvent(putEntry({ root: { type: 'stack', id: 'root', children: [chart, gate] } })));
    runtime.view(mainRef);
    runtime.views('transcript');

    expect(runtime.diagnostics()).toMatchObject({
      unknownComponents: 2,
      unknownComponentViews: 0,
      invalidEvents: 0,
      invalidSnapshotViews: 0,
    });
  });
});
