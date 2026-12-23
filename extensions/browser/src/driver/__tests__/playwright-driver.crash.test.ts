import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { until } from '@sheavly/testing/wait/until.fake';
import { workerPath } from '../../testing/driver-worker.fake.js';
import { findSystemBrowser } from '../../testing/real-browser.fake.js';
import { isAlive, killProcessTree } from '../process-tree.helper.js';

const executable = await findSystemBrowser();
const WORKER = workerPath();
const children: ChildProcess[] = [];
const browsers: number[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill('SIGKILL');
  }

  for (const pid of browsers.splice(0)) {
    killProcessTree(pid);
  }
});

function browserPidOf(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    child.once('message', (message: { pid: number }) => resolve(message.pid));
    child.once('exit', () => reject(new Error('the host ended before it started a browser')));
  });
}

describe.skipIf(!executable || process.platform === 'win32')(
  'a browser whose host is killed without a chance to clean up (needs a Chrome or Chromium on this machine)',
  () => {
    it('does not outlive its host: it ends by itself once the host is gone', async () => {
      const child = fork(WORKER, [executable!], {
        execArgv: ['--conditions=@sheavly/source', '--import', 'tsx'],
        // A tsconfig path of the parent's task would not resolve from here.
        env: { ...process.env, TSX_TSCONFIG_PATH: undefined },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });

      children.push(child);

      const pid = await browserPidOf(child);

      browsers.push(pid);
      expect(isAlive(pid)).toBe(true);

      const gone = new Promise((resolve) => child.once('exit', resolve));

      child.kill('SIGKILL');
      await gone;
      await until(() => !isAlive(pid), 15_000);

      expect(isAlive(pid)).toBe(false);
    }, 60_000);
  },
);
