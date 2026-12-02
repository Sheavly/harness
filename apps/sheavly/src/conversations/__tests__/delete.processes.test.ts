import { describe, expect, it } from 'vitest';
import { listedRows, seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { shortId } from '../short-id.utils.js';

// `sheavly conversations delete`: the real command on a real server. A command with no terminal on
// its stdin never asks, so the prompt itself is tested in `delete-prompt.helper.test.ts`.
const scenarios = useFinderScenarios();
const { conversations } = scenarios;
const seeded = () => seedThree(scenarios);

/** The ids `list` shows now. */
async function listedIds(): Promise<string[]> {
  return listedRows((await conversations(['list', '--json'])).out).map(({ id }) => id);
}

describe.skipIf(process.platform === 'win32')('sheavly conversations delete', () => {
  it('refuses without --yes when there is no terminal to ask in, and deletes nothing', async () => {
    const { older, newer, running } = await seeded();
    const result = await conversations(['delete', shortId(older)]);

    expect(result.exit.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).toContain('there is no terminal to ask in');
    expect(result.err).toContain('pass --yes');
    expect(await listedIds()).toEqual([running, newer, older]);
  }, 90_000);

  it('deletes a stored conversation for good with --yes: it is no longer listed or kept', async () => {
    const { client, older, newer, running } = await seeded();
    const result = await conversations(['delete', older.slice(0, 5), '--yes']);

    expect(result.exit.code).toBe(0);
    expect(result.err).toBe('');
    expect(result.out).toBe(`deleted "the older conversation" (${shortId(older)})\n`);
    expect(await listedIds()).toEqual([running, newer]);

    const kept = await client.call('queryStoredConversations', { body: {} });

    expect(kept.conversations.map(({ id }) => id)).not.toContain(older);
  }, 90_000);

  it('takes --yes before the id as well', async () => {
    const { older } = await seeded();

    expect((await conversations(['delete', '--yes', shortId(older)])).exit.code).toBe(0);
    expect(await listedIds()).not.toContain(older);
  }, 90_000);

  it('refuses a running conversation, says to close it first, and leaves it running', async () => {
    const { client, older, newer, running } = await seeded();
    const result = await conversations(['delete', shortId(running), '--yes']);
    const live = await client.call('listConversations', {});

    expect(result.exit.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).toContain('"the running conversation"');
    expect(result.err).toContain('is running and was not deleted');
    expect(result.err).toContain('/close');
    expect(live.conversations.map(({ id }) => id)).toEqual([running]);
    expect(await listedIds()).toEqual([running, newer, older]);
  }, 90_000);

  it('takes exactly one id', async () => {
    const none = await conversations(['delete', '--yes']);
    const two = await conversations(['delete', 'aaaa1111', 'bbbb2222', '--yes']);

    expect([none.exit.code, two.exit.code]).toEqual([2, 2]);
    expect(two.err).toContain('takes one id, got 2 argument(s)');
  }, 60_000);
});
