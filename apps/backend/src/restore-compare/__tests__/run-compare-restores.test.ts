import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';
import type { CompareOutcome } from '../restore-compare.types.js';
import { runCompareRestores } from '../run-compare-restores.helper.js';

const { tempFolder, keptOnDisk } = useCopyFolders();

/** A line of text that is one line, with no stack in it. */
const oneLine = (text: string) =>
  text.trimEnd().split('\n').length === 1 && !text.includes('\n    at ');

const channelFile = (params: { workspace: string; id: string; channel: string }) =>
  path.join(params.workspace, 'conversations', params.id, 'channels', `${params.channel}.jsonl`);

/** What a refusal, a wrong call and an error all end with: exit code 2, nothing on stdout. */
const expectStopped = (outcome: CompareOutcome) => {
  expect(outcome).toMatchObject({ exitCode: 2, stdout: '' });
  expect(oneLine(outcome.stderr)).toBe(true);
};

describe('the exit code of the comparison tool', () => {
  it('is 0 for restores that are equal, and prints the report', async () => {
    const { workspace, id } = await keptOnDisk();
    const outcome = await runCompareRestores({ args: [workspace, id], env: {} });

    expect(outcome).toMatchObject({ exitCode: 0, stderr: '' });
    expect(outcome.stdout.split('\n')[0]).toBe('equal');
  });

  it('is 1, and only then, for restores that differ', async () => {
    const { workspace, id } = await keptOnDisk();

    // A sub-agent's channel cut to its first line: the stream still says what it used, the channels do not.
    for (const channel of ['a2', 'a3', 'a4', 'a5']) {
      const file = channelFile({ workspace, id, channel });
      const [first] = (await readFile(file, 'utf8')).split('\n');

      await writeFile(file, `${first ?? ''}\n`);
    }

    const outcome = await runCompareRestores({ args: [workspace, id], env: {} });

    expect(outcome).toMatchObject({ exitCode: 1, stderr: '' });
    expect(outcome.stdout.split('\n')[0]).toBe('different');
    expect(outcome.stdout).toContain('differing fields:');
  });

  it('is 2, and never equal, when an agent channel cannot be read on the channels side only', async () => {
    const { workspace, id } = await keptOnDisk();

    // The stream restore does not read the channel; the channels restore would take it for unknown.
    await writeFile(channelFile({ workspace, id, channel: 'a1' }), 'not a channel entry\n');

    const outcome = await runCompareRestores({ args: [workspace, id], env: {} });

    expectStopped(outcome);
    expect(outcome.stderr).toMatch(/^The comparison failed: /u);
  });

  it('is 2 for a refusal, with one line and no path: a copy under the Sheavly home', async () => {
    const { workspace, id } = await keptOnDisk();
    const outcome = await runCompareRestores({
      args: [workspace, id],
      env: { SHEAVLY_HOME: workspace },
    });

    expectStopped(outcome);
    expect(outcome.stderr).not.toContain(workspace);
  });

  it('is 2 for a wrong call: no arguments, and an id that is not one', async () => {
    const workspace = await tempFolder();

    expectStopped(await runCompareRestores({ args: [], env: {} }));
    expectStopped(await runCompareRestores({ args: [workspace, 'not an id'], env: {} }));
  });

  it('is 2 for an error, as one line with no stack and no path: a copy that holds no such conversation', async () => {
    const workspace = await tempFolder();
    const outcome = await runCompareRestores({
      args: [workspace, '00000000-0000-4000-8000-000000000001'],
      env: {},
    });

    expectStopped(outcome);
    expect(outcome.stderr).not.toContain(workspace);
    expect(outcome.stderr).toMatch(/^The comparison failed: /u);
  });
});

describe('a copy that holds a symbolic link', () => {
  it('is refused when the conversation’s folder is one, whatever it points at', async () => {
    const real = await keptOnDisk();
    const copy = await tempFolder();

    await mkdir(path.join(copy, 'conversations'));
    await symlink(
      path.join(real.workspace, 'conversations', real.id),
      path.join(copy, 'conversations', real.id),
    );

    await expect(
      compareStoredRestores({ workspace: copy, id: real.id, env: {} }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
    expectStopped(await runCompareRestores({ args: [copy, real.id], env: {} }));
  });

  it('is refused when only a file inside it is one', async () => {
    const real = await keptOnDisk();
    const copy = await tempFolder();
    const folder = path.join(copy, 'conversations', real.id);

    await mkdir(path.join(folder, 'channels'), { recursive: true });
    await symlink(
      path.join(real.workspace, 'conversations', real.id, 'stream.jsonl'),
      path.join(folder, 'stream.jsonl'),
    );

    await expect(
      compareStoredRestores({ workspace: copy, id: real.id, env: {} }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
  });
});
