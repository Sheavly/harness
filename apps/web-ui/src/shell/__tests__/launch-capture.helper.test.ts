// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CODE = 'aB3_-'.repeat(8) + 'xyz';

beforeEach(() => {
  vi.resetModules();
  window.history.replaceState(null, '', '/');
});

/** Opens the page at `address` and evaluates the capture module, as the entry's first import does. */
async function openAt(address: string) {
  window.history.replaceState(null, '', address);

  return import('../launch-capture.helper.js');
}

describe('the launch code as the page loads', () => {
  it('leaves the address as the first thing the page does, keeping its path and query', async () => {
    await openAt(`/page?a=1#code=${CODE}`);

    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/page');
    expect(window.location.search).toBe('?a=1');
    expect(window.location.href).not.toContain(CODE);
  });

  it('is held, and answered once: the holder is empty after', async () => {
    const { takeLaunchCode } = await openAt(`/#code=${CODE}`);

    expect(takeLaunchCode()).toBe(CODE);
    expect(takeLaunchCode()).toBeUndefined();
    expect(takeLaunchCode()).toBeUndefined();
  });

  it('is gone from the address even when a module that loads after it throws', async () => {
    window.history.replaceState(null, '', `/#code=${CODE}`);

    await expect(import('../../testing/throwing-entry.fake.js')).rejects.toThrow(
      'failed while it loaded',
    );

    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(CODE);
  });

  it('is a history entry of no length of its own: the address is replaced, not pushed', async () => {
    const before = window.history.length;

    await openAt(`/#code=${CODE}`);

    expect(window.history.length).toBe(before);
  });

  it('holds nothing for a page opened with no fragment, and rewrites nothing', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    const { takeLaunchCode } = await openAt('/plain');

    replace.mockClear();
    vi.resetModules();
    await import('../launch-capture.helper.js');

    expect(takeLaunchCode()).toBeUndefined();
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/plain');
    replace.mockRestore();
  });

  it('removes a fragment that is not a launch code, and holds nothing', async () => {
    const { takeLaunchCode } = await openAt('/#section');

    expect(window.location.hash).toBe('');
    expect(takeLaunchCode()).toBeUndefined();
  });

  it('is not kept anywhere the page could read it again: no storage, no cookie, no console', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'debug')];
    const writes = vi.spyOn(Storage.prototype, 'setItem');

    const { takeLaunchCode } = await openAt(`/#code=${CODE}`);

    takeLaunchCode();

    expect(writes).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);

    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

describe('the entry point', () => {
  it('imports the capture first and zod second, before React and everything of the page', async () => {
    const entry = await readFile(path.join(import.meta.dirname, '..', 'main.ts'), 'utf8');
    const imports = [...entry.matchAll(/^import .*$/gm)].map((match) => match[0]);

    expect(imports.slice(0, 2)).toEqual([
      "import './launch-capture.helper.js';",
      "import './zod-jitless.helper.js';",
    ]);
  });
});
