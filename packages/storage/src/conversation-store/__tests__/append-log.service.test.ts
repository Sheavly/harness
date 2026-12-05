import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { AppendLog } from '../append-log.service.js';

const temp = useTempFolder('append-log-');
const itemSchema = z.object({ seq: z.number() });

async function seqsOf(log: AppendLog<{ seq: number }>) {
  const seqs: number[] = [];

  for await (const item of log.read()) seqs.push(item.seq);

  return seqs;
}

describe('AppendLog.next', () => {
  const file = () => path.join(temp.path(), 'next.jsonl');
  const logOf = () =>
    new AppendLog({ file: file(), schema: itemSchema, noun: 'Log', unit: 'item' });

  it('is 0 for a log nothing was written to, then one past the newest, before and after a count', async () => {
    const log = logOf();

    expect(await log.next()).toBe(0);

    await log.append([{ seq: 0 }, { seq: 1 }]);
    expect(await log.next()).toBe(2);

    // A log another process or an earlier life wrote: read from the end of the file, never counted.
    expect(await logOf().next()).toBe(2);
  });

  it('does not read the lines before the last, nor change the file', async () => {
    await writeFile(file(), '{"seq":0}\nnot json\n{"seq":7}\n{"seq":8');

    expect(await logOf().next()).toBe(8);
    expect(await readFile(file(), 'utf8')).toBe('{"seq":0}\nnot json\n{"seq":7}\n{"seq":8');
  });

  it('trusts the newest line of a file with a gap, which the first append then refuses', async () => {
    await writeFile(file(), '{"seq":0}\n{"seq":1}\n{"seq":4}\n');

    const log = logOf();

    expect(await log.next()).toBe(5);
    await expect(log.append([{ seq: 5 }])).rejects.toThrow(/skips from 2 to 4/u);
    expect(await readFile(file(), 'utf8')).toBe('{"seq":0}\n{"seq":1}\n{"seq":4}\n');
  });

  it('rejects with a StoreError when the last line cannot be read', async () => {
    await writeFile(file(), '{"seq":0}\nnot json\n');

    await expect(logOf().next()).rejects.toMatchObject({ name: 'StoreError' });
  });
});

describe('AppendLog retry after a partial write', () => {
  it('accepts a retry of items whose lines already reached the file, without duplicating them', async () => {
    let failures = 1;
    const log = new AppendLog({
      file: path.join(temp.path(), 'log.jsonl'),
      schema: itemSchema,
      noun: 'Log',
      unit: 'item',
      // Fails after the line was written, as a failing projection does.
      observe: async () => {
        if (failures-- > 0) throw new Error('projection failed');
      },
    });

    await expect(log.append([{ seq: 0 }, { seq: 1 }])).rejects.toMatchObject({
      name: 'StoreError',
    });
    await log.append([{ seq: 0 }, { seq: 1 }]);
    await log.append([{ seq: 2 }]);

    expect(await seqsOf(log)).toEqual([0, 1, 2]);
  });

  it('still refuses an old seq when no append failed before it', async () => {
    const log = new AppendLog({
      file: path.join(temp.path(), 'log.jsonl'),
      schema: itemSchema,
      noun: 'Log',
      unit: 'item',
    });

    await log.append([{ seq: 0 }]);
    await expect(log.append([{ seq: 0 }])).rejects.toMatchObject({ reason: 'out_of_order' });
  });
});
