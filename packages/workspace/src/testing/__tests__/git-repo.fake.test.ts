import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isolatedGitEnv } from '@sheavly/runtime/testing/git-env.fake';
import { git } from '../git-repo.fake.js';

const made: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));

  made.push(dir);

  return dir;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('git, run with a global config that signs every commit and tag', () => {
  it('commits and tags without signing', async () => {
    const home = await tempDir('home-');
    const own = await tempDir('own-repo-');

    // A signing program that always fails: signing would fail the commit.
    await writeFile(
      path.join(home, '.gitconfig'),
      '[commit]\n\tgpgsign = true\n[tag]\n\tgpgSign = true\n[gpg]\n\tprogram = false\n',
    );
    vi.stubEnv('HOME', home);
    vi.stubEnv('XDG_CONFIG_HOME', path.join(home, 'xdg'));

    await git(own, 'init', '--initial-branch=main');
    await git(own, 'commit', '--allow-empty', '-m', 'init');
    await git(own, 'tag', '-a', 'v1', '-m', 'v1');

    const tags = execFileSync('git', ['-C', own, 'tag'], { env: isolatedGitEnv() });

    expect(String(tags).trim()).toBe('v1');
  });
});

describe('git, run while GIT_DIR names another repository', () => {
  it('acts on its own folder and leaves the named repository as it was', async () => {
    const clean = isolatedGitEnv();
    const named = await tempDir('named-repo-');
    const own = await tempDir('own-repo-');

    execFileSync('git', ['init', '-q', '--initial-branch=named', named], { env: clean });
    // What a rebase --exec or a git hook exports for the repository it runs in.
    vi.stubEnv('GIT_DIR', path.join(named, '.git'));
    vi.stubEnv('GIT_WORK_TREE', named);
    vi.stubEnv('GIT_INDEX_FILE', path.join(named, '.git/index'));

    await git(own, 'init', '--initial-branch=main');
    await git(own, 'commit', '--allow-empty', '-m', 'init');

    const ownLog = execFileSync('git', ['-C', own, 'log', '--format=%s'], { env: clean });
    const namedHead = execFileSync('git', ['-C', named, 'symbolic-ref', 'HEAD'], { env: clean });
    const namedCommits = execFileSync('git', ['-C', named, 'rev-list', '--all', '--count'], {
      env: clean,
    });
    const namedBare = execFileSync('git', ['-C', named, 'config', '--get', 'core.bare'], {
      env: clean,
    });

    expect(String(ownLog).trim()).toBe('init');
    expect(String(namedHead).trim()).toBe('refs/heads/named');
    expect(String(namedCommits).trim()).toBe('0');
    expect(String(namedBare).trim()).toBe('false');
  });
});
