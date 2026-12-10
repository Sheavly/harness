import { describe, expect, it } from 'vitest';
import type { ChannelLog } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { reopened, revivedOf, stopped } from '../../testing/restored-world.fake.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

type Spoiled = 'closed' | 'empty' | 'bytes' | 'unknown';

/**
 * A store whose channel of one node reads as damaged, as a channel a stopped process left can, and
 * that says which sessions' histories were asked for.
 */
class SpoiledChannels extends MemoryConversationStore {
  readonly spoiled = new Map<string, Spoiled>();
  readonly reads: string[] = [];

  override history(params: { id: ConversationId; session?: SessionId | undefined }) {
    if (params.session) this.reads.push(params.session);

    return super.history(params);
  }

  override channel(params: { id: ConversationId; channel: string }): ChannelLog {
    const log = super.channel(params);
    const how = this.spoiled.get(params.channel);

    if (how === undefined || how === 'closed') return log;

    return {
      append: async (entry) => log.append(entry),
      head: async () => {
        if (how === 'empty') return { count: 0, newest: undefined };

        const summary = await log.head();

        return how === 'bytes' && summary.newest
          ? { ...summary, newest: { ...summary.newest, cursor: 'b10' } }
          : summary;
      },
      read: (from) =>
        how === 'unknown' && from === 'start'
          ? (async function* () {
              for await (const entry of log.read(from)) yield { ...entry, format: 'future' };
            })()
          : log.read(from),
    };
  }
}

/** Damages the channel of `node` the way `how` says; a closed one really ends in `closed`. */
async function spoil(params: {
  store: SpoiledChannels;
  id: ConversationId;
  node: string;
  how: Spoiled;
}) {
  const { store, id, node, how } = params;

  store.spoiled.set(node, how);

  if (how !== 'closed') return;

  const held = await readChannel({ store, id, channel: node });

  await store.channel({ id, channel: node }).append({
    channel: node,
    cursor: `s${String(held.length)}`,
    at: 1,
    type: 'closed',
    state: 'lost',
  });
}

describe('reopening with the channels in view: an agent whose channel cannot be gone on from is not revived', () => {
  it.each<Spoiled>(['closed', 'empty', 'bytes', 'unknown'])(
    'a candidate whose channel is %s ends as a session, is lost in the tree, is never read, and is told once, while a healthy sibling is revived',
    async (how) => {
      const store = new SpoiledChannels();
      const world = await stopped(store);
      const problems: StoredChannelsProblem[] = [];
      const bad = world.nodes.running;

      await spoil({ store, id: world.id, node: bad, how });
      store.reads.length = 0;

      const host = await reopened({ ...world, onProblem: (p) => problems.push(p) });
      const { harness } = host.conversations.get(world.id);
      const snapshot = await host.conversations.tree(world.id);

      expect(revivedOf({ harness, world })).toEqual({
        running: 'interrupted',
        idle: 'idle',
        taken: [world.idle.id],
      });
      expect(snapshot.nodes.find(({ id }) => id === bad)).toMatchObject({ state: 'lost' });
      expect(snapshot.nodes.find(({ id }) => id === world.nodes.idle)).toMatchObject({
        state: 'idle',
      });
      expect(problems.filter(({ kind }) => kind === 'agent_channel_unreadable')).toEqual([
        { id: world.id, kind: 'agent_channel_unreadable', session: world.running.id },
      ]);
      // Its channel failed first, so its history is not read for nothing; the healthy one's is.
      expect(store.reads).toContain(world.idle.id);
      expect(store.reads).not.toContain(world.running.id);

      // An empty or byte-counted channel is closed as lost; an unknown form is left to the newer
      // release that wrote it, and a closed one already ends.
      if (how === 'empty' || how === 'bytes') {
        expect((await readChannel({ store, id: world.id, channel: bad })).at(-1)).toMatchObject({
          type: 'closed',
          state: 'lost',
        });
      }
    },
  );

  it.each<Spoiled>(['closed', 'unknown'])(
    'a main agent whose channel is %s is not kept under its id: it gets a new node and channel, what is under it ends as before, and it is told once',
    async (how) => {
      const store = new SpoiledChannels();
      const world = await stopped(store);
      const problems: StoredChannelsProblem[] = [];

      await spoil({ store, id: world.id, node: world.nodes.main, how });

      const host = await reopened({ ...world, onProblem: (p) => problems.push(p) });
      const { harness } = host.conversations.get(world.id);
      const mainNode = harness.sessions.nodeIdOf(harness.mainSession.id) ?? '';

      expect(harness.mainSession.id).toBe(world.harness.mainSession.id);
      expect(mainNode).not.toBe('');
      expect(mainNode).not.toBe(world.nodes.main);
      expect(harness.sessions.get(harness.mainSession.id)).toMatchObject({ state: 'idle' });
      expect(shapeOf(await readChannel({ store, id: world.id, channel: mainNode }))[0]).toBe(
        'opened s0',
      );
      // Under a main that was not gone on with, nothing goes on: each ends as it did before.
      expect(revivedOf({ harness, world })).toEqual({
        running: 'interrupted',
        idle: 'completed',
        taken: [],
      });
      expect(problems.filter(({ kind }) => kind === 'agent_channel_unreadable')).toEqual([
        { id: world.id, kind: 'agent_channel_unreadable', session: world.harness.mainSession.id },
      ]);
    },
  );
});
