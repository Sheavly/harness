import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hideGitEnvDuringSuite, spawnGit } from './temp-repo.utils.mjs';

// A harmless GIT_ variable stands in for GIT_DIR: nothing runs git against it.
const SENTINEL = 'GIT_SHEAVLY_TEST_SENTINEL';

beforeAll(() => {
  process.env[SENTINEL] = 'set';
});

afterAll(() => {
  delete process.env[SENTINEL];
});

describe('hideGitEnvDuringSuite', () => {
  hideGitEnvDuringSuite();

  it('hides every GIT_ variable inside the suite', () => {
    expect(Object.keys(process.env).filter((key) => key.startsWith('GIT_'))).toEqual([]);
  });

  it('still hides them in an async test', async () => {
    await Promise.resolve();

    expect(process.env[SENTINEL]).toBeUndefined();
  });

  it.fails('a test that throws', () => {
    throw new Error('the suite must still restore the variables');
  });
});

describe('after a suite that hid them', () => {
  it('has the variables back, though a test of that suite threw', () => {
    expect(process.env[SENTINEL]).toBe('set');
  });
});

describe('spawnGit', () => {
  it('drops a GIT_DIR of the caller too, and runs in the given cwd', () => {
    const run = spawnGit(['rev-parse', '--git-dir'], {
      cwd: '/',
      encoding: 'utf8',
      env: { GIT_DIR: '/nonexistent' },
    });

    expect(run.stderr).not.toContain('/nonexistent');
  });
});
