import {
  agentClosed,
  agentEvent,
  agentOpened,
  agentRunStarted,
  endedAs,
  replayedAt,
  stamped,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import type { SentFrames } from '@sheavly/client/testing/testing.types';
import { MAIN_AGENT, lostAgent } from '../../testing/tree-feed.fake.js';
import { messageIdOf } from './feed-items.fake.js';

const SESSION = { id: 'main', rootId: 'main', depth: 1 };

const prompt = (params: { name: string; n: number; order: number; text: string }) =>
  stamped({
    entry: agentRunStarted({
      name: params.name,
      n: params.n,
      cause: 'prompt',
      messageId: messageIdOf(params.n + params.order),
      text: params.text,
    }),
    order: params.order,
  });

const said = (params: { name: string; n: number; order: number; text: string; seq: number }) =>
  stamped({
    entry: agentEvent({
      name: params.name,
      n: params.n,
      event: { seq: params.seq, type: 'text_delta', text: params.text },
    }),
    order: params.order,
  });

/**
 * Test-only: a conversation reopened after a clean close. The old main agent's channel holds its
 * turn and closes `completed`; the new one (`main2`) is open with its run started. The old
 * channel's `end` frame comes (`oldEnd`) before the replay is complete (held, so first in `live`)
 * or after it, between two live entries of `main2` ("Again." and `done`); `tail` follows them.
 */
export function reopenedFeed(params: { oldEnd: 'in-replay' | 'live'; tail: SentFrames }): {
  frames: SentFrames;
  nodes: object[];
} {
  const { oldEnd, tail } = params;
  const oldEnded = endedAs({ name: 'main', reason: 'completed' });
  const main2 = { ...MAIN_AGENT, id: 'main2', title: 'main2' };

  return {
    frames: [
      treeEntry({ n: 0, type: 'opened' }),
      agentOpened('main'),
      agentOpened('main2'),
      stamped({
        entry: treeEntry({ n: 1, type: 'node_opened', fields: { node: MAIN_AGENT } }),
        order: 0,
      }),
      prompt({ name: 'main', n: 1, order: 1, text: 'first' }),
      said({ name: 'main', n: 2, order: 2, text: 'Working.', seq: 0 }),
      stamped({ entry: agentClosed({ name: 'main', n: 3 }), order: 3 }),
      stamped({
        entry: treeEntry({ n: 2, type: 'node_closed', fields: { node: lostAgent('main') } }),
        order: 4,
      }),
      stamped({
        entry: treeEntry({ n: 3, type: 'node_opened', fields: { node: main2 } }),
        order: 5,
      }),
      prompt({ name: 'main2', n: 1, order: 6, text: 'second' }),
      replayedAt({ name: 'tree', cursor: 's3' }),
      replayedAt({ name: 'main', cursor: 's3' }),
      ...(oldEnd === 'in-replay' ? [oldEnded] : []),
      replayedAt({ name: 'main2', cursor: 's1' }),
      said({ name: 'main2', n: 2, order: 7, text: 'Again.', seq: 0 }),
      ...(oldEnd === 'live' ? [oldEnded] : []),
      stamped({
        entry: agentEvent({
          name: 'main2',
          n: 3,
          event: { seq: 1, type: 'done', reason: 'completed', session: SESSION },
        }),
        order: 8,
      }),
      ...tail,
    ],
    nodes: [lostAgent('main'), main2],
  };
}

/** Test-only: what `main2` says after the frames that came before it, which a stopped feed never hears. */
export const saidAfter = (text: string) => said({ name: 'main2', n: 4, order: 9, text, seq: 2 });

/**
 * Test-only: a conversation whose server died in the middle of the turn "first": the old main
 * agent's channel holds the run, its text and then, written by the reopen, a `closed` entry (lost)
 * with no `done`; the tree holds the lost node and the restart, and the new main agent (`main2`)
 * follows. With `later`, the new main agent then answers "second" to its end.
 */
export function lostRunHistory(params: { later: boolean }): {
  frames: SentFrames;
  nodes: object[];
} {
  const { later } = params;
  const oldEntries = [
    prompt({ name: 'main', n: 1, order: 1, text: 'first' }),
    said({ name: 'main', n: 2, order: 2, text: 'Working.', seq: 0 }),
    stamped({ entry: agentClosed({ name: 'main', n: 3, lost: true }), order: 3 }),
  ];
  const treeEntries = [
    stamped({
      entry: treeEntry({ n: 1, type: 'node_closed', fields: { node: lostAgent('main') } }),
      order: 4,
    }),
    stamped({
      entry: treeEntry({
        n: 2,
        type: 'server_restarted',
        fields: { lostNodes: [], lostNodeCount: 1, approvalsGivenUp: 0 },
      }),
      order: 5,
    }),
  ];
  const newEntries = later
    ? [
        prompt({ name: 'main2', n: 1, order: 6, text: 'second' }),
        said({ name: 'main2', n: 2, order: 7, text: 'Again.', seq: 0 }),
        stamped({
          entry: agentEvent({
            name: 'main2',
            n: 3,
            event: { seq: 1, type: 'done', reason: 'completed', session: SESSION },
          }),
          order: 8,
        }),
      ]
    : [];

  return {
    frames: [
      treeEntry({ n: 0, type: 'opened' }),
      agentOpened('main'),
      agentOpened('main2'),
      ...oldEntries,
      ...treeEntries,
      ...newEntries,
      replayedAt({ name: 'tree', cursor: 's2' }),
      replayedAt({ name: 'main', cursor: 's3' }),
      replayedAt({ name: 'main2', ...(later && { cursor: 's3' }) }),
      endedAs({ name: 'tree', reason: 'completed' }),
      endedAs({ name: 'main', reason: 'completed' }),
      endedAs({ name: 'main2', reason: 'completed' }),
    ],
    nodes: [lostAgent('main'), { ...MAIN_AGENT, id: 'main2', title: 'main2' }],
  };
}
