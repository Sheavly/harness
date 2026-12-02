import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { latestBackend } from '../../testing/latest-backend.fake.js';
import {
  HOME_PROFILE,
  WORK_PROFILE,
  storedConversation,
  storedId,
} from '../../testing/stored-conversation.fake.js';
import { resolveResume } from '../latest-conversation.helper.js';

const made: string[] = [];

/** A real folder `project`, and a symlink `link` to it, in a temporary folder. */
async function folders() {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'latest-resume-')));
  const project = path.join(base, 'project');
  const link = path.join(base, 'link');

  made.push(base);
  await mkdir(path.join(project, 'sub'), { recursive: true });
  await symlink(project, link);

  return { base, project, link, sub: path.join(project, 'sub') };
}

afterEach(async () => {
  await Promise.all(made.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

const resume = (params: {
  stored: ReturnType<typeof storedConversation>[];
  workspace: string;
  profile?: typeof WORK_PROFILE;
  live?: ReturnType<typeof storedId>[];
}) => {
  const written: string[] = [];
  const { backend, names } = latestBackend({
    stored: params.stored,
    profile: WORK_PROFILE,
    ...(params.live && { live: params.live }),
  });

  return {
    written,
    names,
    id: resolveResume({
      backend,
      resume: 'latest',
      workspace: params.workspace,
      profile: params.profile,
      write: (text) => written.push(text),
    }),
  };
};

describe('resolveResume for the latest conversation', () => {
  it('picks the latest of the folder on the folder’s profile, and says which', async () => {
    const { project } = await folders();
    const run = resume({
      workspace: project,
      stored: [
        storedConversation({ id: storedId(1), workspace: project, updatedAt: 10, title: 'old' }),
        storedConversation({ id: storedId(2), workspace: project, updatedAt: 30, title: 'new' }),
        storedConversation({
          id: storedId(3),
          workspace: project,
          updatedAt: 99,
          profile: HOME_PROFILE,
        }),
        storedConversation({ id: storedId(4), workspace: '/elsewhere', updatedAt: 99 }),
      ],
    });

    expect(await run.id).toBe(storedId(2));
    expect(run.written).toEqual([`→ resuming new (${storedId(2)})\n`]);
  });

  it('uses the profile that was asked for instead of the folder’s', async () => {
    const { project } = await folders();
    const run = resume({
      workspace: project,
      profile: HOME_PROFILE,
      stored: [
        storedConversation({ id: storedId(1), workspace: project, updatedAt: 99 }),
        storedConversation({
          id: storedId(2),
          workspace: project,
          updatedAt: 1,
          profile: HOME_PROFILE,
        }),
      ],
    });

    expect(await run.id).toBe(storedId(2));
    expect(run.names()).not.toContain('queryWorkspaceProfile');
  });

  it('resolves a symlinked folder to the conversation of its real path', async () => {
    const { project, link } = await folders();
    const stored = [storedConversation({ id: storedId(5), workspace: project, updatedAt: 3 })];

    expect(await resume({ workspace: link, stored }).id).toBe(storedId(5));
    expect(await resume({ workspace: project, stored }).id).toBe(storedId(5));
  });

  it('never picks the conversation of a parent or a sub folder', async () => {
    const { base, project, sub } = await folders();
    const stored = [
      storedConversation({ id: storedId(1), workspace: base, updatedAt: 9 }),
      storedConversation({ id: storedId(2), workspace: sub, updatedAt: 9 }),
    ];

    await expect(resume({ workspace: project, stored }).id).rejects.toThrow(
      `no conversation to resume in ${project}`,
    );
  });

  it('finds a conversation that is live like a stored one: the listing holds both', async () => {
    const { project } = await folders();
    const stored = [
      storedConversation({ id: storedId(1), workspace: project, updatedAt: 50, status: 'closed' }),
      storedConversation({ id: storedId(2), workspace: project, updatedAt: 70, status: 'open' }),
    ];

    expect(await resume({ workspace: project, stored, live: [storedId(2)] }).id).toBe(storedId(2));
  });

  it('says so in one line and writes nothing when there is none', async () => {
    const { project } = await folders();
    const run = resume({ workspace: project, stored: [] });

    await expect(run.id).rejects.toThrow(`no conversation to resume in ${project}`);
    expect(run.written).toEqual([]);
  });

  it('prints a folder name with a line break on one line, uncut', async () => {
    const { base } = await folders();
    const odd = path.join(base, `${'long-'.repeat(30)}\nsecond`);

    await mkdir(odd);

    const message = await resume({ workspace: odd, stored: [] }).id.then(
      () => '',
      (caughtError: unknown) => (caughtError instanceof Error ? caughtError.message : ''),
    );

    expect(message).not.toContain('\n');
    expect(message).toContain('long-'.repeat(30));
    expect(message).toContain('second');
  });

  it('is none when no profile is set up for the folder', async () => {
    const { project } = await folders();
    const written: string[] = [];
    const { backend } = latestBackend({
      stored: [storedConversation({ workspace: project })],
    });

    await expect(
      resolveResume({
        backend,
        resume: 'latest',
        workspace: project,
        profile: undefined,
        write: (text) => written.push(text),
      }),
    ).rejects.toThrow('no conversation to resume');
  });

  it('returns a named id as it is, asking nothing', async () => {
    const { backend, names } = latestBackend({ stored: [] });

    expect(
      await resolveResume({
        backend,
        resume: storedId(7),
        workspace: undefined,
        profile: undefined,
        write: () => undefined,
      }),
    ).toBe(storedId(7));
    expect(names()).toEqual([]);
  });
});
