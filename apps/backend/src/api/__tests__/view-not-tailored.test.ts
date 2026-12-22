import { describe, expect, it } from 'vitest';
import { watchViews } from '@sheavly/client/views/watch-views.helper';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { ExtensionUi } from '@sheavly/extension/ui/ui.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { manifestOf } from '../../testing/manifest.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';

// A view is never tailored to the UIs attached: the host is not a renderer, and a views channel
// that held something different for each audience could not be replayed, since a replay serves
// every UI the same entries. So everything an extension does with `context.ui` (a view of each
// kind and surface, a notification, and every change a handle makes) must store the same entries
// and give the same snapshot whether nobody follows the conversation or several UIs do, each
// saying what it draws. The one field that may differ is `at`, when an entry was written: it is
// not the view. This test is the guard of the rule that says nothing that writes a view reads
// presence (`harness/no-presence-in-view-writing`), which sees only some of the ways to read it.

const served = useServedExtensions();

/** A UI that draws a prompt, a panel and the media component, and one that says nothing. */
const drawsMedia: AttachedUiCapabilities = {
  catalogue: { major: 1, minor: 0 },
  components: ['media', 'chart'],
  surfaces: ['prompt', 'panel', 'status'],
  sources: ['frames', 'node-output'],
  input: ['pointer', 'key', 'text'],
};

type Authored = Parameters<ExtensionUi['put']>[0]['view'];

const line = (id: string, content: string): Authored => ({ type: 'text', id, content });
const stack = (id: string, children: Authored[]): Authored => ({ type: 'stack', id, children });

/** An extension that may show two kinds of view on three surfaces, and keeps its `context.ui`. */
function painter() {
  const held: { ui?: ExtensionUi } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name: 'painter',
      ui: {
        views: ['painter.board', 'painter.log'],
        surfaces: ['transcript', 'panel', 'notification'],
      },
    }),
    activate: ({ ui }) => {
      held.ui = ui;

      return {};
    },
  });

  return {
    extension,
    /** Every call `context.ui` has, in one turn: a view of each kind and surface, a notification, each handle method. */
    doEverything: () => {
      const { ui } = held;

      if (!ui) throw new Error('painter has not activated');

      const board = ui.put({
        key: 'board',
        kind: 'painter.board',
        surface: 'transcript',
        view: stack('board', [line('first', 'one')]),
      });
      const log = ui.put({
        key: 'log',
        kind: 'painter.log',
        surface: 'panel',
        title: 'Log',
        view: stack('log', [line('entry', 'first')]),
      });

      ui.notify({ title: 'Done', body: 'all good' });
      board.replace('first', line('first', 'two'));
      board.append('board', [line('second', 'three'), line('third', 'four')]);
      board.remove('third');
      log.put(stack('log', [line('entry', 'again')]));
      board.close();
    },
  };
}

/**
 * A conversation of `painter` followed by `watching` UIs (each with its capabilities, or none to
 * say), in which everything is done once everyone is attached: the entries of its stored views
 * channel and the views snapshot, each as one string, without the time they were written.
 */
async function everythingDoneWhileWatchedBy(watching: (AttachedUiCapabilities | undefined)[]) {
  const { extension, doEverything } = painter();
  const world = await served.serve({ extensions: [extension], kept: true });
  const id = conversationIdSchema.parse(world.id);
  const { harness } = world.conversations.get(id);
  const { store } = world;
  const stop = new AbortController();
  const watches = await Promise.all(
    watching.map((capabilities) =>
      watchViews({
        client: world.client,
        id,
        onChange: () => undefined,
        signal: stop.signal,
        ...(capabilities && { capabilities }),
      }),
    ),
  );

  if (!store || !harness.viewsChannel) throw new Error('a kept conversation has its views channel');

  await until(() => harness.presence.snapshot().subscribers === watching.length);
  doEverything();

  const snapshot = await harness.viewsChannel.snapshot();
  const attached = harness.presence.snapshot();

  await harness.viewsChannel.flush();

  const stored = await readChannel({ store, id, channel: 'views' });

  stop.abort();
  await Promise.all(watches.map(({ ended }) => ended));

  return {
    attached,
    entries: stored.map((entry) => JSON.stringify({ ...entry, at: 0 })),
    snapshot: JSON.stringify({ ...snapshot, at: 0 }),
  };
}

describe('everything an extension does with context.ui', () => {
  it('stores the same entries and gives the same snapshot with nobody attached and with two UIs that draw different things', async () => {
    const alone = await everythingDoneWhileWatchedBy([]);
    const watched = await everythingDoneWhileWatchedBy([drawsMedia, undefined]);

    // The UIs were there when it was done: one said what it draws, one said nothing.
    expect(alone.attached.subscribers).toBe(0);
    expect(watched.attached.subscribers).toBe(2);
    expect([...watched.attached.components].sort()).toEqual(['chart', 'media']);
    expect([...watched.attached.surfaces].sort()).toEqual(['panel', 'prompt', 'status']);
    // Something was written for each of the calls, so the comparison holds more than one entry.
    expect(watched.entries.length).toBeGreaterThan(3);
    // Byte for byte: no entry says who was attached, and none differs for it.
    expect(watched.entries).toEqual(alone.entries);
    expect(watched.snapshot).toEqual(alone.snapshot);
  });
});
