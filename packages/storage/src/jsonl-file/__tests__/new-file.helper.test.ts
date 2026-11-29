import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import {
  createFileOnce,
  makePrivateFolder,
  removeEmptyFolder,
  syncFolder,
  writeNewJsonLog,
} from '../new-file.helper.js';

const temp = useTempFolder('new-file-');

async function* lines(values: readonly unknown[]) {
  yield* values;
}

describe('writeNewJsonLog', () => {
  it('writes a JSON line for each value, in blocks, and says how many bytes', async () => {
    const file = path.join(temp.path(), 'log.jsonl');
    const values = Array.from({ length: 5000 }, (_, index) => ({ index, text: 'x'.repeat(50) }));
    const bytes = await writeNewJsonLog({
      file,
      mode: 0o640,
      values: lines(values),
      maxBytes: 10_000_000,
    });
    const written = await readFile(file, 'utf8');

    expect(written).toBe(values.map((value) => `${JSON.stringify(value)}\n`).join(''));
    expect(bytes).toBe(Buffer.byteLength(written));

    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o640);
  });

  it('refuses a log past its size with quota, and never writes over a file that is there', async () => {
    const file = path.join(temp.path(), 'log.jsonl');

    await expect(
      writeNewJsonLog({ file, mode: 0o600, values: lines(['x'.repeat(100)]), maxBytes: 50 }),
    ).rejects.toMatchObject({ name: 'StoreError', reason: 'quota' });

    await writeFile(file, 'kept\n');
    await expect(
      writeNewJsonLog({ file, mode: 0o600, values: lines([1]), maxBytes: 50 }),
    ).rejects.toMatchObject({ name: 'StorageFileError' });
    expect(await readFile(file, 'utf8')).toBe('kept\n');
  });

  it('gives the error of the values, whole, and leaves the file for the caller to remove', async () => {
    const file = path.join(temp.path(), 'log.jsonl');
    const failure = new Error('the source failed');
    const failing = async function* () {
      yield 1;
      await Promise.resolve();
      throw failure;
    };

    await expect(
      writeNewJsonLog({ file, mode: 0o600, values: failing(), maxBytes: 1000 }),
    ).rejects.toBe(failure);
  });
});

describe('createFileOnce', () => {
  it('makes a private file, and a second attempt finds the first and leaves it alone', async () => {
    const file = path.join(temp.path(), 'marker.json');

    await createFileOnce({ file, text: 'first\n' });
    await expect(createFileOnce({ file, text: 'second\n' })).rejects.toMatchObject({
      name: 'StorageFileError',
    });
    expect(await readFile(file, 'utf8')).toBe('first\n');

    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});

describe('folders', () => {
  it('makes a private folder once, syncs it, and removes it only while it is empty', async () => {
    const folder = path.join(temp.path(), 'kept');

    expect(await makePrivateFolder(folder)).toBe(true);
    expect(await makePrivateFolder(folder)).toBe(false);
    await syncFolder(folder);

    if (process.platform !== 'win32') expect((await stat(folder)).mode & 0o777).toBe(0o700);

    await writeFile(path.join(folder, 'file'), 'x');
    await expect(removeEmptyFolder(folder)).rejects.toMatchObject({ name: 'StorageFileError' });
  });

  it('refuses a folder that is a file, and one that is a link, and changes nothing', async () => {
    const real = path.join(temp.path(), 'real');
    const asFile = path.join(temp.path(), 'file');

    await mkdir(real);
    await writeFile(asFile, 'x');
    await expect(makePrivateFolder(asFile)).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
    });

    // Windows needs a privilege to make a link, as the other link tests of this package skip.
    if (process.platform === 'win32') return;

    const link = path.join(temp.path(), 'link');

    await symlink(real, link);
    await expect(makePrivateFolder(link)).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
    });
    expect(await readFile(asFile, 'utf8')).toBe('x');
  });
});
