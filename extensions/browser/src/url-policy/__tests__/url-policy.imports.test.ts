import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const folder = path.resolve(import.meta.dirname, '..');
const sources = readdirSync(folder).filter((name) => name.endsWith('.ts'));

function importsOf(source: string): string[] {
  return [
    ...source.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(\s*'([^']+)'|\brequire\(\s*'([^']+)'/g),
  ].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
}

describe('the URL policy module', () => {
  it('has the files this test reads', () => {
    expect(sources).toContain('url-policy.utils.ts');
    expect(sources.length).toBeGreaterThanOrEqual(4);
  });

  it('imports only its own files, the standard library and the extension contract', () => {
    const imported = sources.flatMap((name) =>
      importsOf(readFileSync(path.join(folder, name), 'utf8')).map((specifier) => ({
        name,
        specifier,
      })),
    );
    const outside = imported.filter(
      ({ specifier }) =>
        !specifier.startsWith('./') &&
        !specifier.startsWith('node:') &&
        !specifier.startsWith('@sheavly/extension/'),
    );

    expect(imported.length).toBeGreaterThan(0);
    expect(outside).toEqual([]);
  });

  it('reaches neither Playwright nor the network, the file system or a process', () => {
    const banned = [
      'playwright',
      'node:fs',
      'node:http',
      'node:net',
      'node:dns',
      'node:child_process',
    ];
    const imported = sources.flatMap((name) =>
      importsOf(readFileSync(path.join(folder, name), 'utf8')),
    );
    const forbidden = imported.filter((specifier) =>
      banned.some((bad) => specifier.startsWith(bad)),
    );

    expect(forbidden).toEqual([]);
  });
});
