import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  nodeUsesUnder,
  productionSourceFiles,
  testImportsUnder,
} from '../testing/node-imports.fake.js';

const CLIENT_SOURCE = fileURLToPath(new URL('../', import.meta.url));
const PROTOCOL_SOURCE = fileURLToPath(new URL('../../../protocol/src/', import.meta.url));

// The client and the protocol it parses with both run in a page, which has no `node:` module: a
// bundler would leave the import out or fail on it. Use a Web API or a small local helper instead.
describe.each([
  { name: 'the client', folder: CLIENT_SOURCE, sample: 'client/client.helper.ts' },
  { name: 'the protocol', folder: PROTOCOL_SOURCE, sample: 'api/api.utils.ts' },
])('the source of $name', ({ folder, sample }) => {
  it('is found, so that an empty scan cannot pass', () => {
    const files = productionSourceFiles({ folder }).map((file) => relative(folder, file));

    expect(files).toContain(sample);
    expect(files.some((file) => file.includes('__tests__'))).toBe(false);
    expect(files.some((file) => file.endsWith('.fake.ts'))).toBe(false);
  });

  it('imports no node: module, static, dynamic or required, and names no computed one', () => {
    expect(nodeUsesUnder({ folder })).toEqual([]);
  });

  it('imports no module of a testing folder or a fake, which could hide a node: import', () => {
    expect(testImportsUnder({ folder })).toEqual([]);
  });
});
