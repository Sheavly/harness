import { afterEach, describe, expect, it, vi } from 'vitest';
import { testProcesses } from '../process-runner.fake.js';

const signal = new AbortController().signal;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('testProcesses', () => {
  it('runs commands without the GIT_ variables of the process that runs the tests', async () => {
    vi.stubEnv('GIT_DIR', '/elsewhere/.git');
    vi.stubEnv('GIT_INDEX_FILE', '/elsewhere/.git/index');
    vi.stubEnv('HARNESS_TEST_KEPT', 'kept');

    const { output } = await testProcesses().run({
      file: 'env',
      args: [],
      cwd: process.cwd(),
      shell: false,
      signal,
    });

    expect(output).toContain('HARNESS_TEST_KEPT=kept');
    expect(output).not.toContain('GIT_DIR');
    expect(output).not.toContain('GIT_INDEX_FILE');
  });
});
