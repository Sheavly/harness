import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { OptionalSurface } from '../../catalogue/catalogue.types.js';
import { createUiRuntime } from '../../runtime/runtime.helper.js';
import type { UiRuntime } from '../../runtime/runtime.types.js';
import { coreSamples } from '../../testing/core-samples.fake.js';
import { entryEvent, putEntry } from '../../testing/view-entries.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { renderTextUi, surfaceText, viewTextOf } from '../text-ui.utils.js';

const samples = coreSamples();

function runtimeWith(params: { surfaces: OptionalSurface[]; entries: Record<string, unknown>[] }) {
  const { feed, emit } = fakeViewFeed();
  const runtime = createUiRuntime({
    feed,
    capabilities: { components: [], surfaces: params.surfaces },
  });

  for (const entry of params.entries) emit(entryEvent(entry));

  return runtime;
}

describe('viewTextOf', () => {
  it.each(CORE_COMPONENT_TYPES)(
    'is the protocol’s viewText of the resolved %s a runtime holds',
    (type) => {
      const runtime = runtimeWith({
        surfaces: [],
        entries: [putEntry({ root: samples[type] })],
      });
      const [view] = runtime.views('transcript');

      expect(view).toBeDefined();
      expect(view && viewTextOf({ view, runtime })).toBe(view && viewText(view.root));
    },
  );
});

describe('surfaceText and renderTextUi', () => {
  const entries = [
    putEntry({ key: 'chat', order: 1, root: { type: 'text', content: 'hello' } }),
    putEntry({
      key: 'info',
      owner: 'harness',
      order: 2,
      surface: 'panel',
      root: samples.kv,
      extra: { title: 'Info' },
    }),
    putEntry({
      key: 'toast',
      order: 3,
      surface: 'notification',
      root: { type: 'text', content: 'saved' },
      extra: { title: 'Saved', ttl: 5_000 },
    }),
    putEntry({
      key: 'run',
      order: 4,
      surface: 'status',
      root: { type: 'stack', children: [samples.progress, { type: 'text', content: 'tests' }] },
    }),
  ];

  it('frames each view with who it belongs to, and with its title when it has one', () => {
    const runtime = runtimeWith({ surfaces: ['status', 'panel', 'notification'], entries });

    expect(surfaceText({ runtime, surface: 'transcript' })).toBe('⬡ build\nhello');
    expect(surfaceText({ runtime, surface: 'panel' })).toBe('⬡ harness — Info\nBranch: main');
    expect(surfaceText({ runtime, surface: 'notification' })).toBe('⬡ build — Saved\nsaved');
  });

  it('draws the status as one line, the parts of a stack joined', () => {
    const runtime = runtimeWith({ surfaces: ['status', 'panel', 'notification'], entries });

    expect(surfaceText({ runtime, surface: 'status' })).toBe(
      '⬡ build: [####----] 50% Build (running)  tests',
    );
  });

  it('writes the transcript, the panels, the notifications and the status, a blank line apart', () => {
    const runtime = runtimeWith({ surfaces: ['status', 'panel', 'notification'], entries });

    expect(renderTextUi(runtime)).toBe(
      [
        '⬡ build\nhello',
        '⬡ harness — Info\nBranch: main',
        '⬡ build — Saved\nsaved',
        '⬡ build: [####----] 50% Build (running)  tests',
      ].join('\n\n'),
    );
  });

  it('writes the views of surfaces the UI does not draw in the transcript, in their place', () => {
    const runtime = runtimeWith({ surfaces: [], entries });

    expect(surfaceText({ runtime, surface: 'panel' })).toBe('');
    expect(surfaceText({ runtime, surface: 'status' })).toBe('');
    expect(renderTextUi(runtime).split('\n\n')).toEqual([
      '⬡ build\nhello',
      '⬡ harness — Info\nBranch: main',
      '⬡ build — Saved\nsaved',
      '⬡ build\n[####----] 50% Build (running)\ntests',
    ]);
  });

  it('is empty when there is nothing to draw', () => {
    expect(renderTextUi(runtimeWith({ surfaces: [], entries: [] }))).toBe('');
  });

  const panelTitled = (title: string) =>
    runtimeWith({
      surfaces: ['panel'],
      entries: [
        putEntry({
          surface: 'panel',
          root: { type: 'text', content: 'x' },
          extra: { title },
        }),
      ],
    });

  it.each(['Pa\u001b[2Jnel', 'Pa\u202Enel', 'Pa\u200Bnel'])(
    'never draws a view whose title the wire refuses (%j)',
    (title) => {
      const runtime = panelTitled(title);

      expect(surfaceText({ runtime, surface: 'panel' })).toBe('');
      expect(runtime.diagnostics().invalidEvents).toBe(1);
    },
  );

  it('cleans a title anyway, in case a source hands over a view the wire would refuse', () => {
    const runtime = panelTitled('Panel');
    const [view] = runtime.views('panel');
    const hostile = view && { ...view, title: 'Pa\u001b[2Jnel\u202E' };

    const handsOver: UiRuntime = {
      capabilities: () => runtime.capabilities(),
      widthClass: () => runtime.widthClass(),
      views: () => (hostile ? [hostile] : []),
      view: (ref) => runtime.view(ref),
      resolve: (node) => runtime.resolve(node),
      subscribeView: (params) => runtime.subscribeView(params),
      subscribeSurface: (params) => runtime.subscribeSurface(params),
      state: () => runtime.state(),
      subscribeState: (listener) => runtime.subscribeState(listener),
      resync: () => runtime.resync(),
      diagnostics: () => runtime.diagnostics(),
      live: () => runtime.live(),
      frames: () => runtime.frames(),
      media: () => runtime.media(),
      local: () => runtime.local(),
      actions: () => runtime.actions(),
      close: () => runtime.close(),
    };

    expect(hostile).toBeDefined();
    expect(surfaceText({ runtime: handsOver, surface: 'panel' })).toBe('⬡ build — Panel\nx');
  });
});
