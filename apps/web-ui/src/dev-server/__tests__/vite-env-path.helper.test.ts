import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveViteEnvPath } from '../vite-env-path.helper.js';

describe('the URL of the env.mjs of the installed Vite', () => {
  it('is /@fs/ and an absolute folder, ending at the client folder of the vite package', () => {
    const envPath = resolveViteEnvPath();

    expect(envPath).toMatch(/^\/@fs\/[^?#]+\/vite\/dist\/client\/env\.mjs$/);
  });

  it('names a file that is there: it is the file Vite really serves for it', () => {
    const file = resolveViteEnvPath().slice('/@fs'.length);

    expect(statSync(decodeURI(file)).isFile()).toBe(true);
  });

  it('has no dot segment, no doubled slash, no backslash and no query', () => {
    const envPath = resolveViteEnvPath();

    expect(envPath).not.toMatch(/\/\.\.?\/|\/\/|\\|\?|#/);
  });

  it('is the same every time', () => {
    expect(resolveViteEnvPath()).toBe(resolveViteEnvPath());
  });
});
