import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { Workspace } from '@sheavly/workspace/workspace/workspace.service';
import { importConfinedFile } from '../file-import.helper.js';

let base: string;
let root: string;
let workspace: Workspace;
const maxBytes = 1024;

beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'file-import-test-'));
  root = path.join(base, 'workspace');
  await mkdir(path.join(root, 'shots'), { recursive: true });
  await mkdir(path.join(root, '.git'), { recursive: true });
  await writeFile(path.join(root, 'shots', 'a.png'), 'png bytes');
  await writeFile(path.join(root, 'big.bin'), Buffer.alloc(maxBytes + 1));
  await writeFile(path.join(root, '.env'), 'SECRET=hunter2\n');
  await writeFile(path.join(root, '.git', 'config'), '[core]\n');
  await writeFile(path.join(base, 'outside.png'), 'outside');
  await symlink(path.join(base, 'outside.png'), path.join(root, 'link-out.png'));
  await symlink(path.join(root, '.env'), path.join(root, 'link-env.png'));
  execFileSync('mkfifo', [path.join(root, 'pipe.png')]);
  workspace = await Workspace.open(root);
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const importFile = (requested: string, options: { signal?: AbortSignal; max?: number } = {}) =>
  importConfinedFile({
    workspace,
    workingRoots: undefined,
    path: requested,
    maxBytes: options.max ?? maxBytes,
    signal: options.signal ?? new AbortController().signal,
  });

describe('importConfinedFile', () => {
  it('returns the bytes and the name of a regular file inside the workspace', async () => {
    const file = await importFile('shots/a.png');

    expect(file.name).toBe('a.png');
    expect(Buffer.from(file.bytes).toString()).toBe('png bytes');
  });

  it('accepts a file of exactly the cap and refuses one byte more', async () => {
    const exact = await importFile('big.bin', { max: maxBytes + 1 });

    expect(exact.bytes.byteLength).toBe(maxBytes + 1);
    await expect(importFile('big.bin')).rejects.toThrow(/larger than the 1024 bytes/);
  });

  it.each([
    ['a path above the workspace', '../outside.png'],
    ['an absolute path outside it', '/etc/hostname'],
    ['a .env file', '.env'],
    ['a file inside .git', '.git/config'],
    ['a symlink out of the workspace', 'link-out.png'],
    ['a symlink to a .env file', 'link-env.png'],
  ])('refuses %s, naming the path and never the content', async (_label, requested) => {
    const failure: unknown = await importFile(requested).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toBeInstanceOf(ToolCallError);
    expect((failure as ToolCallError).message).not.toContain('hunter2');
    expect((failure as ToolCallError).message).not.toContain(base);
  });

  it('refuses a pipe without waiting for a writer, and a folder', async () => {
    await expect(importFile('pipe.png')).rejects.toThrow(/not a regular file/);
    await expect(importFile('shots')).rejects.toThrow(ToolCallError);
  });

  it('says not found for a path with nothing at it, with the path the model gave', async () => {
    await expect(importFile('shots/none.png')).rejects.toThrow('File not found: shots/none.png.');
  });

  it('rejects at once with the abort reason when the call is already aborted', async () => {
    const controller = new AbortController();

    controller.abort(new Error('stopped'));
    await expect(importFile('shots/a.png', { signal: controller.signal })).rejects.toThrow(
      'stopped',
    );
  });
});
