import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ReplayNotFoundError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

const temp = useTempFolders();
const SECRET = 'stored-text-that-must-not-be-echoed';
const REPO = path.resolve(import.meta.dirname, '../../../../..');

/** A folder holding `files`, each with the stored text `SECRET`. */
async function folderWith(files: string[]): Promise<string> {
  const folder = await temp.make('replay');

  for (const file of files) await writeFile(path.join(folder, file), `${SECRET}\n`);

  return folder;
}

/** What `npm run replay` does for `folder`: its exit code and what it said on stderr. */
function replayProcess(folder: string): Promise<{ code: number; stderr: string }> {
  const args = ['--import', 'tsx', '--conditions=@sheavly/source', 'apps/terminal/src/replay.ts'];
  // The shell may export a relative tsconfig path that breaks a script started from the root.
  const env = { ...process.env, TSX_TSCONFIG_PATH: undefined };

  return new Promise((resolve) => {
    execFile(process.execPath, [...args, folder], { cwd: REPO, env }, (failure, _out, stderr) => {
      resolve({ code: failure === null ? 0 : Number(failure.code), stderr });
    });
  });
}

describe('a folder with no channels', () => {
  it('is refused for a conversation, in one line that says to migrate it', async () => {
    const folder = await folderWith(['index.json', 'stream.jsonl']);
    const refusal = runReplay({ folder });

    await expect(refusal).rejects.toBeInstanceOf(ReplayNotFoundError);
    await expect(refusal).rejects.toThrow('sheavly conversations migrate');
    await expect(refusal).rejects.not.toThrow('empty channels folder');
    await expect(refusal).rejects.not.toThrow(SECRET);
    await expect(refusal).rejects.toThrow(/^[^\n]+$/);
  });

  it('is refused for a conversation whose channels folder holds no channel, saying to remove it first', async () => {
    const folder = await folderWith(['index.json', 'stream.jsonl']);

    await mkdir(path.join(folder, 'channels'));
    await writeFile(path.join(folder, 'channels', 'tree.idx'), `${SECRET}\n`);

    const refusal = runReplay({ folder });

    await expect(refusal).rejects.toBeInstanceOf(ReplayNotFoundError);
    await expect(refusal).rejects.toThrow(
      'has an empty channels folder: remove it, then migrate with: sheavly conversations migrate',
    );
    await expect(refusal).rejects.not.toThrow(SECRET);
    await expect(refusal).rejects.toThrow(/^[^\n]+$/);
  });

  it('is refused for a run that predates the channel recording, which cannot be replayed', async () => {
    const folder = await folderWith(['run.json', 'sessions.sse', 'events.jsonl']);
    const refusal = runReplay({ folder });

    await expect(refusal).rejects.toBeInstanceOf(ReplayNotFoundError);
    await expect(refusal).rejects.toThrow('cannot be replayed any more');
    await expect(refusal).rejects.not.toThrow('migrate');
    await expect(refusal).rejects.not.toThrow(SECRET);
    await expect(refusal).rejects.toThrow(/^[^\n]+$/);
  });

  it('is refused with the plain not-found line for a folder that is neither', async () => {
    const folder = await folderWith(['notes.txt']);
    const refusal = runReplay({ folder });

    await expect(refusal).rejects.toBeInstanceOf(ReplayNotFoundError);
    await expect(refusal).rejects.toThrow('Nothing to replay');
    await expect(refusal).rejects.not.toThrow('migrate');
  });

  it('ends the command with one line on stderr and a non-zero exit code', async () => {
    const conversation = await replayProcess(await folderWith(['index.json']));
    const savedRun = await replayProcess(await folderWith(['run.json']));
    const neither = await replayProcess(await folderWith([]));

    for (const { code, stderr } of [conversation, savedRun, neither]) {
      expect(code).toBe(1);
      expect(stderr.trimEnd().split('\n')).toHaveLength(1);
      expect(stderr).toMatch(/^✗ /);
    }

    expect(conversation.stderr).toContain('sheavly conversations migrate');
    expect(savedRun.stderr).toContain('cannot be replayed any more');
  });
});
