import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { listedRows, seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { restartWithoutChannels } from '../../testing/old-layout.fake.js';
import { shortId } from '../short-id.utils.js';

// `sheavly conversations migrate`: the real command on a real server. The conversations are made
// through the API and then stored the way a release before the channel layout left them: the
// server is stopped, each one's `channels/` folder is removed from the test's own home, and a
// server is started again on that home (a running one caches what it has read).
const scenarios = useFinderScenarios();
const { conversations } = scenarios;

const talliedSchema = z.object({
  migrated: z.number(),
  hadChannels: z.number(),
  nothingToMigrate: z.number(),
  live: z.number(),
  failed: z.array(z.object({ id: z.string(), reason: z.string().min(1) })),
  interrupted: z.boolean(),
});

/** The three conversations of `seedThree`, the older and the newer without channels. */
async function oldLayouts(damaged: 'older' | 'none' = 'none') {
  const seeded = await seedThree(scenarios);
  const { older, newer, server } = seeded;

  await restartWithoutChannels({
    scenarios,
    server,
    ids: [older, newer],
    damaged: damaged === 'older' ? [older] : [],
  });

  return seeded;
}

/** What `list --json` says now: every row, in order, with its time of last activity. */
async function listing() {
  return listedRows((await conversations(['list', '--json'])).out);
}

describe.skipIf(process.platform === 'win32')('sheavly conversations migrate', () => {
  it('migrates what has no channels, counts the rest, and a second run has nothing to do', async () => {
    await oldLayouts();

    const before = await listing();
    const first = await conversations(['migrate']);

    expect(first.exit.code).toBe(0);
    expect(first.out).toBe(
      'Migrated 2, already had channels 1, nothing to migrate 0, skipped live 0, failed 0\nProcessed 3 of 3 conversations (100%)\n',
    );
    // Without a terminal each conversation that did work ends with one plain line.
    expect(first.err.split('\n').filter((line) => line !== '')).toEqual(
      expect.arrayContaining([expect.stringMatching(/^\[\d\/3\] [0-9a-f]{8} migrated · \d+s$/)]),
    );
    expect(await listing()).toEqual(before);

    const second = await conversations(['migrate']);

    expect(second.exit.code).toBe(0);
    expect(second.out).toContain('Migrated 0, already had channels 3,');
    expect(second.err).toBe('');
    expect(await listing()).toEqual(before);
  }, 120_000);

  it('migrates only the conversations the ids name, whole or by prefix, and refuses a word that names none', async () => {
    const { older, newer } = await oldLayouts();
    const only = await conversations(['migrate', shortId(older), '--json']);
    const unknown = await conversations(['migrate', 'zzzz']);
    const tooShort = await conversations(['migrate', 'ab']);
    const rest = await conversations(['migrate', newer, '--json']);

    expect(talliedSchema.parse(JSON.parse(only.out))).toMatchObject({
      migrated: 1,
      hadChannels: 0,
    });
    expect([unknown.exit.code, tooShort.exit.code]).toEqual([1, 1]);
    expect(unknown.err).toContain('no conversation matches "zzzz"');
    expect(tooShort.err).toContain('too short');
    expect([unknown.out, tooShort.out]).toEqual(['', '']);
    expect(talliedSchema.parse(JSON.parse(rest.out))).toMatchObject({
      migrated: 1,
      hadChannels: 0,
    });
  }, 120_000);

  it('prints one JSON object with full ids on stdout and nothing on stderr with --json', async () => {
    const { older } = await oldLayouts('older');
    const result = await conversations(['migrate', '--json']);
    const tally = talliedSchema.parse(JSON.parse(result.out));

    expect(result.err).toBe('');
    expect(result.out.trimEnd().split('\n')).toHaveLength(1);
    expect(tally).toMatchObject({ migrated: 1, hadChannels: 1, live: 0, interrupted: false });
    expect(tally.failed.map(({ id }) => id)).toEqual([older]);
  }, 120_000);

  it('counts a conversation whose stream cannot be read as failed under its reason, goes on, and exits 1', async () => {
    const { older, newer } = await oldLayouts('older');
    const result = await conversations(['migrate']);

    expect(result.exit.code).toBe(1);
    expect(result.out).toMatch(
      /^Migrated 1, already had channels 1, nothing to migrate 0, skipped live 0, failed 1 \(reasons: [\w.-]+ ×1\)\n/,
    );
    expect(result.err).toMatch(new RegExp(`${shortId(older)} failed \\(`));

    const retried = await conversations(['migrate', newer, '--json']);

    expect(talliedSchema.parse(JSON.parse(retried.out))).toMatchObject({ hadChannels: 1 });
  }, 120_000);

  it('skips a running conversation and counts it as live, without asking the server about it', async () => {
    const { running } = await seedThree(scenarios);
    const result = await conversations(['migrate', '--json']);
    const only = await conversations(['migrate', shortId(running), '--json']);

    expect(talliedSchema.parse(JSON.parse(result.out))).toMatchObject({
      migrated: 0,
      hadChannels: 2,
      live: 1,
      failed: [],
    });
    expect(result.exit.code).toBe(0);
    expect(talliedSchema.parse(JSON.parse(only.out))).toMatchObject({ live: 1, hadChannels: 0 });
  }, 120_000);

  it('takes no word that is an option it does not know', async () => {
    const result = await conversations(['migrate', '--dry-run']);

    expect(result.exit.code).toBe(2);
    expect(result.err).toContain('has no option "--dry-run"');
  }, 60_000);
});
