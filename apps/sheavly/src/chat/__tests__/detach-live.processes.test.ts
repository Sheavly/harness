import { describe, expect, it, vi } from 'vitest';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';

// Leaving a chat detaches: `/exit` leaves the conversation live on the server, its run going and
// its queued lines waiting; `/close` ends it. Input that simply ends closes it too (the tests of
// `--resume` rely on that). The real command on a real server, its input a pipe that holds the
// typed line and then ends.
const scenarios = useFinderScenarios();
const { cli, chat, serverWithModel } = scenarios;

/** A conversation with a run going (the model's answer is held) and a line waiting behind it. */
async function busyConversation() {
  const held = Promise.withResolvers<undefined>();
  const { client, model } = await serverWithModel({ hold: held.promise });
  const { id } = await client.call('startConversation', {
    body: { workspace: cli.folders().project },
  });

  await client.call('sendPrompt', { id, body: { text: 'first line' } });
  await vi.waitFor(() => expect(model.listener.requests().length).toBeGreaterThan(0), {
    timeout: 30_000,
  });
  await client.call('sendPrompt', { id, body: { text: 'second line' } });
  await vi.waitFor(
    async () => expect((await client.call('getQueue', { id })).queued).toEqual(['second line']),
    { timeout: 30_000 },
  );

  return { client, model, id, release: () => held.resolve(undefined) };
}

describe.skipIf(process.platform === 'win32')('sheavly chat leaving a live conversation', () => {
  it('detaches on /exit: the conversation stays live, its run goes on and its queued line waits', async () => {
    const { client, model, id, release } = await busyConversation();
    const result = await chat(['--resume', id], {}, '/exit\n');

    expect(result.exit.code).toBe(0);
    expect(result.out).toContain(
      `→ detached from conversation ${id}; a run is still going and 1 line is queued. /stop stops it, /close ends the conversation, resume with --resume ${id}`,
    );
    expect(result.out).not.toContain('conversation ended');

    const { conversations } = await client.call('listConversations', {});

    expect(conversations.map((conversation) => conversation.id)).toEqual([id]);
    expect((await client.call('getConversation', { id })).running).toBe(true);
    expect((await client.call('getQueue', { id })).queued).toEqual(['second line']);

    // The run was not stopped: once the model answers, its reply is in the history.
    release();
    await vi.waitFor(
      async () =>
        expect(JSON.stringify(await client.call('getMessages', { id }))).toContain(model.reply),
      { timeout: 30_000 },
    );
  }, 90_000);

  it('comes back to a detached conversation with --resume, which finds it live', async () => {
    const { client, id, release } = await busyConversation();

    await chat(['--resume', id], {}, '/exit\n');
    release();

    const again = await chat(['--resume', id], {}, '/exit\n');

    expect(again.exit.code).toBe(0);
    expect(again.out).toContain(`→ conversation ${id} (resume with --resume)`);
    expect((await client.call('getConversation', { id })).id).toBe(id);
  }, 90_000);

  it('ends the conversation on /close: it leaves the live ones and is kept as closed', async () => {
    const { client, id, release } = await busyConversation();
    const result = await chat(['--resume', id], {}, '/close\n');

    release();

    expect(result.exit.code).toBe(0);
    expect(result.out).toContain('→ conversation ended');
    expect(result.out).not.toContain('detached from conversation');
    expect((await client.call('listConversations', {})).conversations).toEqual([]);
  }, 90_000);
});
