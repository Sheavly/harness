import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The module of every import of `source` that is not type-only: the ones that run in the worker. */
function runtimeImports(source: string): string[] {
  return [...source.matchAll(/^import\s+(?!type\s)[\s\S]*?\sfrom\s+'([^']+)';/gm)].map(
    (match) => match[1] ?? '',
  );
}

describe('the worker file of the image scaler', () => {
  const source = readFileSync(new URL('../image-scale-worker.helper.ts', import.meta.url), 'utf8');

  // Node resolves a worker's imports itself, from source or built, without this repository's
  // conditions or aliases: a file of the package it imports would not load in the worker, and what it
  // needs must arrive in `workerData`. Only types, which are erased, may come from the package.
  it('imports only node:worker_threads and sharp at run time, and never a file of this repository', () => {
    expect(runtimeImports(source).sort()).toEqual(['node:worker_threads', 'sharp']);
  });

  it('sees the imports it should: the reader of imports is not blind to a relative one', () => {
    const imports = runtimeImports(
      [
        "import { a } from './plan.js';",
        "import type { T } from './types.js';",
        "import sharp, { type Sharp } from 'sharp';",
      ].join('\n'),
    );

    expect(imports).toEqual(['./plan.js', 'sharp']);
  });
});
