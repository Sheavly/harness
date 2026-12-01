import { describe, expect, it } from 'vitest';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import { approvalRequest, treeSnapshot } from '@sheavly/client/testing/frames.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import type { AskedApproval } from '../client.types.js';
import { FAKE_CONVERSATION, fakeConversationDetails } from '../../testing/workbook-run.fake.js';
import { backendOver } from '../../testing/remote-conversation.fake.js';
import { MAIN_AGENT, until } from '../../testing/tree-feed.fake.js';
import { openConversation } from '../conversation.helper.js';
import { closeSession } from '../session.helper.js';

const NOT_LIVE = { refuse: { status: 404, code: 'not_found', message: 'not running' } } as const;

/** A backend where the conversation is live (`live`) or only stored, and what it was asked. */
function backendWith(params: { live: boolean; more?: FakeHandlers }) {
  const server = fakeServer({
    getConversation: () => (params.live ? fakeConversationDetails('/work') : NOT_LIVE),
    reopenConversation: () => ({ id: FAKE_CONVERSATION }),
    closeConversation: () => undefined,
    ...params.more,
  });

  return {
    backend: backendOver(server),
    names: () => server.calls.map(({ name }) => name),
  };
}

describe('--resume: attach to a live conversation, reopen a stored one', () => {
  it('takes a live conversation as it is: it asks, and reopens, starts and stops nothing', async () => {
    const { backend, names } = backendWith({ live: true });
    const conversation = await openConversation({ backend, resume: FAKE_CONVERSATION });

    expect(conversation.id).toBe(FAKE_CONVERSATION);
    expect(names()).toEqual(['getConversation']);
  });

  it('reads what the chat runs on from the live conversation, with no prompt sent yet', async () => {
    const { backend } = backendWith({ live: true });
    const conversation = await openConversation({ backend, resume: FAKE_CONVERSATION });
    const details = await conversation.details();

    expect(details.workspace).toBe('/work');
    expect(details.permissionMode).toBe(fakeConversationDetails('/work').permissionMode);
    expect(details.model.name).toBe(fakeConversationDetails('/work').model.name);
  });

  it('leaves a conversation another front end is attached to alone: the same calls as for any live one', async () => {
    // Nothing tells an attached front end from a client that created it: only a read is made, so
    // nothing is taken over (no close, reopen, queue edit or stop).
    const { backend, names } = backendWith({ live: true });

    await openConversation({ backend, resume: FAKE_CONVERSATION });

    expect(names().filter((name) => name !== 'getConversation')).toEqual([]);
  });

  it('reopens one that is not live, from its saved history', async () => {
    const { backend, names } = backendWith({ live: false });
    const conversation = await openConversation({ backend, resume: FAKE_CONVERSATION });

    expect(conversation.id).toBe(FAKE_CONVERSATION);
    expect(names()).toEqual(['getConversation', 'reopenConversation']);
  });

  it('fails with the refusal when the id is no conversation at all, as reopening says it', async () => {
    const { backend } = backendWith({
      live: false,
      more: {
        reopenConversation: () => ({
          refuse: { status: 404, code: 'not_found', message: 'No stored conversation' },
        }),
      },
    });

    await expect(openConversation({ backend, resume: FAKE_CONVERSATION })).rejects.toThrow(
      'No stored conversation',
    );
  });

  it('does not reopen for a failure that is not "not running"', async () => {
    const { backend, names } = backendWith({
      live: true,
      more: { getConversation: () => ({ refuse: { status: 500, code: 'internal' } }) },
    });

    await expect(openConversation({ backend, resume: FAKE_CONVERSATION })).rejects.toBeInstanceOf(
      RefusedError,
    );
    expect(names()).toEqual(['getConversation']);
  });

  it('is closed by `closeSession`, the way a one-shot entry point or `/close` ends it: a resumed live one included', async () => {
    const { backend, names } = backendWith({ live: true });
    const conversation = await openConversation({ backend, resume: FAKE_CONVERSATION });

    await closeSession({ backend, conversation });

    expect(names()).toEqual(['getConversation', 'closeConversation']);
  });
});

describe('--resume: the approvals of a conversation that was left', () => {
  it('asks the one still waiting, once, and not the one answered while away', async () => {
    // The tree's snapshot holds only what waits now: a-1 was answered while the chat was away.
    const waiting = { node: 'main', request: approvalRequest('a-2') };
    const { backend } = backendWith({
      live: true,
      more: {
        async *streamChannels() {
          yield treeSnapshot({ n: 9, nodes: [MAIN_AGENT], approvals: [waiting] });
          await new Promise<never>(() => undefined);
        },
      },
    });
    const conversation = await openConversation({ backend, resume: FAKE_CONVERSATION });
    const asked: AskedApproval[] = [];
    const stop = new AbortController();

    await conversation.watchApprovals({
      onApproval: (approval) => asked.push(approval),
      onGone: () => undefined,
      signal: stop.signal,
    });
    await until(() => asked.length > 0);
    stop.abort();

    expect(asked.map(({ request }) => request.id)).toEqual(['a-2']);
  });
});
