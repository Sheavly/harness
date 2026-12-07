import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { HistoryDamage } from './testing.types.js';

/** Longer than the 32 MiB a line of a stored log may be. */
const OVER_LONG_LINE_BYTES = 33 * 1024 * 1024;

const lineCount = async (file: string): Promise<number> =>
  (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '').length;

/**
 * Test-only: damages the history log `file` (a sub-agent's `<session>.history.jsonl`) the way a
 * crash, a hand edit or a bad disk leaves one: a record that is not what a record is, a line that is
 * not JSON, a `seq` that skips, a line past the line cap, or no line at all. Every other line is
 * left as it was.
 */
export async function damageHistory(params: {
  file: string;
  damage: HistoryDamage;
}): Promise<void> {
  const { file, damage } = params;

  if (damage === 'emptied') {
    await writeFile(file, '');

    return;
  }

  if (damage === 'not_json') {
    await appendFile(file, 'this line is not json\n');

    return;
  }

  if (damage === 'long_line') {
    await appendFile(file, `${'a'.repeat(OVER_LONG_LINE_BYTES)}\n`);

    return;
  }

  const next = await lineCount(file);
  const record =
    damage === 'seq_gap'
      ? { seq: next + 3, entry: { role: 'assistant', content: 'later', toolCalls: [], at: 40 } }
      : { seq: next, entry: { role: 'nobody' } };

  await appendFile(file, `${JSON.stringify(record)}\n`);
}

/**
 * Test-only: makes the log `file` fail to be read as a disk would, by putting a folder where it is
 * (opening it for reading fails with `EISDIR`, not with a line that is wrong). Returns what puts the
 * file back as it was.
 */
export async function makeUnreadable(file: string): Promise<() => Promise<void>> {
  const held = `${file}.held`;

  await rename(file, held);
  await mkdir(file);

  return async () => {
    await rm(file, { recursive: true });
    await rename(held, file);
  };
}
