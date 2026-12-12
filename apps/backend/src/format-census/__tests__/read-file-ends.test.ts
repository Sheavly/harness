import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useCensusWorld } from '../../testing/census-world.fake.js';
import { LINE_WINDOW_BYTES } from '../format-census.constants.js';
import { completeFirstLine, lastCompleteLine } from '../read-file-ends.helper.js';

const { workspace } = useCensusWorld();

async function fileWith(text: string): Promise<string> {
  const file = path.join(await workspace(), 'log.jsonl');

  await writeFile(file, text);

  return file;
}

describe('the first and the last complete line of a file', () => {
  it('are the first and the last line of a file that ends with a newline', async () => {
    const file = await fileWith('first\nmiddle\nlast\n');

    expect(await completeFirstLine(file)).toBe('first');
    expect(await lastCompleteLine(file)).toBe('last');
  });

  it('leave out a last line with no newline, which is a torn write', async () => {
    const file = await fileWith('first\nsecond\ntorn');

    expect(await lastCompleteLine(file)).toBe('second');
    expect(await completeFirstLine(await fileWith('torn'))).toBeUndefined();
    expect(await lastCompleteLine(await fileWith('torn'))).toBeUndefined();
  });

  it('are none for a file that is empty or not there', async () => {
    const empty = await fileWith('');

    expect(await completeFirstLine(empty)).toBeUndefined();
    expect(await lastCompleteLine(empty)).toBeUndefined();
    expect(await completeFirstLine(`${empty}.missing`)).toBeUndefined();
    expect(await lastCompleteLine(`${empty}.missing`)).toBeUndefined();
  });

  it('read the two ends of a file far longer than the window, and none of what is between', async () => {
    const middle = `${'m'.repeat(1000)}\n`.repeat(Math.ceil((LINE_WINDOW_BYTES * 3) / 1001));
    const file = await fileWith(`first\n${middle}last\n`);

    expect(await completeFirstLine(file)).toBe('first');
    expect(await lastCompleteLine(file)).toBe('last');
  });

  it('are none when the line is longer than the window', async () => {
    const file = await fileWith(`${'x'.repeat(LINE_WINDOW_BYTES * 2)}\n`);

    expect(await completeFirstLine(file)).toBeUndefined();
    expect(await lastCompleteLine(file)).toBeUndefined();
  });
});
