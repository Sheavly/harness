import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientNotBuiltError } from '../../errors/gateway.errors.js';
import { makePageFolder } from '../../testing/page-folder.fake.js';
import { loadStaticManifest } from '../static-files.helper.js';

const removals: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const remove of removals.splice(0)) await remove();
});

async function pageWith(params: Parameters<typeof makePageFolder>[0]) {
  const folder = await makePageFolder(params);

  removals.push(folder.remove);

  return folder;
}

const PAGE = {
  'index.html': '<!doctype html>',
  'assets/app-3f2a.js': 'js',
  'assets/app.css': 'css',
};

describe('the fixed list of page files', () => {
  it('holds each regular file of a known type under its exact path, and the page at /', async () => {
    const { clientDir } = await pageWith({ files: PAGE });
    const manifest = await loadStaticManifest({ clientDir });

    expect([...manifest.keys()].sort()).toEqual([
      '/',
      '/assets/app-3f2a.js',
      '/assets/app.css',
      '/index.html',
    ]);
    expect(manifest.get('/')).toBe(manifest.get('/index.html'));
    expect(manifest.get('/assets/app.css')?.type).toBe('text/css; charset=utf-8');
    expect(manifest.get('/assets/app-3f2a.js')?.type).toBe('text/javascript; charset=utf-8');
    expect(manifest.get('/index.html')?.body.toString()).toBe('<!doctype html>');
  });

  it('is read once: a file that changes afterwards does not change what is served', async () => {
    const { clientDir } = await pageWith({ files: PAGE });
    const manifest = await loadStaticManifest({ clientDir });

    await writeFile(path.join(clientDir, 'index.html'), 'changed after start');

    expect(manifest.get('/')?.body.toString()).toBe('<!doctype html>');
  });

  it('skips a link, to a file or to a folder, so nothing outside the page is listed', async () => {
    const { clientDir, secret } = await pageWith({
      files: PAGE,
      links: { 'assets/leak.txt': 'outside/secret.txt', 'assets/dir': 'outside' },
    });
    const manifest = await loadStaticManifest({ clientDir });

    expect(
      [...manifest.keys()].filter((key) => key.includes('leak') || key.includes('dir')),
    ).toEqual([]);
    expect([...manifest.values()].some((file) => file.body.toString() === secret)).toBe(false);
  });

  it('skips dot files, odd names, files of an unknown type and empty folders', async () => {
    const { clientDir } = await pageWith({
      files: {
        ...PAGE,
        '.env': 'KEY=1',
        '.hidden.js': 'x',
        '.git/config.json': 'x',
        'assets/.hidden.css': 'x',
        'a b.js': 'x',
        'weird%2e.js': 'x',
        'semi;colon.js': 'x',
        'run.sh': 'x',
        noextension: 'x',
        'assets/constructor': 'x',
        'assets/__proto__.js.bak': 'x',
      },
    });
    const manifest = await loadStaticManifest({ clientDir });

    expect([...manifest.keys()].sort()).toEqual([
      '/',
      '/assets/app-3f2a.js',
      '/assets/app.css',
      '/index.html',
    ]);
  });

  it('has no entry for a folder, so a request for one finds nothing', async () => {
    const { clientDir } = await pageWith({ files: PAGE });
    const manifest = await loadStaticManifest({ clientDir });

    expect(manifest.has('/assets')).toBe(false);
    expect(manifest.has('/assets/')).toBe(false);
  });

  it('fails for a folder that is not there, with a message that names no path', async () => {
    const { root } = await pageWith({ files: PAGE });
    const error = await loadStaticManifest({ clientDir: path.join(root, 'nothing') }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(error).toBeInstanceOf(ClientNotBuiltError);
    expect((error as Error).message).toContain('npm run build -w @sheavly/web-ui');
    expect((error as Error).message).not.toContain(root);
  });

  it('fails for a folder with no index.html', async () => {
    const { clientDir } = await pageWith({ files: { 'assets/app.js': 'js' } });

    await expect(loadStaticManifest({ clientDir })).rejects.toBeInstanceOf(ClientNotBuiltError);
  });

  it('fails for a file over the size limit', async () => {
    const { clientDir } = await pageWith({ files: PAGE });

    await writeFile(path.join(clientDir, 'big.js'), Buffer.alloc(8 * 1024 * 1024 + 1));

    await expect(loadStaticManifest({ clientDir })).rejects.toBeInstanceOf(ClientNotBuiltError);
  });

  it('fails for a folder with more files than a page has', async () => {
    const { clientDir } = await pageWith({ files: PAGE });

    await mkdir(path.join(clientDir, 'many'));

    for (let index = 0; index < 512; index += 1) {
      await writeFile(path.join(clientDir, 'many', `f${index}.js`), 'x');
    }

    await expect(loadStaticManifest({ clientDir })).rejects.toBeInstanceOf(ClientNotBuiltError);
  });

  const folders = (count: number) =>
    Array.from({ length: count }, (_value, index) => `d${index}`).join('/');

  it('lists a file in a folder eight levels down, the deepest a page may go', async () => {
    const { clientDir } = await pageWith({ files: { ...PAGE, [`${folders(8)}/deep.js`]: 'x' } });
    const manifest = await loadStaticManifest({ clientDir });

    expect(manifest.has(`/${folders(8)}/deep.js`)).toBe(true);
  });

  it.each([9, 12])(
    'fails for a file in a folder %i levels down, instead of serving part of the page',
    async (depth) => {
      const { clientDir } = await pageWith({
        files: { ...PAGE, [`${folders(depth)}/deep.js`]: 'x' },
      });

      await expect(loadStaticManifest({ clientDir })).rejects.toBeInstanceOf(ClientNotBuiltError);
    },
  );

  it('fails with a message that names no path when the page is too deep', async () => {
    const { clientDir } = await pageWith({ files: { ...PAGE, [`${folders(9)}/deep.js`]: 'x' } });
    const error = await loadStaticManifest({ clientDir }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect((error as Error).message).not.toContain('d0');
    expect((error as Error).message).not.toContain(clientDir);
  });
});
