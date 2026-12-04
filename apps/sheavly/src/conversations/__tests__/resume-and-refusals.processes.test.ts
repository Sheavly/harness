import { describe, expect, it } from 'vitest';
import { seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { shortId } from '../short-id.utils.js';

// `sheavly conversations resume`, the refusals every command shares (unknown id, no server) and
// the help, with the real command line.
const scenarios = useFinderScenarios();
const { cli, conversations } = scenarios;
const seeded = () => seedThree(scenarios);

describe.skipIf(process.platform === 'win32')('sheavly conversations resume', () => {
  it('opens the chat on the stored conversation the prefix names, which is then running', async () => {
    const { client, older } = await seeded();
    const result = await conversations(['resume', older.slice(0, 8)], {}, '/exit\n');
    const live = await client.call('listConversations', {});

    expect(result.exit.code).toBe(0);
    expect(result.out).toContain(`→ conversation ${older}`);
    // Leaving with /exit detaches: the reopened conversation stays on the server.
    expect(live.conversations.map(({ id }) => id)).toContain(older);
  }, 90_000);

  it('attaches to a running conversation as `sheavly chat --resume` does', async () => {
    const { running } = await seeded();
    const result = await conversations(['resume', shortId(running)], {}, '/exit\n');

    expect(result.exit.code).toBe(0);
    expect(result.out).toContain(`→ conversation ${running} (resume with --resume)`);
  }, 90_000);
});

describe.skipIf(process.platform === 'win32')(
  'sheavly conversations, an id that names nothing',
  () => {
    it('refuses an unknown prefix and a whole id that is not listed, on every command', async () => {
      await seeded();

      const unlisted = '00000000-0000-4000-8000-0000000000aa';

      for (const args of [
        ['rename', 'ffffffff', 'title'],
        ['resume', 'ffffffff'],
        ['delete', 'ffffffff', '--yes'],
        ['delete', unlisted, '--yes'],
      ]) {
        const result = await conversations(args);
        const wanted = args[1] ?? '';

        expect(result.exit.code).toBe(1);
        expect(result.out).toBe('');
        expect(result.err).toBe(`sheavly: no conversation matches "${wanted}"\n`);
      }
    }, 90_000);

    it('refuses a prefix of fewer than four characters', async () => {
      await seeded();

      const result = await conversations(['resume', 'ab']);

      expect(result.exit.code).toBe(1);
      expect(result.err).toContain('too short to name a conversation');
    }, 90_000);
  },
);

describe.skipIf(process.platform === 'win32')('sheavly conversations with no server', () => {
  it('says how to start one and exits 1 for every command, printing nothing on stdout', async () => {
    for (const args of [
      ['list'],
      ['list', '--json'],
      ['rename', 'abcd1234', 'title'],
      ['resume', 'abcd1234'],
      ['delete', 'abcd1234', '--yes'],
    ]) {
      const result = await conversations(args);

      expect(result.exit.code).toBe(1);
      expect(result.out).toBe('');
      expect(result.err).toContain('Start one with `sheavly serve`');
    }
  }, 90_000);
});

describe('sheavly conversations help', () => {
  it('lists the group once in `sheavly --help`', async () => {
    const made = await cli.startAndWaitForExit({}, ['--help']);
    const lines = made.stdout().split('\n');

    expect((await made.exited).code).toBe(0);
    expect(lines.filter((line) => /^ {2}conversations {2}/.test(line))).toHaveLength(1);
  }, 60_000);

  it('lists the five subcommands for the group, and for each one, without starting anything', async () => {
    for (const args of [
      ['--help'],
      ['list', '--help'],
      ['rename', '--help'],
      ['delete', '-h'],
      ['migrate', '--help'],
    ]) {
      const result = await conversations(args);

      expect(result.exit.code).toBe(0);
      expect(result.out).toContain('Usage: sheavly conversations <command> [options]');

      for (const name of ['list', 'rename', 'resume', 'delete', 'migrate']) {
        expect(result.out).toContain(`  ${name} `);
      }
    }
  }, 90_000);

  it('refuses a missing or unknown subcommand with exit 2', async () => {
    const missing = await conversations([]);
    const unknown = await conversations(['close']);

    expect([missing.exit.code, unknown.exit.code]).toEqual([2, 2]);
    expect(unknown.err).toBe(
      '"sheavly conversations" takes one of list, rename, resume, delete, migrate, got "close". Run "sheavly conversations --help".\n',
    );
  }, 60_000);
});
