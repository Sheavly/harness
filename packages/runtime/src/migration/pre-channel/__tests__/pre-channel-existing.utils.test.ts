import { describe, expect, it } from 'vitest';
import { PreChannelError } from '../../../errors/pre-channel.errors.js';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelEffortSchema, modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import type { AgentChannel } from '../pre-channel-existing.types.js';
import { existingTreeEntries } from '../pre-channel-existing.utils.js';

const MAIN = sessionIdSchema.parse('main-session');
const CHILD = sessionIdSchema.parse('child-session');
const GRANDCHILD = sessionIdSchema.parse('grandchild-session');

const main = (overrides: Partial<Extract<SessionInfo, { depth: 1 }>> = {}): SessionInfo => ({
  id: MAIN,
  rootId: MAIN,
  depth: 1,
  title: 'Chat',
  state: 'idle',
  startedAt: 100,
  ...overrides,
});

const child = (params: { id: typeof CHILD; parent: typeof MAIN; call: string; at: number }) =>
  ({
    id: params.id,
    rootId: MAIN,
    depth: 2,
    parentId: params.parent,
    startedByCall: callIdSchema.parse(params.call),
    title: `work of ${params.id}`,
    state: 'completed',
    startedAt: params.at,
    endedAt: params.at + 5,
  }) satisfies SessionInfo;

/** The main session and two sub-agents of it, each started by the call and at the time given. */
const twoChildren = (params: {
  first: { call: string; at: number };
  second: { call: string; at: number };
}): SessionInfo[] => [
  main(),
  child({ id: CHILD, parent: MAIN, ...params.first }),
  child({ id: GRANDCHILD, parent: MAIN, ...params.second }),
];

const channel = (params: {
  id: string;
  parent?: string;
  startedAt?: number;
  spawnedBy?: string;
  at?: number;
}): AgentChannel => ({
  id: nodeIdSchema.parse(params.id),
  parent: params.parent === undefined ? undefined : nodeIdSchema.parse(params.parent),
  startedAt: params.startedAt ?? 100,
  spawnedBy: params.spawnedBy,
  at: params.at ?? 100,
});

const fallback = {
  title: 'Conversation',
  modelId: modelIdSchema.parse('00000000-0000-4000-8000-0000000000a2'),
  effort: modelEffortSchema.parse('medium'),
};

/** The entries for `sessions`, each parsed as the tree channel holds it, with the nodes in a list. */
function treeFor(params: {
  sessions: SessionInfo[];
  released?: SessionInfo[];
  channels: AgentChannel[];
}) {
  const entries = existingTreeEntries({
    sessions: params.sessions,
    released: params.released ?? [],
    channels: params.channels,
    fallback,
    at: 900,
  }).map((entry) => treeChannelEntrySchema.parse(entry));
  const nodes = entries.flatMap((entry) =>
    entry.type === 'node_closed'
      ? [
          {
            id: entry.node.id,
            parent: entry.node.parent,
            state: entry.node.state,
            sessionId: 'sessionId' in entry.node ? entry.node.sessionId : undefined,
          },
        ]
      : [],
  );

  return { entries, nodes };
}

