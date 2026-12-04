import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { harnessPlugin } from '../plugin.js';
import { eslintForWorkspace, isRuleOn } from '../testing/rule-config.fake.js';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';

// Hostile bytes are parsed in a worker of the process's ONE `WorkerPool`: its bound on workers is
// global only if every format runs on it. A `new Worker` of an extension's own is outside the bound,
// the deadline, the heap limits and the cache.
const RULE = 'no-direct-worker';
const tester = typescriptRuleTester({ sourceType: 'module', ecmaVersion: 'latest' });

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // A worker's own entry file reads what the pool gave it, and starts nothing.
    "import { isMainThread, parentPort, workerData } from 'node:worker_threads';",
    "import { parentPort } from 'worker_threads'; parentPort?.postMessage('done');",
    // The pool is the way to run a job.
    "import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service'; const pool = new WorkerPool(options);",
    // Another class that is called Worker is not the thread.
    "import { Worker } from './jobs.js'; const type = Worker;",
    'class Worker {} const made = 1;',
    // A local class is not the thread, also when it is aliased from another module's object.
    "class Worker {} const W = Worker; const made = new W(); const { Worker: Other } = require('./jobs.js');",
    "const { Worker: Other } = await import('./jobs.js'); const { parentPort: port } = require('node:worker_threads');",
    "process.getBuiltinModule('node:fs');",
    // Another name from the module, a type, starts nothing.
    "import type { WorkerOptions } from 'node:worker_threads';",
  ],
  invalid: [
    {
      code: "import { Worker } from 'node:worker_threads'; const w = new Worker(url);",
      errors: [{ messageId: 'm0' }, { messageId: 'm1' }],
    },
    {
      code: "import { Worker } from 'worker_threads';",
      errors: [{ messageId: 'm0' }],
    },
    {
      code: "import { Worker as Thread } from 'node:worker_threads';",
      errors: [{ messageId: 'm0' }],
    },
    {
      code: "import * as threads from 'node:worker_threads'; const w = new threads.Worker(url);",
      errors: [{ messageId: 'm1' }],
    },
    {
      code: "const { Worker } = await import('node:worker_threads'); const w = new Worker(url, { workerData });",
      errors: [{ messageId: 'm1' }],
    },
    {
      code: "const { Worker: W } = require('node:worker_threads'); const w = new W(url);",
      errors: [{ messageId: 'm2' }],
    },
    {
      code: "const { Worker: W } = await import('node:worker_threads');",
      errors: [{ messageId: 'm2' }],
    },
    {
      code: "const W = require('worker_threads').Worker;",
      errors: [{ messageId: 'm3' }],
    },
    {
      code: "const threads = process.getBuiltinModule('node:worker_threads');",
      errors: [{ messageId: 'm3' }],
    },
    {
      code: "const threads = process.getBuiltinModule('worker_threads'); const W = threads.Worker; new W();",
      errors: [{ messageId: 'm3' }],
    },
  ],
});

// The rule as ESLint applies it: a later block in base.js could otherwise switch it off for
// source, or on for tests, and the RuleTester above would not notice; and the one exception is the
// pool's own service.
const eslintFor = {
  package: eslintForWorkspace('packages/eslint-config'),
  extension: eslintForWorkspace('extensions/pdf'),
  app: eslintForWorkspace('apps/terminal'),
};
const isOn = (params) => isRuleOn({ ...params, rule: 'harness/no-direct-worker' });

describe('no-direct-worker: where it applies', () => {
  it('is on for the source of a package, an extension and an app', async () => {
    expect(await isOn({ eslint: eslintFor.package, file: 'src/x/x.helper.ts' })).toBe(true);
    expect(await isOn({ eslint: eslintFor.extension, file: 'src/x/x.helper.ts' })).toBe(true);
    expect(await isOn({ eslint: eslintFor.app, file: 'src/x/x.helper.ts' })).toBe(true);
  });

  it('is off for tests and fakes, which may stand in for the thread', async () => {
    expect(await isOn({ eslint: eslintFor.extension, file: 'src/x/__tests__/x.test.ts' })).toBe(
      false,
    );
    expect(await isOn({ eslint: eslintFor.extension, file: 'src/testing/x.fake.ts' })).toBe(false);
  });

  it('is off only for the pool’s own service in the worker-pool package', async () => {
    const pool = new ESLint({
      cwd: path.resolve(import.meta.dirname, '../../../../packages/worker-pool'),
    });
    const poolFile = path.resolve(
      import.meta.dirname,
      '../../../worker-pool/src/worker-pool/worker-pool.service.ts',
    );
    const other = path.resolve(
      import.meta.dirname,
      '../../../worker-pool/src/worker-pool/worker-reader.service.ts',
    );
    const [serviceSeverity] = (await pool.calculateConfigForFile(poolFile)).rules[
      'harness/no-direct-worker'
    ] ?? [0];
    const [readerSeverity] = (await pool.calculateConfigForFile(other)).rules[
      'harness/no-direct-worker'
    ] ?? [0];

    expect(serviceSeverity).toBe(0);
    expect(readerSeverity).not.toBe(0);
  });
});
