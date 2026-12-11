import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MAIN_HISTORY } from '../../testing/history-world.constants.js';
import { goldenText, openHistoryWorld } from '../../testing/history-world.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-large-');

// What is not held any more must not count: the engine's `gc`, asked for at run time, collects the
// blocks that were read and written, so the peak that is left is what is still held.
v8.setFlagsFromString('--expose-gc');

const engineGc: unknown = vm.runInNewContext('gc');

/** Runs the engine's collector, which the flag above made available. */
function collectGarbage(): void {
  if (typeof engineGc === 'function') Reflect.apply(engineGc, undefined, []);
}

const LINES = 48_000;
const PAD = 'x'.repeat(1000);
const OLD_EVERY = 16_000;

/** The line `seq` of a generated history: a user message of about a kilobyte, or an old notice. */
function lineOf(seq: number): string {
  if (seq % OLD_EVERY === 5) {
    const task = {
      id: `t${String(seq)}`,
      command: 'make',
      description: PAD,
      status: 'completed',
      output: '',
    };

    return JSON.stringify({
      seq,
      entry: { role: 'notice', notice: { kind: 'task-finished', task }, at: 1 },
    });
  }

  return JSON.stringify({ seq, entry: { role: 'user', content: `${String(seq)} ${PAD}` } });
}

/** Writes the generated history to `file`, a line at a time, as a long conversation would have it. */
async function writeLargeHistory(file: string): Promise<void> {
  const out = createWriteStream(file);

  for (let seq = 0; seq < LINES; seq += 1) {
    if (!out.write(`${lineOf(seq)}\n`)) await once(out, 'drain');
  }

  out.end();
  await once(out, 'finish');
}

describe('a history of many megabytes', () => {
  it('is rewritten one line at a time: the memory it takes is a small part of the file, and the result is right', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, MAIN_HISTORY);

    await writeLargeHistory(file);

    const { size } = await stat(file);
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });
    const baseline = process.memoryUsage().arrayBuffers;
    let peak = 0;
    let lines = 0;

    await files.rewriteTextLines({
      name: MAIN_HISTORY,
      backup: `${MAIN_HISTORY}.before-5`,
      change: (text) => {
        lines += 1;

        if (lines % 2000 === 0) {
          collectGarbage();
          peak = Math.max(peak, process.memoryUsage().arrayBuffers - baseline);
        }

        return text.includes('"task-finished"')
          ? text.replace('"kind":"task-finished"', '"kind":"x"')
          : undefined;
      },
    });

    expect(lines).toBe(LINES);
    expect(size).toBeGreaterThan(48_000_000);
    // A file held whole would be at least its size; the stream holds a few blocks.
    expect(peak).toBeLessThan(size / 3);
    // The notices were written shorter (three of them), everything else is as long as it was.
    expect((await stat(`${file}.before-5`)).size).toBe(size);
    expect((await stat(file)).size).toBe(size - 3 * ('task-finished'.length - 'x'.length));
  });

  it('is made current by the chain: scanned, rewritten where it holds an old notice, and stamped 5', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, MAIN_HISTORY);

    await writeLargeHistory(file);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
    expect(await goldenText(MAIN_HISTORY)).toContain('"kind":"task"');
  });
});
