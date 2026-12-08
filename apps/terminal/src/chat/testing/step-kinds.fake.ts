import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { itemFeed } from '../../testing/item-feed.fake.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { feedItems } from './feed-items.fake.js';

/**
 * Test-only: one step of every kind the chat draws, in order: a command with six lines of output,
 * a call that launched a task, a sub-agent's start, status and end (at depth 2), an extension's
 * event and an extension's node (a `deploy.run` titled `Deploy`).
 */
export function stepKindItems(): ChatItem[] {
  const items = feedItems();

  return [
    itemFeed.toolDone({
      n: 1,
      callId: 'c1',
      description: 'Run',
      result: { content: 'a\nb\nc\nd\ne\nf' },
    }),
    itemFeed.toolDone({ n: 2, callId: 'c2', description: 'Start it', launched: true }),
    items.card('started', { depth: 2 }),
    items.card('status', { depth: 2, status: 'reading' }),
    items.card('ended', { depth: 2, state: 'completed', outcome: 'completed' }),
    items.extensionEvent({ extension: 'jira', text: 'Linked ENG-1' }),
    {
      type: 'extension_node',
      node: {
        id: nodeIdSchema.parse('ext-1'),
        kind: 'deploy.run',
        title: 'Deploy',
        state: 'running',
        text: 'Deploy',
      },
    },
  ];
}
