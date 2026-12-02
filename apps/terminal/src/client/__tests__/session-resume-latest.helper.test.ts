import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { latestBackend } from '../../testing/latest-backend.fake.js';
import {
  WORK_PROFILE,
  storedConversation,
  storedId,
} from '../../testing/stored-conversation.fake.js';
import { connectBackend } from '../backend.helper.js';
import { openSession } from '../session.helper.js';

vi.mock('../backend.helper.js', () => ({ connectBackend: vi.fn() }));

const made: string[] = [];

afterEach(async () => {
  await Promise.all(made.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

/** A real folder, and a symlink to it. */
async function project() {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'session-resume-')));

  made.push(base);
  await mkdir(path.join(base, 'real'));
  await symlink(path.join(base, 'real'), path.join(base, 'link'));

  return { real: path.join(base, 'real'), link: path.join(base, 'link') };
}

/** `openSession` with `args` in `workspace`, on a backend that stores `stored` and has `live` running. */
function open(params: {
  args: string[];
  workspace: string;
  stored: ReturnType<typeof storedConversation>[];
  live?: ReturnType<typeof storedId>[];
}) {
  const { backend, names } = latestBackend({
    stored: params.stored,
    profile: WORK_PROFILE,
    ...(params.live && { live: params.live }),
  });
  const written: string[] = [];

  vi.mocked(connectBackend).mockResolvedValue(backend);

  return {
    names,
    written,
    opened: openSession({
      env: {},
      args: params.args,
      workspace: params.workspace,
      write: (text) => written.push(text),
    }),
  };
}

describe('--resume with no id', () => {
  it('reopens the latest stored conversation of the folder and says which', async () => {
    const { real } = await project();
    const run = open({
      args: ['--resume'],
      workspace: real,
      stored: [
        storedConversation({ id: storedId(1), workspace: real, updatedAt: 1 }),
        storedConversation({ id: storedId(2), workspace: real, updatedAt: 2, title: 'second' }),
      ],
    });
    const session = await run.opened;

    expect(session.resumed).toBe(true);
    expect(run.written.join('')).toContain(`→ resuming second (${storedId(2)})\n`);
    expect(run.names()).toContain('reopenConversation');
    expect(run.names()).not.toContain('startConversation');
  });

  it('attaches to the latest one when it is live: nothing is reopened or started', async () => {
    const { real } = await project();
    const run = open({
      args: ['--resume'],
      workspace: real,
      live: [storedId(2)],
      stored: [
        storedConversation({ id: storedId(1), workspace: real, updatedAt: 1 }),
        storedConversation({ id: storedId(2), workspace: real, updatedAt: 2 }),
      ],
    });

    await run.opened;
    expect(run.names()).toContain('getConversation');
    expect(run.names()).not.toContain('reopenConversation');
    expect(run.names()).not.toContain('startConversation');
  });

  it('reaches the same conversation from a symlinked folder', async () => {
    const { real, link } = await project();
    const run = open({
      args: ['--resume'],
      workspace: link,
      stored: [storedConversation({ id: storedId(3), workspace: real })],
    });

    await run.opened;
    expect(run.written.join('')).toContain(`(${storedId(3)})`);
  });

  it('fails with one line and starts, reopens and attaches to nothing when the folder has none', async () => {
    const { real } = await project();
    const run = open({
      args: ['--resume'],
      workspace: real,
      stored: [storedConversation({ workspace: '/another' })],
    });

    await expect(run.opened).rejects.toThrow(`no conversation to resume in ${real}`);
    expect(run.written).toEqual([]);
    expect(run.names()).not.toContain('startConversation');
    expect(run.names()).not.toContain('reopenConversation');
    expect(run.names()).not.toContain('getConversation');
  });

  it('leaves a following flag out of the prompt and does not take it for an id', async () => {
    const { real } = await project();
    const run = open({
      args: ['--resume', '--trust', 'hello'],
      workspace: real,
      stored: [storedConversation({ workspace: real })],
    });

    expect((await run.opened).prompt).toBe('hello');
  });
});
