import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION } from '@sheavly/storage/conversation-format/format-steps.helper';
import { ReplayNotFoundError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { replayFolder } from '../replay-target.helper.js';

const temp = useTempFolders();
const SECRET = 'the text of a stored prompt';

/** A conversation folder with a channel holding `SECRET`, and `format.json` holding `version`. */
async function conversation(version: string | undefined): Promise<string> {
  const folder = await temp.make('replay');

  await mkdir(path.join(folder, 'channels'));
  await writeFile(path.join(folder, 'index.json'), '{}');
  await writeFile(path.join(folder, 'channels', 'tree.jsonl'), `${JSON.stringify({ SECRET })}\n`);

  if (version !== undefined) await writeFile(path.join(folder, 'format.json'), version);

  return folder;
}

/** Every file of `folder` with its bytes, to compare before and after a replay. */
async function bytesOf(folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};

  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);

    files[path.relative(folder, file)] = entry.isFile()
      ? (await readFile(file)).toString('base64')
      : 'folder';
  }

  return files;
}

describe('replay of a conversation folder with a version file', () => {
  it('is refused, with one line, when its version is newer than this program reads', async () => {
    const folder = await conversation(`{"version":${String(FORMAT_VERSION + 1)}}`);
    const before = await bytesOf(folder);
    const refusal = await replayFolder(folder).catch((caughtError: unknown) => caughtError);

    expect(refusal).toBeInstanceOf(ReplayNotFoundError);
    expect(refusal).toHaveProperty(
      'message',
      `${folder} is stored in format ${String(FORMAT_VERSION + 1)}, newer than the format ${String(FORMAT_VERSION)} this program reads: update the program to replay it`,
    );
    expect(await bytesOf(folder)).toEqual(before);
  });

  it('holds nothing stored in the line it refuses with', async () => {
    const folder = await conversation('{"version":99}');
    const refusal = await replayFolder(folder).catch((caughtError: unknown) => caughtError);

    expect(refusal).toHaveProperty('message', expect.not.stringContaining(SECRET));
    expect(refusal).toHaveProperty('message', expect.not.stringContaining('\n'));
  });

  it.each([
    ['no version file', undefined],
    ['the version this program reads', `{"version":${String(FORMAT_VERSION)}}`],
    ['an older version', '{"version":0}'],
  ])('is read as it was with %s', async (_name, version) => {
    const folder = await conversation(version);

    await expect(replayFolder(folder)).resolves.toBe(folder);
  });

  it('is read as it was when the version file cannot be read, which replay does not depend on', async () => {
    const folder = await conversation('garbage');

    await expect(replayFolder(folder)).resolves.toBe(folder);
  });
});
