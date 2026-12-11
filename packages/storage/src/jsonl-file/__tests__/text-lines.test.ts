import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StorageFileError } from '../../errors/storage.errors.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readTextLinesAt } from '../jsonl-file.helper.js';

const temp = useTempFolder('storage-text-lines-');

/** The size of a chunk a read stream hands over by default: where a line is cut in two. */
const CHUNK = 64 * 1024;

/** What `readTextLinesAt` gives for a file with `content`: text, whether a newline ends it, where it starts. */
async function linesOf(params: {
  content: Buffer | string;
  maxLineChars?: number;
  start?: number;
}) {
  const file = path.join(temp.path(), 'log.jsonl');
  const found = [];

  await writeFile(file, params.content);

  for await (const line of readTextLinesAt({
    file,
    ...(params.maxLineChars !== undefined && { maxLineChars: params.maxLineChars }),
    ...(params.start !== undefined && { start: params.start }),
  })) {
    found.push({ text: line.text, terminated: line.terminated, offset: line.offset });
  }

  return found;
}

describe('readTextLinesAt across the chunks a file is read in', () => {
  it('reads a line that spans several chunks whole, and the line after it', async () => {
    const long = 'a'.repeat(3 * CHUNK + 17);

    expect(await linesOf({ content: `${long}\nnext\n` })).toEqual([
      { text: long, terminated: true, offset: 0 },
      { text: 'next', terminated: true, offset: long.length + 1 },
    ]);
  });

  it('reads a character of two bytes cut exactly between two chunks as one character', async () => {
    const text = `${'a'.repeat(CHUNK - 1)}é`;

    expect(await linesOf({ content: `${text}\nb\n` })).toEqual([
      { text, terminated: true, offset: 0 },
      { text: 'b', terminated: true, offset: Buffer.byteLength(text) + 1 },
    ]);
  });

  it('reads a character of four bytes cut in the middle between two chunks as one character', async () => {
    const text = `${'a'.repeat(CHUNK - 2)}😀tail`;

    expect(await linesOf({ content: `${text}\n` })).toEqual([
      { text, terminated: true, offset: 0 },
    ]);
  });

  it('splits a line at a newline that is the last byte of a chunk', async () => {
    expect(await linesOf({ content: `${'a'.repeat(CHUNK - 1)}\nb\n` })).toEqual([
      { text: 'a'.repeat(CHUNK - 1), terminated: true, offset: 0 },
      { text: 'b', terminated: true, offset: CHUNK },
    ]);
  });

  it('splits a line at a newline that is the first byte of a chunk', async () => {
    expect(await linesOf({ content: `${'a'.repeat(CHUNK)}\nb\n` })).toEqual([
      { text: 'a'.repeat(CHUNK), terminated: true, offset: 0 },
      { text: 'b', terminated: true, offset: CHUNK + 1 },
    ]);
  });

  it('reads empty lines between newlines that fall in different chunks', async () => {
    expect(await linesOf({ content: `${'a'.repeat(CHUNK - 1)}\n\n\nb\n` })).toEqual([
      { text: 'a'.repeat(CHUNK - 1), terminated: true, offset: 0 },
      { text: '', terminated: true, offset: CHUNK },
      { text: '', terminated: true, offset: CHUNK + 1 },
      { text: 'b', terminated: true, offset: CHUNK + 2 },
    ]);
  });
});

describe('readTextLinesAt on the ends of a file', () => {
  it('yields a last line with no newline as not terminated, joined whole from several chunks', async () => {
    const tail = 'b'.repeat(2 * CHUNK + 5);

    expect(await linesOf({ content: `a\n${tail}` })).toEqual([
      { text: 'a', terminated: true, offset: 0 },
      { text: tail, terminated: false, offset: 2 },
    ]);
  });

  it('keeps the carriage return of a CRLF line in its text, which JSON reads as a space', async () => {
    const found = await linesOf({ content: '{"n":1}\r\n{"n":2}\r\n' });

    expect(found.map(({ text }) => text)).toEqual(['{"n":1}\r', '{"n":2}\r']);
    expect(found.map(({ text }) => JSON.parse(text) as unknown)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('yields nothing for an empty file and no lines for a file of one newline', async () => {
    expect(await linesOf({ content: '' })).toEqual([]);
    expect(await linesOf({ content: '\n' })).toEqual([{ text: '', terminated: true, offset: 0 }]);
  });

  it('starts at a byte of the file, counting places from there', async () => {
    expect(await linesOf({ content: 'one\ntwo\nthree\n', start: 4 })).toEqual([
      { text: 'two', terminated: true, offset: 4 },
      { text: 'three', terminated: true, offset: 8 },
    ]);
  });
});

describe('readTextLinesAt and the line limit', () => {
  it('reads a line of exactly the limit, with or without a newline after it', async () => {
    expect(await linesOf({ content: `${'x'.repeat(10)}\n`, maxLineChars: 10 })).toHaveLength(1);
    expect(await linesOf({ content: 'x'.repeat(10), maxLineChars: 10 })).toEqual([
      { text: 'x'.repeat(10), terminated: false, offset: 0 },
    ]);
  });

  it('refuses a line one byte over the limit, as damage that names the file and not the line', async () => {
    const run = async (content: string) => linesOf({ content, maxLineChars: 10 });

    await expect(run(`${'x'.repeat(11)}\n`)).rejects.toBeInstanceOf(StorageFileError);
    await expect(run('x'.repeat(11))).rejects.toMatchObject({ damaged: true });
    await expect(run('x'.repeat(11))).rejects.not.toThrow(/xxxxxxxxxxx/);
  });

  it('refuses a long line before the file is read to its end, in a file read in several chunks', async () => {
    const run = async () => linesOf({ content: 'x'.repeat(3 * CHUNK), maxLineChars: CHUNK + 1 });

    await expect(run()).rejects.toMatchObject({ damaged: true });
  });
});
