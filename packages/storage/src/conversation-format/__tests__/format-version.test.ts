import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_FILE, MAX_FORMAT_FILE_BYTES } from '../format-version.constants.js';
import { readFormatVersion, writeFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('format-version-');
const file = () => path.join(temp.path(), FORMAT_FILE);

describe('the version file', () => {
  it('is absent for a conversation of the form before versions, and reading writes nothing', async () => {
    await mkdir(temp.path(), { recursive: true });

    expect(await readFormatVersion({ folder: temp.path() })).toBeUndefined();
    expect(await readdir(temp.path())).toEqual([]);
  });

  it('is absent when the conversation has no folder at all', async () => {
    expect(await readFormatVersion({ folder: path.join(temp.path(), 'nowhere') })).toBeUndefined();
  });

  it('gives back the version written, and leaves no temporary file beside it', async () => {
    await writeFormatVersion({ folder: temp.path(), version: 3 });

    expect(await readFormatVersion({ folder: temp.path() })).toBe(3);
    expect(await readdir(temp.path())).toEqual([FORMAT_FILE]);
    expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({ version: 3 });
  });

  it('is replaced whole by the next write', async () => {
    await writeFormatVersion({ folder: temp.path(), version: 1 });
    await writeFormatVersion({ folder: temp.path(), version: 2 });

    expect(await readFormatVersion({ folder: temp.path() })).toBe(2);
    expect(await readdir(temp.path())).toEqual([FORMAT_FILE]);
  });

  it('reads version 0 as a version, not as absent', async () => {
    await writeFormatVersion({ folder: temp.path(), version: 0 });

    expect(await readFormatVersion({ folder: temp.path() })).toBe(0);
  });

  it.each([
    ['not JSON', '{not json'],
    ['empty', ''],
    ['an array', '[]'],
    ['no version', '{}'],
    ['a negative version', '{"version":-1}'],
    ['a fraction', '{"version":1.5}'],
    ['a text version', '{"version":"1"}'],
    ['more than a version', '{"version":1,"extra":true}'],
    ['over the size cap', JSON.stringify({ version: 1, pad: 'x'.repeat(MAX_FORMAT_FILE_BYTES) })],
  ])('is refused, never taken for absent, when it is %s', async (_name, text) => {
    await writeFile(file(), text);

    await expect(readFormatVersion({ folder: temp.path() })).rejects.toMatchObject({
      name: 'StorageFileError',
    });
    expect(await readFile(file(), 'utf8')).toBe(text);
  });

  it('is refused when the name is a folder', async () => {
    await mkdir(file(), { recursive: true });

    await expect(readFormatVersion({ folder: temp.path() })).rejects.toMatchObject({
      name: 'StorageFileError',
    });
  });
});
