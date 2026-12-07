import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { HistoryFile } from '../history-file.service.js';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'history-file-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const logFile = () => path.join(folder, 'history.jsonl');
const user = (content: string): HistoryMessage => ({ role: 'user', content, at: 1 });

async function seqsOf(log: HistoryFile): Promise<number[]> {
  const seqs: number[] = [];

  for await (const record of log.read()) seqs.push(record.seq);

  return seqs;
}

describe('HistoryFile', () => {
  it('starts empty and ignores a whole-file history.json beside it, leaving it in place', async () => {
    const stale = path.join(folder, 'history.json');
    const log = new HistoryFile({ file: logFile() });

    await writeFile(stale, JSON.stringify([user('a'), user('b')]));

    expect(await seqsOf(log)).toEqual([]);
    await log.append([{ seq: 0, entry: user('c') }]);
    expect(await seqsOf(new HistoryFile({ file: logFile() }))).toEqual([0]);
    expect(await readFile(stale, 'utf8')).toContain('"a"');
  });
});

describe('HistoryFile crashes', () => {
  it('trims a record cut off by a crash before the next one joins onto it', async () => {
    const file = logFile();

    await writeFile(file, `${JSON.stringify({ seq: 0, entry: user('a') })}\n{"seq":1,"ent`);

    const log = new HistoryFile({ file });

    await log.append([{ seq: 1, entry: user('b') }]);
    expect(await seqsOf(log)).toEqual([0, 1]);
  });

  it('refuses a log with a gap rather than hiding the lost record', async () => {
    const file = logFile();

    await writeFile(file, `${JSON.stringify({ seq: 0, entry: user('a') })}\n`);
    await appendFile(file, `${JSON.stringify({ seq: 2, entry: user('c') })}\n`);

    await expect(seqsOf(new HistoryFile({ file }))).rejects.toMatchObject({
      name: 'StoreError',
    });
  });
});

describe('HistoryFile read failures: what proves the file damaged', () => {
  const record = (seq: number) => `${JSON.stringify({ seq, entry: user('a') })}\n`;

  it.each([
    ['a seq that skips', `${record(0)}${record(2)}`],
    ['a line that is not JSON', `${record(0)}not json at all\n`],
    ['a line that is not a record', `${record(0)}{"seq":1,"entry":{"role":"nobody"}}\n`],
    ['a line past the cap', `${record(0)}${'a'.repeat(33 * 1024 * 1024)}\n`],
  ])(
    'is damaged for %s',
    async (_what, text) => {
      const file = logFile();

      await writeFile(file, text);

      await expect(seqsOf(new HistoryFile({ file }))).rejects.toMatchObject({
        name: 'StoreError',
        reason: 'failed',
        damaged: true,
      });
    },
    60_000,
  );

  it('is not damaged when the disk refuses the read (a folder where the log is)', async () => {
    const file = logFile();

    await mkdir(file);

    await expect(seqsOf(new HistoryFile({ file }))).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
      damaged: false,
    });
  });

  it('reads a log that is whole, and none at all, without error', async () => {
    const file = logFile();

    expect(await seqsOf(new HistoryFile({ file }))).toEqual([]);

    await writeFile(file, `${record(0)}${record(1)}`);

    expect(await seqsOf(new HistoryFile({ file }))).toEqual([0, 1]);
  });
});
