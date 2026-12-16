import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtClientDir } from '../client-dir.helper.js';
import { BUILT_CLIENT_FOLDER } from '../gateway.constants.js';

const APP_FOLDER = path.resolve(import.meta.dirname, '..', '..', '..');

describe('builtClientDir', () => {
  it('is the dist/client folder of this app, as an absolute path', () => {
    expect(builtClientDir()).toBe(path.join(APP_FOLDER, 'dist', 'client'));
    expect(path.isAbsolute(builtClientDir())).toBe(true);
  });

  it('sits inside the folder whose package is the web UI', async () => {
    const manifest = JSON.parse(
      await readFile(
        path.join(path.dirname(path.dirname(builtClientDir())), 'package.json'),
        'utf8',
      ),
    ) as { name: string };

    expect(manifest.name).toBe('@sheavly/web-ui');
  });

  it('is the folder the Vite build writes to', async () => {
    const config = await readFile(path.join(APP_FOLDER, 'vite.config.mjs'), 'utf8');

    expect(config).toContain(`outDir: '${BUILT_CLIENT_FOLDER}'`);
  });
});
