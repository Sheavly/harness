import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { writeUntilReaderLeaves } from '../output.helper.js';

/** An output that holds what it is given until `release` is called, like a reader that is slow. */
function slowOutput() {
  const held: (() => void)[] = [];
  const output = new Writable({
    highWaterMark: 4,
    write: (_chunk, _encoding, done) => void held.push(done),
  });

  return { output, release: () => held.splice(0).forEach((done) => done()) };
}

describe('writeUntilReaderLeaves: drained', () => {
  it('resolves at once while the output takes what is written', async () => {
    const { drained, write } = writeUntilReaderLeaves(
      new Writable({ write: (_chunk, _encoding, done) => done() }),
    );

    write('a');

    await expect(drained()).resolves.toBeUndefined();
  });

  it('waits while the output holds more than it can take, and goes on once it has taken it', async () => {
    const { output, release } = slowOutput();
    const { drained, write } = writeUntilReaderLeaves(output);
    let resolved = false;

    write('more than four bytes');

    const waiting = drained().then(() => (resolved = true));

    await new Promise((resolve) => setImmediate(resolve));

    expect(resolved).toBe(false);

    release();
    await waiting;

    expect(resolved).toBe(true);
  });

  it('says the reader is gone once the output fails or its reader leaves, and not before', () => {
    const { output } = slowOutput();
    const { gone, write } = writeUntilReaderLeaves(output);

    write('a');
    expect(gone()).toBe(false);

    output.emit('error', Object.assign(new Error('gone'), { code: 'EPIPE' }));

    expect(gone()).toBe(true);
  });

  it('does not wait on an output that has failed or whose reader has gone', async () => {
    const { output } = slowOutput();
    const { drained, write } = writeUntilReaderLeaves(output);

    write('more than four bytes');
    output.emit('error', Object.assign(new Error('gone'), { code: 'EPIPE' }));

    await expect(drained()).resolves.toBeUndefined();
  });
});
