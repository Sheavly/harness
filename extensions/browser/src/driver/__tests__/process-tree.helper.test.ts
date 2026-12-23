import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { endProcess, isAlive, killProcessTree } from '../process-tree.helper.js';

/** A program that leads its own process group and starts a child of its own, as a browser does. */
function startTree() {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "const { spawn } = require('node:child_process'); spawn('sleep', ['60'], { stdio: 'ignore' }); setInterval(() => {}, 1000)",
    ],
    { detached: true, stdio: 'ignore' },
  );

  child.unref();

  return child.pid!;
}

describe.skipIf(process.platform === 'win32')('ending a browser process', () => {
  it('tells a running process from one that is gone', () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(2 ** 22 + 12345)).toBe(false);
  });

  it('does nothing, and does not fail, for a process that is already gone', () => {
    expect(() => killProcessTree(2 ** 22 + 12345)).not.toThrow();
  });

  it('kills the process and what it started when it does not end within the grace', async () => {
    const pid = startTree();

    expect(isAlive(pid)).toBe(true);
    expect(await endProcess({ pid, graceMs: 100 })).toBe(true);
    expect(isAlive(pid)).toBe(false);
  });

  it('does not kill a process that ends by itself within the grace', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 50)'], { stdio: 'ignore' });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const pid = child.pid!;

    expect(await endProcess({ pid, graceMs: 3000 })).toBe(false);
    await exited;
  });
});
