import { describe, expect, it, vi } from 'vitest';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { startMigrationServer } from '../../testing/migration-server.fake.js';

// Ctrl+C on the real command line. The server is a listener the test controls, which holds the
// first migration until the test lets it end, so the signal always arrives while one is running.
const scenarios = useFinderScenarios();
const IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];

/** The command on a server that holds each migration until `release`, once it asked for one. */
async function migrationHeld() {
  let release: () => void = () => {
    throw new Error('the migration is not held yet');
  };
  const hold = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  const server = await startMigrationServer({ scenarios, ids: IDS, hold });
  const command = scenarios.cli.begin({ BACKEND_URL: server.url, BACKEND_TOKEN: 'a-token' }, [
    'conversations',
    'migrate',
    '--json',
  ]);

  await vi.waitFor(() => expect(server.migrations()).toHaveLength(1), { timeout: 40_000 });

  return { command, server, release };
}

describe.skipIf(process.platform === 'win32')('sheavly conversations migrate, Ctrl+C', () => {
  it('lets the migration in hand finish on the first, starts no other, prints the summary and exits 130', async () => {
    const { command, server, release } = await migrationHeld();

    void command.stop('SIGINT');
    // The signal is handled in the child's event loop; let it land before the migration ends.
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();

    const exit = await command.exited;

    expect(exit.code).toBe(130);
    expect(JSON.parse(command.stdout())).toEqual({
      migrated: 1,
      hadChannels: 0,
      nothingToMigrate: 0,
      live: 0,
      failed: [],
      interrupted: true,
    });
    expect(command.stderr()).toBe('');
    expect(server.migrations()).toEqual([IDS[0]]);
  }, 90_000);

  it('ends the process at once on the second, while the migration is still running', async () => {
    const { command, release } = await migrationHeld();
    const first = command.stop('SIGINT');

    // The first signal alone must not end it: nothing has been released.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(command.stdout()).toBe('');

    const second = command.stop('SIGINT');

    expect(await second).toEqual({ code: null, signal: 'SIGINT' });
    expect(await first).toEqual({ code: null, signal: 'SIGINT' });
    release();
  }, 90_000);
});
