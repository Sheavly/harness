import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { ConversationsError } from '../../errors/cli.errors.js';
import { askYesNoOn } from '../../service/ask.helper.js';
import { seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { manualMigration } from '../../testing/migration-deps.fake.js';
import { createConversationsCommand } from '../conversations.helper.js';
import { shortId } from '../short-id.utils.js';

// The confirmation of `delete` on a real server. The terminal is a pair of streams the test
// controls, read by the real yes/no reader: a process test has no terminal to type in.
const scenarios = useFinderScenarios();

/** A `delete` that is typed `answer` at its prompt, with what it asked and printed. */
async function deleteAnswering(params: { answer?: string; interactive?: boolean }) {
  const { answer, interactive = true } = params;
  const { client, server, older, newer, running } = await seedThree(scenarios);
  const input = new PassThrough();
  const output = new PassThrough();
  const out: string[] = [];
  const confirm = askYesNoOn({ input, output });
  const command = createConversationsCommand({
    findServer: () => Promise.resolve({ url: server.url, token: scenarios.cli.folders().token }),
    runChat: vi.fn(),
    reportFailure: vi.fn(),
    interactive,
    confirm,
    streams: { out: (text) => out.push(text), err: (text) => out.push(text) },
    migration: manualMigration({ terminal: false }).migration,
  });

  output.setEncoding('utf8');
  // No answer is the input closing with nothing typed (Ctrl+D, or a pipe that ends).
  if (answer === undefined) input.end();
  else input.write(`${answer}\n`);

  const failure = await command.run({ args: ['delete', shortId(older)], env: {} }).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  const { conversations } = await client.call('queryStoredConversations', { body: {} });

  return {
    older,
    newer,
    running,
    asked: String(output.read() ?? ''),
    printed: out.join(''),
    failure,
    kept: conversations.map(({ id }) => id),
  };
}

describe.skipIf(process.platform === 'win32')('sheavly conversations delete on a terminal', () => {
  it('asks the title, the short id and that it cannot be undone, and deletes on y', async () => {
    const { older, asked, printed, kept } = await deleteAnswering({ answer: 'y' });

    expect(asked).toBe(
      `Delete "the older conversation" (${shortId(older)})? This cannot be undone. [y/N] `,
    );
    expect(printed).toBe(`deleted "the older conversation" (${shortId(older)})\n`);
    expect(kept).not.toContain(older);
  }, 90_000);

  it('deletes on `Yes` in any case', async () => {
    const { older, kept } = await deleteAnswering({ answer: 'YES' });

    expect(kept).not.toContain(older);
  }, 90_000);

  it.each(['n', 'no', '', 'maybe'])(
    'deletes nothing and fails with `not deleted` when the answer is %j',
    async (answer) => {
      const { older, newer, running, printed, failure, kept } = await deleteAnswering({ answer });

      expect(failure).toBeInstanceOf(ConversationsError);
      expect(failure).toHaveProperty('message', 'not deleted');
      expect(printed).toBe('');
      expect(new Set(kept)).toEqual(new Set([older, newer, running]));
    },
    90_000,
  );

  it('counts the end of the input before an answer as no, and never waits for one', async () => {
    const { older, newer, running, failure, kept } = await deleteAnswering({});

    expect(failure).toHaveProperty('message', 'not deleted');
    expect(new Set(kept)).toEqual(new Set([older, newer, running]));
  }, 90_000);

  it('never asks without a terminal: it refuses and says to pass --yes', async () => {
    const { failure, kept, older, newer, running } = await deleteAnswering({
      answer: 'y',
      interactive: false,
    });

    expect(failure).toBeInstanceOf(ConversationsError);
    expect(failure).toHaveProperty(
      'message',
      expect.stringContaining('pass --yes to delete it without asking'),
    );
    expect(new Set(kept)).toEqual(new Set([older, newer, running]));
  }, 90_000);
});
