import { describe, expect, it } from 'vitest';
import { isolatedGitEnv } from '../git-env.fake.js';

describe('isolatedGitEnv', () => {
  it('drops every GIT_ variable and keeps the rest, without changing its input', () => {
    const env = {
      PATH: '/bin',
      HOME: '/h',
      GIT_DIR: '/x',
      GIT_WORK_TREE: '/w',
      GIT_INDEX_FILE: '/i',
      GIT_CONFIG_COUNT: '1',
    };

    expect(isolatedGitEnv(env)).toEqual({ PATH: '/bin', HOME: '/h' });
    expect(Object.keys(env)).toHaveLength(6);
  });

  it('keeps a variable that only contains GIT_ and one that only looks like it', () => {
    expect(isolatedGitEnv({ MY_GIT_DIR: '/a', git_dir: '/b', GITHUB_TOKEN: 'x' })).toEqual({
      MY_GIT_DIR: '/a',
      git_dir: '/b',
      GITHUB_TOKEN: 'x',
    });
  });
});
