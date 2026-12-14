import { describe, expect, it } from 'vitest';
import { nodeUsesIn, testImportsIn } from '../testing/node-imports.fake.js';

const COMPUTED = '(a module name the scan cannot read)';

function found(source: string) {
  return nodeUsesIn({ source });
}

describe('nodeUsesIn: modules', () => {
  it('reports a static import of a node: module, with or without its type only', () => {
    expect(found("import { isDeepStrictEqual } from 'node:util';")).toEqual(['node:util']);
    expect(found("import type { Server } from 'node:http';")).toEqual(['node:http']);
    expect(found('import * as path from "node:path";')).toEqual(['node:path']);
  });

  it('reports a side-effect import, a re-export and an import spread over lines', () => {
    expect(found("import 'node:fs';")).toEqual(['node:fs']);
    expect(found("export { join } from 'node:path';")).toEqual(['node:path']);
    expect(found("import {\n  a,\n  b,\n} from 'node:os';")).toEqual(['node:os']);
  });

  it('reports a dynamic import and a require, in any quote', () => {
    expect(found("const util = await import('node:util');")).toEqual(['node:util']);
    expect(found('const util = await import("node:util");')).toEqual(['node:util']);
    expect(found('const util = await import(`node:util`);')).toEqual(['node:util']);
    expect(found("const fs = require('node:fs');")).toEqual(['node:fs']);
    expect(found('const fs = require(`node:fs`);')).toEqual(['node:fs']);
    expect(found("import fs = require('node:fs');")).toEqual(['node:fs']);
    expect(found("const fs = await import(\n  'node:fs'\n);")).toEqual(['node:fs']);
  });

  it('reports a Node built-in named without the prefix', () => {
    expect(found("import { readFile } from 'fs';")).toEqual(['fs']);
    expect(found("import { readFile } from 'fs/promises';")).toEqual(['fs/promises']);
    expect(found("const path = require('path');")).toEqual(['path']);
  });

  it('reports a module name it cannot read, since a computed one cannot be shown safe', () => {
    expect(found('const m = await import(`node:${name}`);')).toEqual([COMPUTED]);
    expect(found('const m = await import(name);')).toEqual([COMPUTED]);
    expect(found("const m = require('node:' + name);")).toEqual([COMPUTED]);
    expect(found('const m = require(name);')).toEqual([COMPUTED]);
  });

  it('lists every one in the order of the source', () => {
    const source = [
      "import { a } from 'node:util';",
      "const b = require('node:fs');",
      'const c = await import(`node:os`);',
      "import { d } from 'node:path';",
    ].join('\n');

    expect(found(source)).toEqual(['node:util', 'node:fs', 'node:os', 'node:path']);
  });

  it('accepts a relative import, a package and a string that only looks like one', () => {
    expect(found("import { a } from './a.js';")).toEqual([]);
    expect(found("import { z } from 'zod';")).toEqual([]);
    expect(found("import type { Id } from '@sheavly/protocol/node/node.types';")).toEqual([]);
    expect(found("const target = 'node:a1';")).toEqual([]);
    expect(found('const label = `node:${id}`;')).toEqual([]);
    expect(found("export const events = ['a'];")).toEqual([]);
    expect(found("const page = await import('./page.js');")).toEqual([]);
  });

  it('does not take a method of that name for an import', () => {
    expect(found("loader.import('x');")).toEqual([]);
    expect(found('registry.require(name);')).toEqual([]);
  });
});

describe('nodeUsesIn: Node’s runtime', () => {
  it('reports createRequire, process.binding, process.versions and globalThis.process', () => {
    expect(found('const require = createRequire(import.meta.url);')).toEqual(['createRequire']);
    expect(found("process.binding('fs');")).toEqual(['process.binding']);
    expect(found('const node = process.versions.node;')).toEqual(['process.versions']);
    expect(found('const env = globalThis.process.env;')).toEqual(['globalThis.process']);
  });

  it('lists them with the modules in the order of the source', () => {
    const source = "const a = createRequire(x);\nimport { b } from 'node:fs';\nprocess.versions;";

    expect(found(source)).toEqual(['createRequire', 'node:fs', 'process.versions']);
  });

  it('accepts a word that only looks like one', () => {
    expect(found('const processed = items.process(value);')).toEqual([]);
    expect(found('const versions = list.versions;')).toEqual([]);
  });
});

describe('testImportsIn', () => {
  function testsImported(source: string) {
    return testImportsIn({ source });
  }

  it('reports an import of a testing folder or a fake, in any form', () => {
    expect(testsImported("import { fake } from '../testing/frames.fake.js';")).toEqual([
      '../testing/frames.fake.js',
    ]);
    expect(testsImported("import { a } from './a.fake.js';")).toEqual(['./a.fake.js']);
    expect(testsImported("import { a } from '@sheavly/testing/fetch/fake-fetch.fake';")).toEqual([
      '@sheavly/testing/fetch/fake-fetch.fake',
    ]);
    expect(testsImported("import { a } from '@sheavly/client/testing/frames';")).toEqual([
      '@sheavly/client/testing/frames',
    ]);
    expect(testsImported("const m = await import('../testing/world.js');")).toEqual([
      '../testing/world.js',
    ]);
    expect(testsImported("export { a } from './testing/a.js';")).toEqual(['./testing/a.js']);
  });

  it('accepts a module whose name only contains the words', () => {
    expect(testsImported("import { a } from './testing-utils.js';")).toEqual([]);
    expect(testsImported("import { a } from './fakery.js';")).toEqual([]);
    expect(testsImported("import { a } from './client/client.helper.js';")).toEqual([]);
  });
});
