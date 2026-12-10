import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from '../../testing/backend.fake.js';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { modelRequest } from '../../testing/model-request.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';

// A sub-agent that finished a run and stayed idle survives a restart: the reopened conversation
// gives it back under the same node id, `control` messages it, and it runs again on its stored
// history, on the model it had.

const runs = useSubAgentRuns();

const CHILD_TASK = 'READER_TASK';
const FOLLOW_UP = 'FOLLOW_UP_QUESTION';

const done = {
  type: 'response.completed',
  response: { usage: { input_tokens: 1, output_tokens: 1 } },
};
const text = (delta: string) => ({ type: 'response.output_text.delta', delta });

/**
 * The model of the second life: the main agent messages the restored sub-agent by its node on its
 * first call and then ends; the sub-agent's calls are recorded and answered.
 */
function secondLifeModel(params: { node: string; childRequests: string[] }): typeof fetch {
  let mainCalls = 0;

  return async (input, init) => {
    const request = await modelRequest(input, init);

    if (request.task === CHILD_TASK) {
      params.childRequests.push(JSON.stringify(request.input));

      return fakeFetch([text('Continued answer.'), done]).fetch(input, init);
    }

    mainCalls += 1;

    if (mainCalls > 1) return fakeFetch([text('Main is done.'), done]).fetch(input, init);

    return fakeFetch([
      {
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          call_id: 'ctl-1',
          name: 'control',
          arguments: JSON.stringify({
            description: 'Ask the reader a follow-up',
            id: params.node,
            action: 'message',
            text: FOLLOW_UP,
          }),
        },
      },
      done,
    ]).fetch(input, init);
  };
}

describe('a sub-agent that stayed idle across a restart', () => {
  it('is messaged by its node id after the reopen, and goes on from its stored history as the same node', async () => {
    const first = await runs.ranFirst();
    const { id, child, base } = first;

    await first.backend.conversations.close(id);

    const childRequests: string[] = [];
    const second = testBackend({
      home: path.join(base, 'home'),
      workspace: path.join(base, 'project'),
      fetch: secondLifeModel({ node: child, childRequests }),
    });

    try {
      const reopened = await second.call(`/stored-conversations/${id}/reopen`, { method: 'POST' });

      expect(reopened.status).toBe(200);

      const before = (await second.client.call('getTree', { id })).nodes.find(
        (node) => node.id === child,
      );

      // Back as it was left: idle, under the node the model's history names.
      expect(before).toMatchObject({ kind: 'agent', state: 'idle', lastOutcome: 'completed' });

      await ranPrompt({ client: second.client, id, text: 'ask the reader more' });
      await vi.waitFor(() => expect(childRequests).toHaveLength(1), { timeout: 10_000 });

      const asked = childRequests[0] ?? '';

      // It went on from what it already did (its first run's answer is in what it was sent), with
      // the follow-up as its next prompt.
      expect(asked).toContain('Child finished.');
      expect(asked).toContain(FOLLOW_UP);

      await vi.waitFor(
        async () => {
          const after = (await second.client.call('getTree', { id })).nodes.find(
            (node) => node.id === child,
          );

          expect(after).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
        },
        { timeout: 10_000 },
      );
    } finally {
      await second.conversations.closeAll();
    }
  });
});
