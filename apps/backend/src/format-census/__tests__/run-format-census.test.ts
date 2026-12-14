import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CENSUS_FORMS } from '../../testing/census-world.constants.js';
import { censusId, hashOfTree, useCensusWorld } from '../../testing/census-world.fake.js';
import { runFormatCensus } from '../run-format-census.helper.js';

const { workspace, place } = useCensusWorld();

async function workspaceWithEveryForm() {
  const root = await workspace();

  for (const [index, form] of CENSUS_FORMS.entries()) {
    await place({ workspace: root, id: censusId(index + 1), form });
  }

  // A live one, so the check that nothing is written also covers a conversation in use.
  await place({ workspace: root, id: censusId(100), form: 'stream-only', ageMs: 0 });

  return root;
}

describe('the format census tool', () => {
  it('writes nothing: the folder is as it was, byte for byte and time for time, after both outputs', async () => {
    const root = await workspaceWithEveryForm();
    const before = await hashOfTree(root);

    expect((await runFormatCensus([root])).exitCode).toBe(0);
    expect((await runFormatCensus([root, '--json'])).exitCode).toBe(0);
    expect(await hashOfTree(root)).toBe(before);
  });

  it('prints the counts object with --json, and the same numbers as lines without it', async () => {
    const root = await workspaceWithEveryForm();
    const json = await runFormatCensus([root, '--json']);
    const counts: unknown = JSON.parse(json.stdout);

    expect(json).toMatchObject({ exitCode: 0, stderr: '' });
    expect(counts).toMatchObject({
      latest: 5,
      // The live one is read too; the conversation whose history is a link is counted apart.
      conversations: CENSUS_FORMS.length,
      below: 16,
      stuck: 8,
      unreadable: 1,
      noUsableTree: 14,
      live: 1,
    });
    expect(json.stdout).toContain('"notChecked":[');

    const text = (await runFormatCensus([root])).stdout;

    expect(text).toContain('below current: 16');
    expect(text).toContain('stuck before step "stream-to-channels": 3');
    expect(text).toContain('"stuck: 0" does not prove');
    expect(text).toContain('with no usable tree');
    expect(text).toContain('live (newest file under 10 minutes old; counted, not judged): 1');
  });

  it('exits 0 whatever it finds, and prints no path and no line of what a conversation says', async () => {
    const root = await workspaceWithEveryForm();
    const { exitCode, stdout, stderr } = await runFormatCensus([root]);

    expect(exitCode).toBe(0);
    expect(stderr).toBe('');
    expect(stdout).not.toContain(root);
    expect(stdout).not.toContain('Chat');
    expect(stdout).not.toContain('noop');
  });

  it('exits 2 with one line for a wrong call, and for a folder that is not there', async () => {
    const root = await workspace();

    for (const args of [[], ['--json'], [root, 'extra'], [path.join(root, 'nothing-here')]]) {
      const outcome = await runFormatCensus(args);

      expect(outcome).toMatchObject({ exitCode: 2, stdout: '' });
      expect(outcome.stderr.trimEnd().split('\n')).toHaveLength(1);
    }
  });

  it('finds the conversations of a whole home, of a workspace folder and of a conversations folder', async () => {
    const home = await workspace();
    const folder = path.join(home, 'profiles', 'p1', 'workspaces', 'w1');

    await mkdir(folder, { recursive: true });
    await place({ workspace: folder, id: censusId(1), form: 'current' });

    const second = path.join(home, 'profiles', 'p2', 'workspaces', 'w2');

    await mkdir(second, { recursive: true });
    await place({ workspace: second, id: censusId(2), form: 'stream-only' });

    const asHome = JSON.parse((await runFormatCensus([home, '--json'])).stdout) as unknown;
    const asWorkspace = JSON.parse((await runFormatCensus([folder, '--json'])).stdout) as unknown;
    const asConversations = JSON.parse(
      (await runFormatCensus([path.join(folder, 'conversations'), '--json'])).stdout,
    ) as unknown;

    expect(asHome).toMatchObject({ conversations: 2, current: 1, below: 1 });
    expect(asWorkspace).toMatchObject({ conversations: 1, current: 1 });
    expect(asConversations).toEqual(asWorkspace);
  });

  it('skips what is not a conversation folder, and says how many it skipped', async () => {
    const root = await workspace();

    await place({ workspace: root, id: censusId(1), form: 'current' });
    await writeFile(path.join(root, 'conversations', 'notes.txt'), 'x');
    await rename(
      await place({ workspace: root, id: censusId(2), form: 'empty' }),
      path.join(root, 'conversations', 'not-an-id'),
    );

    expect(JSON.parse((await runFormatCensus([root, '--json'])).stdout)).toMatchObject({
      conversations: 1,
      notFolders: 2,
    });
  });
});
