import { describe, expect, it, vi } from 'vitest';
import { listedRows, seedThree } from '../../testing/conversations-world.fake.js';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';
import { manualMigration } from '../../testing/migration-deps.fake.js';
import { createConversationsCommand } from '../conversations.helper.js';
import { shortId } from '../short-id.utils.js';

// The group works on the server `BACKEND_URL` names, as `sheavly chat` does, and never on a
// server it finds when the variable is set. A local server is findable in every test here; the
// address in the environment is either that same server or a port nothing listens on.
const scenarios = useFinderScenarios();
const { conversations, cli } = scenarios;
const seeded = () => seedThree(scenarios);
// Port 1 is reserved: nothing listens there.
const CLOSED = { BACKEND_URL: 'http://127.0.0.1:1', BACKEND_TOKEN: 'a-token' };

/** The conversations `list --json` shows on the found server, with no environment. */
async function listedOnFound() {
  return listedRows((await conversations(['list', '--json'])).out);
}

describe.skipIf(process.platform === 'win32')('sheavly conversations with BACKEND_URL', () => {
  it('fails to list when BACKEND_URL names a closed port, and shows nothing of the found server', async () => {
    await seeded();

    const result = await conversations(['list'], CLOSED);

    expect(result.exit.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).not.toContain('the running conversation');
  }, 90_000);

  it('lists the conversations of the server BACKEND_URL names, the same as without it', async () => {
    const { server } = await seeded();
    const env = { BACKEND_URL: server.url, BACKEND_TOKEN: cli.folders().token };
    const named = await conversations(['list', '--json'], env);

    expect(named.exit.code).toBe(0);
    expect(listedRows(named.out).map(({ id }) => id)).toEqual(
      (await listedOnFound()).map(({ id }) => id),
    );
  }, 90_000);

  it('deletes nothing on the found server when BACKEND_URL names a closed port', async () => {
    const { older } = await seeded();
    const before = await listedOnFound();
    const result = await conversations(['delete', shortId(older), '--yes'], CLOSED);

    expect(result.exit.code).toBe(1);
    expect(result.out).toBe('');
    expect(await listedOnFound()).toEqual(before);
  }, 90_000);

  it('says to set BACKEND_TOKEN when it is missing, and does not use the found server', async () => {
    await seeded();

    const result = await conversations(['list'], { BACKEND_URL: 'http://127.0.0.1:1' });

    expect(result.exit.code).toBe(1);
    expect(result.out).toBe('');
    expect(result.err).toContain('BACKEND_TOKEN');
  }, 90_000);

  it('treats an empty BACKEND_URL as unset and uses the found server', async () => {
    const { running } = await seeded();
    const result = await conversations(['list', '--json'], { BACKEND_URL: '' });

    expect(result.exit.code).toBe(0);
    expect(listedRows(result.out).map(({ id }) => id)).toContain(running);
  }, 90_000);
});

describe.skipIf(process.platform === 'win32')('sheavly conversations resume, which server', () => {
  /** `resume` of the older conversation with a fake chat, and what the chat was handed. */
  async function resumeWith(params: { named: boolean }) {
    const { server, older } = await seeded();
    const token = cli.folders().token;
    const found = { url: server.url, token };
    const environment = params.named ? { BACKEND_URL: server.url, BACKEND_TOKEN: token } : {};
    const findServer = vi.fn(() => Promise.resolve(found));
    const runChat = vi.fn(() => Promise.resolve());
    const command = createConversationsCommand({
      findServer,
      runChat,
      reportFailure: vi.fn(),
      interactive: false,
      confirm: vi.fn(),
      streams: { out: vi.fn(), err: vi.fn() },
      migration: manualMigration({ terminal: false }).migration,
    });

    await command.run({ args: ['resume', shortId(older)], env: environment });

    return { found, findServer, runChat, older, environment };
  }

  it('hands the chat the server it found when BACKEND_URL is not set', async () => {
    const { found, runChat, older } = await resumeWith({ named: false });

    expect(runChat).toHaveBeenCalledWith({ args: ['--resume', older], env: {}, server: found });
  }, 90_000);

  it('hands the chat no server when BACKEND_URL is set, so it connects to that one itself', async () => {
    const { findServer, runChat, older, environment } = await resumeWith({ named: true });

    expect(findServer).not.toHaveBeenCalled();
    expect(runChat).toHaveBeenCalledTimes(1);
    expect(runChat).toHaveBeenCalledWith({ args: ['--resume', older], env: environment });
  }, 90_000);
});
