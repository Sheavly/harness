import { describe, expect, it, vi } from 'vitest';
import { ExitError } from '../../errors/cli.errors.js';
import { seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { manualMigration } from '../../testing/migration-deps.fake.js';
import { startMigrationServer } from '../../testing/migration-server.fake.js';
import { restartWithoutChannels } from '../../testing/old-layout.fake.js';
import { createConversationsCommand } from '../conversations.helper.js';
import { watchInterrupt } from '../migrate-interrupt.helper.js';

// `migrate` on a real server with the process's clock, timer and Ctrl+C held by the test.
const scenarios = useFinderScenarios();

/**
 * Runs `args` of the command against the server at `url`, with its clock, timer and Ctrl+C in
 * `world`. The first Ctrl+C arrives when the `interruptAfter`th conversation is reported migrated.
 */
async function runMigrate(params: {
  url: string;
  args: string[];
  world: ReturnType<typeof manualMigration>;
  interruptAfter?: number;
}) {
  const { url, args, world, interruptAfter } = params;
  const out: string[] = [];
  const err: string[] = [];
  let migrated = 0;
  const command = createConversationsCommand({
    findServer: () => Promise.resolve({ url, token: scenarios.cli.folders().token }),
    runChat: vi.fn(),
    reportFailure: vi.fn(),
    interactive: false,
    confirm: vi.fn(),
    streams: {
      out: (text) => out.push(text),
      err: (text) => {
        err.push(text);

        if (text.includes(' migrated · ')) migrated += 1;

        if (migrated === interruptAfter) world.interrupt();
      },
    },
    migration: world.migration,
  });
  const failure = await command.run({ args, env: {} }).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  return { out: out.join(''), err, failure };
}

/** A `migrate` of the older and the newer conversation stored without channels, and what it did. */
async function migrateWith(params: { terminal: boolean; interruptAfterFirst?: boolean }) {
  const { older, newer, server } = await seedThree(scenarios);
  const restarted = await restartWithoutChannels({ scenarios, server, ids: [older, newer] });
  const world = manualMigration({ terminal: params.terminal });

  return runMigrate({
    url: restarted.url,
    args: ['migrate'],
    world,
    ...(params.interruptAfterFirst ? { interruptAfter: 1 } : {}),
  });
}

describe.skipIf(process.platform === 'win32')('sheavly conversations migrate, drawn', () => {
  it('on a terminal never prints a line break until a conversation is done, and clears its line first', async () => {
    const { err, out, failure } = await migrateWith({ terminal: true });
    const finals = err.filter((text) => text.endsWith('\n'));

    expect(failure).toBeUndefined();
    expect(finals).toHaveLength(2);
    expect(finals.every((text) => /^\[\d\/3\] [0-9a-f]{8} migrated · \d+s\n$/.test(text))).toBe(
      true,
    );

    // A conversation this small may be done before the first status says it runs, so there may be
    // no frame at all; every one that is drawn replaces the line it is on, and the clear is bare.
    for (const text of err.filter((each) => !each.endsWith('\n'))) {
      expect(text === '\r\u001b[K' || text.startsWith('\r\u001b[K[')).toBe(true);
    }

    expect(out).toContain('Migrated 2, already had channels 1,');
  }, 120_000);

  it('stops after the conversation in hand on the first Ctrl+C, says so, and exits 130', async () => {
    const { out, err, failure } = await migrateWith({
      terminal: false,
      interruptAfterFirst: true,
    });
    const lines = err.join('').split('\n');

    expect(failure).toBeInstanceOf(ExitError);
    expect(failure).toHaveProperty('code', 130);
    // The oldest conversation is done first, so the newest, which a person resumes, is left.
    expect(lines.filter((line) => line.includes(' migrated · '))).toHaveLength(1);
    expect(out).toMatch(
      /^Migrated 1, [^\n]*, interrupted\nProcessed 1 of 3 conversations \(33%\)\n$/,
    );
  }, 120_000);
});

const IDS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

/** The command on a listener that holds two stored conversations and answers each migration `answer`. */
async function runOnListener(params: {
  answer?: { outcome: 'migrated' | 'failed'; reason?: string };
  interruptAfter?: number;
  watchInterrupt?: () => { signal: AbortSignal; stop: () => void };
}) {
  const { answer, interruptAfter, watchInterrupt } = params;
  const server = await startMigrationServer({
    scenarios,
    ids: IDS,
    hold: Promise.resolve(),
    ...(answer ? { answer } : {}),
  });
  const world = manualMigration({
    terminal: false,
    ...(watchInterrupt ? { watchInterrupt } : {}),
  });

  return runMigrate({
    url: server.url,
    args: ['migrate'],
    world,
    ...(interruptAfter ? { interruptAfter } : {}),
  });
}

describe.skipIf(process.platform === 'win32')(
  'sheavly conversations migrate, Ctrl+C timing',
  () => {
    it('is not interrupted by a Ctrl+C that comes after the last conversation was done', async () => {
      const { out, failure } = await runOnListener({ interruptAfter: IDS.length });

      expect(failure).toBeUndefined();
      expect(out).toBe(
        'Migrated 2, already had channels 0, nothing to migrate 0, skipped live 0, failed 0\nProcessed 2 of 2 conversations (100%)\n',
      );
    });

    it('is interrupted, and exits 130, by a Ctrl+C that leaves a conversation undone', async () => {
      const { out, failure } = await runOnListener({ interruptAfter: 1 });

      expect(failure).toHaveProperty('code', 130);
      expect(out).toContain(', interrupted\nProcessed 1 of 2 conversations (50%)\n');
    });
  },
);

describe.skipIf(process.platform === 'win32')('sheavly conversations migrate, server text', () => {
  it('writes a reason with control characters, in each line and in the summary, as escaped text', async () => {
    const { out, err } = await runOnListener({
      answer: { outcome: 'failed', reason: 'bad\u001b[2J' },
    });

    expect(err.join('')).not.toContain('\u001b');
    expect(err.join('')).toContain('failed (bad\\u001b[2J) · ');
    expect(out).toContain('failed 2 (reasons: bad\\u001b[2J ×2)');
  });

  it('cuts a long reason in each line and in the summary', async () => {
    const { out, err } = await runOnListener({
      answer: { outcome: 'failed', reason: 'x'.repeat(100) },
    });
    const line = err.find((text) => text.includes('failed ('));

    expect(line).toContain(`failed (${'x'.repeat(39)}…)`);
    expect(out).toContain(`(reasons: ${'x'.repeat(39)}… ×2)`);
  });

  it('removes its Ctrl+C listener again when the command ends in an error', async () => {
    const before = process.listenerCount('SIGINT');
    const { failure } = await runOnListener({
      answer: { outcome: 'failed', reason: 'incomplete' },
      watchInterrupt,
    });

    expect(failure).toBeInstanceOf(ExitError);
    expect(process.listenerCount('SIGINT')).toBe(before);
  });
});
