import { describe, expect, it } from 'vitest';
import {
  answerWaitingApproval,
  askUnheardApproval,
  treeSummaryOf,
} from '@sheavly/runtime/testing/tree-actions.fake';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';

// A conversation that has had an approver keeps a request waiting while none is attached, and a
// client that claims approvals again sees it in the tree's snapshot and answers it; one that never
// had an approver refuses as before.

const servers = useOpenedServers();

type Served = Awaited<ReturnType<typeof servedConversation>>;

/** Claims approvals on the tree through the subscribe route; `leave.abort()` is the client going. */
async function claimApprovals(params: { world: Served; from: 'snapshot' | 'now' }) {
  const leave = new AbortController();
  const next = framesOf(
    await params.world.client.open('streamChannels', {
      id: params.world.id,
      body: { subscriptions: [{ channel: 'tree', from: params.from }], approvals: true },
      signal: leave.signal,
    }),
  );

  return { leave, next };
}

/** A client that claims again answers the approval that waits, and the tool that asked goes on. */
async function answeredByNewClaim(params: { world: Served; waiting: Promise<unknown> }) {
  const next = await claimApprovals({ world: params.world, from: 'now' });

  expect(await next.next()).toMatchObject({ event: 'head' });
  answerWaitingApproval(params.world.harness);
  await expect(params.waiting).resolves.toMatchObject({ decision: 'approve' });
  next.leave.abort();
}

/** The approval a client that left had waiting, as the registry holds it. */
function waitingApproval(world: Served) {
  const [asked] = world.harness.approvals.pending();

  if (!asked) throw new Error('the approval did not wait');

  return asked;
}

describe('an approval while no client is attached, over HTTP', () => {
  it('stays pending when its claimant disconnects, is in a new subscription’s snapshot, and is answered by a client that claims again', async () => {
    const world = await servedConversation({ servers });
    const { approvals } = world.harness;
    const first = await claimApprovals({ world, from: 'now' });

    expect(await first.next()).toMatchObject({ event: 'head' });

    const waiting = askUnheardApproval(world.harness);
    const asked = waitingApproval(world);

    expect(await first.next()).toMatchObject({ frame: { type: 'approval_requested' } });

    first.leave.abort();
    await until(() => !approvals.listening);

    // Nothing answered or gave it up: it waits, whatever the claimant did.
    expect(approvals.state(asked.id)).toBe('requested');
    expect(approvals.pending().map((request) => request.id)).toEqual([asked.id]);
    await world.harness.treeChannel?.flush();

    const second = await claimApprovals({ world, from: 'snapshot' });
    const snapshot = await second.next();

    expect(snapshot).toMatchObject({ event: 'snapshot', frame: { type: 'snapshot' } });
    expect(snapshot?.frame).toMatchObject({
      approvals: [{ request: { id: asked.id, command: 'git push' } }],
    });

    await world.client.send('answerApproval', {
      id: world.id,
      approval: asked.id,
      body: { response: { decision: 'approve' } },
    });

    // The tool that asked goes on with the answer.
    await expect(waiting).resolves.toMatchObject({ decision: 'approve' });
    expect(approvals.state(asked.id)).toBe('answered');
    second.leave.abort();
  });

  it('refuses a request when no client ever claimed approvals, as `no_listener`', async () => {
    const world = await servedConversation({ servers });
    const watcher = new AbortController();
    const next = framesOf(
      await world.client.open('streamChannels', {
        id: world.id,
        body: { subscriptions: [{ channel: 'tree', from: 'now' }] },
        signal: watcher.signal,
      }),
    );

    expect(await next()).toMatchObject({ event: 'head' });

    // Watching the tree is not a claim to answer.
    await expect(askUnheardApproval(world.harness)).rejects.toMatchObject({
      reason: 'no_listener',
      message: 'No one is listening for approvals',
    });
    expect(world.harness.approvals.pending()).toEqual([]);
    watcher.abort();
  });

  it('is not made to wait by a claim that was refused: a subscribe for a channel that does not exist leaves the next request refused', async () => {
    const world = await servedConversation({ servers });
    const response = await world.api.request(`/conversations/${world.id}/subscribe`, {
      method: 'QUERY',
      body: {
        subscriptions: [
          { channel: 'tree', from: 'now' },
          { channel: 'no-such-node', from: 'start' },
        ],
        approvals: true,
      },
    });

    expect(response.status).toBe(404);
    expect(serverErrorSchema.parse(await response.json()).error.code).toBe('not_found');
    await until(() => !world.harness.approvals.listening);

    // The refused claim is gone and left nothing behind: a request has no one to ask, as before.
    await expect(askUnheardApproval(world.harness)).rejects.toMatchObject({
      reason: 'no_listener',
      message: 'No one is listening for approvals',
    });
    expect(world.harness.approvals.pending()).toEqual([]);

    // A claim that is accepted does make one wait.
    const accepted = await claimApprovals({ world, from: 'now' });

    expect(await accepted.next()).toMatchObject({ event: 'head' });
    accepted.leave.abort();
    await until(() => !world.harness.approvals.listening);

    const waiting = askUnheardApproval(world.harness);

    expect(world.harness.approvals.pending()).toHaveLength(1);
    await answeredByNewClaim({ world, waiting });
  });

  it('counts a conversation stream that answers approvals once it has started, and one that does not never', async () => {
    const world = await servedConversation({ servers });
    const { approvals } = world.harness;
    const silent = new AbortController();

    await world.client.open('streamConversation', {
      id: world.id,
      body: {},
      signal: silent.signal,
    });
    silent.abort();
    await expect(askUnheardApproval(world.harness)).rejects.toMatchObject({
      reason: 'no_listener',
    });

    const leave = new AbortController();

    await world.client.open('streamConversation', {
      id: world.id,
      body: { approvals: true },
      signal: leave.signal,
    });
    await until(() => approvals.listening);
    leave.abort();
    await until(() => !approvals.listening);

    const waiting = askUnheardApproval(world.harness);

    expect(approvals.pending()).toHaveLength(1);
    await answeredByNewClaim({ world, waiting });
  });

  it('keeps a request made after the claimant left pending: not refused, and listed by the tree', async () => {
    const world = await servedConversation({ servers });
    const first = await claimApprovals({ world, from: 'now' });

    expect(await first.next()).toMatchObject({ event: 'head' });
    first.leave.abort();
    await until(() => !world.harness.approvals.listening);

    const waiting = askUnheardApproval(world.harness);

    await world.harness.treeChannel?.flush();

    const snapshot = await world.client.call('getTree', { id: world.id });

    expect(treeSummaryOf(snapshot).approvals).toBe(1);
    expect(world.harness.approvals.state(waitingApproval(world).id)).toBe('requested');

    // Answered by whoever attaches next, so nothing is left waiting when the test ends.
    const second = await claimApprovals({ world, from: 'now' });

    expect(await second.next()).toMatchObject({ event: 'head' });
    answerWaitingApproval(world.harness);
    await expect(waiting).resolves.toMatchObject({ decision: 'approve' });
    second.leave.abort();
  });
});
