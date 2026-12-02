import { describe, expect, it } from 'vitest';
import { listedRows, seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { shortId } from '../short-id.utils.js';

// `sheavly conversations list` and `rename`: the real command on a real server, with conversations
// made through its API and a fake model. The first prompt of each is its title.
const scenarios = useFinderScenarios();
const { conversations, serverWithModel } = scenarios;
const seeded = () => seedThree(scenarios);

/** A line of the table: the short id, the state, a local time, then the title. */
function row(params: { id: string; state: string; title: string }): RegExp {
  const { id, state, title } = params;

  return new RegExp(`^${shortId(id)} +${state} +\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d +${title}$`);
}

describe.skipIf(process.platform === 'win32')('sheavly conversations list', () => {
  it('lists the stored conversations newest first with a running one marked', async () => {
    const { older, newer, running } = await seeded();
    const result = await conversations(['list']);
    const [heading, ...rows] = result.out.trimEnd().split('\n');

    expect(result.exit.code).toBe(0);
    expect(result.err).toBe('');
    expect(heading).toMatch(/^ID +STATE +LAST ACTIVE +TITLE$/);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(
      row({ id: running, state: 'running', title: 'the running conversation' }),
    );
    expect(rows[1]).toMatch(row({ id: newer, state: 'stored', title: 'the newer conversation' }));
    expect(rows[2]).toMatch(row({ id: older, state: 'stored', title: 'the older conversation' }));
  }, 90_000);

  it('prints the same conversations as JSON with --json, whole and with no colour', async () => {
    const { client, older, newer, running } = await seeded();
    const result = await conversations(['list', '--json']);
    const stored = await client.call('queryStoredConversations', { body: {} });
    const rows = listedRows(result.out);

    expect(result.exit.code).toBe(0);
    expect(result.out).not.toContain('\u001b');
    expect(rows.map(({ id }) => id)).toEqual([running, newer, older]);
    expect(rows.map(({ state }) => state)).toEqual(['running', 'stored', 'stored']);
    expect(rows.map(({ title }) => title)).toEqual([
      'the running conversation',
      'the newer conversation',
      'the older conversation',
    ]);
    expect(rows.map(({ updatedAt }) => updatedAt)).toEqual(
      rows.map(({ id }) => stored.conversations.find((each) => each.id === id)?.updatedAt),
    );
    expect(rows[0]?.updatedAt).toBeGreaterThan(rows[1]?.updatedAt ?? Infinity);
    expect(rows[1]?.updatedAt).toBeGreaterThan(rows[2]?.updatedAt ?? Infinity);
  }, 90_000);

  it('says `no conversations` when there are none, and prints an empty array with --json', async () => {
    await serverWithModel();

    expect((await conversations(['list'])).out).toBe('no conversations\n');
    expect((await conversations(['list', '--json'])).out).toBe('[]\n');
  }, 90_000);

  it('refuses an argument it does not take with exit 2', async () => {
    const result = await conversations(['list', '--all']);

    expect(result.exit.code).toBe(2);
    expect(result.err).toContain('has no option "--all"');
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('sheavly conversations rename', () => {
  it('names a running conversation from an id prefix, the words joined, and list shows it', async () => {
    const { running } = await seeded();
    const result = await conversations(['rename', running.slice(0, 6), 'my', 'new', 'name']);
    const listed = listedRows((await conversations(['list', '--json'])).out);

    expect(result.exit.code).toBe(0);
    expect(result.out).toBe(`renamed ${shortId(running)} to "my new name"\n`);
    expect(listed.find(({ id }) => id === running)?.title).toBe('my new name');
  }, 90_000);

  it.each([
    ['a running', 'running', 'the running conversation'],
    ['a stored', 'older', 'the older conversation'],
  ] as const)(
    'refuses a bad title for %s conversation in the server’s own words, without the title, and changes nothing',
    async (_, which, kept) => {
      const target = (await seeded())[which];
      const title = 'z'.repeat(81);
      const result = await conversations(['rename', shortId(target), title]);
      const listed = listedRows((await conversations(['list', '--json'])).out);

      expect(result.exit.code).toBe(1);
      expect(result.err).toBe('sheavly: title: must be at most 80 characters\n');
      expect(result.err).not.toContain(title);
      expect(result.out).toBe('');
      expect(listed.find(({ id }) => id === target)?.title).toBe(kept);
    },
    90_000,
  );

  it('names a stored conversation, which list shows with its last activity as it was', async () => {
    const { older, newer, running } = await seeded();
    const before = listedRows((await conversations(['list', '--json'])).out);
    const result = await conversations(['rename', older.slice(0, 8), 'a', 'stored', 'name']);
    const after = listedRows((await conversations(['list', '--json'])).out);

    expect(result.exit.code).toBe(0);
    expect(result.err).toBe('');
    expect(result.out).toBe(`renamed ${shortId(older)} to "a stored name"\n`);
    expect(after.map(({ id }) => id)).toEqual([running, newer, older]);
    expect(after.find(({ id }) => id === older)).toEqual({
      ...before.find(({ id }) => id === older),
      title: 'a stored name',
    });
    expect(after.find(({ id }) => id === newer)).toEqual(before.find(({ id }) => id === newer));
  }, 90_000);

  it('keeps the stored name when the conversation is resumed', async () => {
    const { client, older } = await seeded();

    await conversations(['rename', older.slice(0, 8), 'kept name']);
    await client.call('reopenConversation', { id: older });

    expect((await client.call('getConversation', { id: older })).title).toBe('kept name');
  }, 90_000);

  it('needs an id and a title', async () => {
    const result = await conversations(['rename', 'abcd']);

    expect(result.exit.code).toBe(2);
    expect(result.err).toContain('takes an id and a title');
  }, 60_000);
});
