import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFinderScenarios } from '../../testing/finder-scenarios.fake.js';

// `sheavly chat --resume` with no id comes back to the latest conversation of the folder the chat
// runs in. The real command on a real server; a chat with no terminal ends by its input ending.
const { cli, chat, serverWithModel } = useFinderScenarios();

describe.skipIf(process.platform === 'win32')('sheavly chat --resume with no id', () => {
  it('attaches to the live conversation of the folder and says which it picked', async () => {
    const { client } = await serverWithModel();
    const { id } = await client.call('startConversation', {
      body: { workspace: cli.folders().project },
    });
    const attached = await chat(['--resume']);
    const { conversations } = await client.call('queryStoredConversations', { body: {} });

    expect(attached.exit.code).toBe(0);
    expect(attached.out).toContain(`(${id})`);
    expect(attached.out).toContain(`→ conversation ${id}`);
    expect(conversations.map((conversation) => conversation.id)).toEqual([id]);
  }, 90_000);

  it('says so in one line and starts nothing in a folder with no conversation', async () => {
    const { client } = await serverWithModel();
    const empty = path.join(cli.folders().base, 'empty');

    await mkdir(empty);
    await client.call('startConversation', { body: { workspace: cli.folders().project } });

    const result = await chat(['--resume'], { WORKSPACE_ROOT: empty });
    const lines = result.err.trimEnd().split('\n');
    const { conversations } = await client.call('queryStoredConversations', { body: {} });

    expect(result.exit.code).toBe(1);
    expect(lines).toEqual([`no conversation to resume in ${await realpath(empty)}`]);
    expect(result.out).not.toContain('→ conversation');
    expect(conversations).toHaveLength(1);
  }, 90_000);
});
