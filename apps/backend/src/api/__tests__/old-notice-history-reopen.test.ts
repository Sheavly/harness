import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from '../../testing/backend.fake.js';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { appendOldNotices, cutBeforeFirstNotice } from '../../testing/old-notice-history.fake.js';
import { locatedConversation } from '../../testing/pre-channel-conversation.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';
import { OLD_COMMAND } from '../../testing/testing.constants.js';

// A conversation stored by an earlier version holds notices whose task snapshot names no kind. It
// reopens with its history, and the model is sent the notice as it always was.

const runs = useSubAgentRuns();

/** A run that has ended, its folders on disk, and what a test changes in them before a reopen. */
async function closedRun() {
  const run = await runs.ranFirst();

  await run.backend.conversations.close(run.id);

  const home = path.join(run.base, 'home');
  const { conversation } = await locatedConversation({ home, id: run.id });
  const [agent] = await readdir(path.join(conversation, 'agents'));

  if (!agent) throw new Error('the run left no sub-agent history');

  return {
    run,
    home,
    mainHistory: path.join(conversation, 'history.jsonl'),
    agentHistory: path.join(conversation, 'agents', agent),
  };
}

/**
 * A new backend over the folders of `run`, which answers every call and keeps what it was sent,
 * with the conversation reopened on it: the status of the reopen and the messages it then holds.
 */
async function reopenedOver(params: { home: string; base: string; id: string }) {
  const sent: string[] = [];
  const backend = testBackend({
    home: params.home,
    workspace: path.join(params.base, 'project'),
    fetch: async (input, init) => {
      sent.push(await new Request(input, init).text());

      return fakeFetch([
        { type: 'response.output_text.delta', delta: 'ok' },
        { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
      ]).fetch(input, init);
    },
  });

  const reopened = await backend.call(`/stored-conversations/${params.id}/reopen`, {
    method: 'POST',
  });
  const messages = await (await backend.call(`/conversations/${params.id}/messages`)).text();

  return { backend, sent, status: reopened.status, messages };
}

describe('reopening a conversation whose history holds notices of an old shape', () => {
  it('opens with its history, and the model is sent the notice', async () => {
    const { run, home, mainHistory } = await closedRun();

    await appendOldNotices({ file: mainHistory });

    const { backend, sent, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"task-finished"');
    expect(messages).toContain(OLD_COMMAND);
    expect(messages).toContain('Reading the notes.');

    await ranPrompt({ client: backend.client, id: run.id, text: 'And now?' });

    expect(sent.filter((text) => text.includes(OLD_COMMAND))).not.toHaveLength(0);
    expect(sent.join('')).toContain('harness-notice kind=\\"task-finished\\"');
    expect(backend.logged.join('\n')).not.toContain('api.request_failed');
    await backend.conversations.closeAll();
  });

  it('reads the report a sub-agent owes from its history, whatever shape the notices in it have', async () => {
    const { run, home, mainHistory, agentHistory } = await closedRun();

    await cutBeforeFirstNotice({ file: mainHistory });
    await appendOldNotices({ file: agentHistory });

    const { backend, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"agent-report"');
    expect(messages).toContain('Child finished.');
    expect(messages).not.toContain('"outcome":"interrupted"');
    await backend.conversations.closeAll();
  });
});