describe('the entries of the tree of a conversation that has its agent channels', () => {
  it('opens the tree, then closes a node for each session, named by the channel that holds its work', () => {
    const { entries, nodes } = treeFor({
      sessions: [main(), child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 })],
      channels: [
        channel({ id: 'chan-main', at: 100 }),
        channel({
          id: 'chan-child',
          parent: 'chan-main',
          startedAt: 150,
          spawnedBy: 'call-1',
          at: 150,
        }),
      ],
    });

    expect(entries.map(({ type }) => type)).toEqual(['opened', 'node_closed', 'node_closed']);
    expect(entries.map((entry) => entry.cursor)).toEqual(['s0', 's1', 's2']);
    expect(nodes.map(({ id, sessionId, parent }) => ({ id, sessionId, parent }))).toEqual([
      { id: 'chan-main', sessionId: MAIN, parent: undefined },
      { id: 'chan-child', sessionId: CHILD, parent: 'chan-main' },
    ]);
  });

  it('ends a node as a reopen would: a main agent closed, a sub-agent still running lost', () => {
    const running = {
      ...child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 }),
      state: 'running' as const,
    };
    const { endedAt: _gone, ...open } = running;
    const { nodes } = treeFor({
      sessions: [main(), open],
      channels: [],
    });

    expect(nodes.map(({ state }) => state)).toEqual(['completed', 'lost']);
  });

  it('makes a node for each life of a session, oldest first, all naming the one session', () => {
    const { nodes } = treeFor({
      sessions: [main()],
      channels: [channel({ id: 'second', at: 300 }), channel({ id: 'first', at: 200 })],
    });

    expect(nodes.map(({ id, sessionId }) => ({ id, sessionId }))).toEqual([
      { id: 'first', sessionId: MAIN },
      { id: 'second', sessionId: MAIN },
    ]);
  });

  it('names a session no channel holds the work of by its own id, under the newest life of its parent', () => {
    const { nodes } = treeFor({
      sessions: [main(), child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 })],
      channels: [channel({ id: 'old', at: 100 }), channel({ id: 'new', at: 200 })],
    });

    expect(nodes.map(({ id, parent }) => ({ id, parent }))).toEqual([
      { id: 'old', parent: undefined },
      { id: 'new', parent: undefined },
      { id: CHILD, parent: 'new' },
    ]);
  });

  it('hangs a node under its session’s parent when the node its channel named is not on the tree', () => {
    const { nodes } = treeFor({
      sessions: [main(), child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 })],
      channels: [
        channel({ id: 'chan-main' }),
        channel({ id: 'chan-child', parent: 'gone', startedAt: 150, spawnedBy: 'call-1' }),
      ],
    });

    expect(nodes.find(({ id }) => id === 'chan-child')?.parent).toBe('chan-main');
  });

  it('leaves a channel no session starts alone', () => {
    const { nodes } = treeFor({
      sessions: [main()],
      channels: [channel({ id: 'chan-main' }), channel({ id: 'stranger', startedAt: 777 })],
    });

    expect(nodes.map(({ id }) => id)).toEqual(['chan-main']);
  });

  it('fails with ambiguous_channels when a channel fits two different sessions, rather than choosing one', () => {
    const attempt = () =>
      treeFor({
        sessions: twoChildren({
          first: { call: 'call-1', at: 150 },
          second: { call: 'call-1', at: 150 },
        }),
        channels: [
          channel({ id: 'chan-main' }),
          channel({ id: 'chan-child', startedAt: 150, spawnedBy: 'call-1' }),
        ],
      });

    expect(attempt).toThrow(PreChannelError);
    expect(attempt).toThrow(expect.objectContaining({ reason: 'ambiguous_channels' }));
  });

  it('does not fail for two sessions that start alike when no channel is theirs: each is named by its own id', () => {
    const { nodes } = treeFor({
      sessions: twoChildren({
        first: { call: 'call-1', at: 150 },
        second: { call: 'call-1', at: 150 },
      }),
      channels: [channel({ id: 'chan-main' })],
    });

    expect(nodes.map(({ id }) => id)).toEqual(['chan-main', CHILD, GRANDCHILD]);
  });

  it('does not fail for a call id that two sessions repeat at different times: the start tells them apart', () => {
    const { nodes } = treeFor({
      sessions: twoChildren({
        first: { call: 'call-1', at: 150 },
        second: { call: 'call-1', at: 160 },
      }),
      channels: [
        channel({ id: 'chan-main' }),
        channel({ id: 'chan-late', startedAt: 160, spawnedBy: 'call-1', at: 160 }),
        channel({ id: 'chan-early', startedAt: 150, spawnedBy: 'call-1', at: 150 }),
      ],
    });

    expect(nodes.map(({ id, sessionId }) => ({ id, sessionId }))).toEqual([
      { id: 'chan-main', sessionId: MAIN },
      { id: 'chan-early', sessionId: CHILD },
      { id: 'chan-late', sessionId: GRANDCHILD },
    ]);
  });

  it('fails when two channels of one session opened at the same time, so their order is unknown', () => {
    const attempt = () =>
      treeFor({
        sessions: [main()],
        channels: [channel({ id: 'one', at: 300 }), channel({ id: 'two', at: 300 })],
      });

    expect(attempt).toThrow(expect.objectContaining({ reason: 'ambiguous_channels' }));
  });

  it('is not ambiguous for a session in both lists, released and put back: it is one session', () => {
    expect(() =>
      treeFor({ sessions: [main()], released: [main()], channels: [channel({ id: 'chan-main' })] }),
    ).not.toThrow();
  });

  it('puts the node of a released parent before its child’s, though the child was released first', () => {
    const parent = child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 });
    const grandchild = {
      ...child({ id: GRANDCHILD, parent: MAIN, call: 'call-2', at: 160 }),
      depth: 3,
      parentId: CHILD,
    } satisfies SessionInfo;
    const { nodes, entries } = treeFor({
      sessions: [main()],
      released: [grandchild, parent],
      channels: [],
    });

    expect(nodes.map(({ id }) => id)).toEqual([MAIN, CHILD, GRANDCHILD]);
    expect(nodes.at(-1)?.parent).toBe(CHILD);
    // The releases keep the order they happened in.
    expect(
      entries.flatMap((entry) => (entry.type === 'session_released' ? [entry.sessionId] : [])),
    ).toEqual([GRANDCHILD, CHILD]);
  });

  it('tells two sessions that started in one millisecond apart by the call that started each', () => {
    const { nodes } = treeFor({
      sessions: twoChildren({
        first: { call: 'call-1', at: 150 },
        second: { call: 'call-2', at: 150 },
      }),
      channels: [
        channel({ id: 'chan-main' }),
        channel({ id: 'chan-two', startedAt: 150, spawnedBy: 'call-2', at: 151 }),
        channel({ id: 'chan-one', startedAt: 150, spawnedBy: 'call-1', at: 152 }),
      ],
    });

    expect(nodes.map(({ id, sessionId }) => ({ id, sessionId }))).toEqual([
      { id: 'chan-main', sessionId: MAIN },
      { id: 'chan-one', sessionId: CHILD },
      { id: 'chan-two', sessionId: GRANDCHILD },
    ]);
  });

  it('writes a release for each released session after the nodes, with its parent and start', () => {
    const released = child({ id: CHILD, parent: MAIN, call: 'call-1', at: 150 });
    const { entries } = treeFor({ sessions: [main()], released: [released], channels: [] });
    const release = entries.at(-1);

    expect(entries.map(({ type }) => type)).toEqual([
      'opened',
      'node_closed',
      'node_closed',
      'session_released',
    ]);
    expect(release).toMatchObject({
      type: 'session_released',
      sessionId: CHILD,
      parentSessionId: MAIN,
      startedAt: 150,
    });
  });
});
