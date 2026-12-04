import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { attachmentsLine, loadPromptAttachments } from '../attachments.helper.js';
import {
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
} from '../../attachments/attachment-files.constants.js';

/** `attachments/` with the given files, and a `secret.txt` beside it, outside. */
async function folder(files: Record<string, string | Buffer> = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'workbook-attachments-'));
  const dir = path.join(root, 'attachments');

  await mkdir(dir);
  await writeFile(path.join(root, 'secret.txt'), 'outside');

  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }

  return { root, dir };
}

const load = (dir: string, ...entries: { file: string; mediaType?: string; name?: string }[]) =>
  loadPromptAttachments({ dir, entries });

describe('loadPromptAttachments', () => {
  it('reads a file as an inline attachment named after it, typed by its extension', async () => {
    const { dir } = await folder({ 'notes.md': '# hi', 'img/shape.png': Buffer.from([1, 2, 3]) });
    const [notes, shape] = await load(dir, { file: 'notes.md' }, { file: 'img/shape.png' });

    expect(notes?.input).toEqual({
      mediaType: 'text/markdown',
      name: 'notes.md',
      data: Buffer.from('# hi').toString('base64'),
    });
    expect(shape?.label).toEqual({ mediaType: 'image/png', name: 'shape.png', bytes: 3 });
  });

  it('lets the entry name the media type and the name, for an extension the table lacks', async () => {
    const { dir } = await folder({ 'data.bin': 'abc' });

    await expect(load(dir, { file: 'data.bin' })).rejects.toThrow(/no media type for ".bin"/);

    const [loaded] = await load(dir, { file: 'data.bin', mediaType: 'text/plain', name: 'x.txt' });

    expect(loaded?.label).toEqual({ mediaType: 'text/plain', name: 'x.txt', bytes: 3 });
  });

  it('refuses a symlink that leaves the attachments folder, and a path that climbs out of it', async () => {
    const { root, dir } = await folder();

    await symlink(path.join(root, 'secret.txt'), path.join(dir, 'link.txt'));

    await expect(load(dir, { file: 'link.txt' })).rejects.toThrow(/outside workbook\/attachments/);
    await expect(load(dir, { file: '../secret.txt' })).rejects.toThrow(
      /outside workbook\/attachments/,
    );
  });

  it('refuses a missing file, a folder, an empty file and one over the limit, naming the file', async () => {
    const { dir } = await folder({
      'empty.txt': '',
      'big.txt': Buffer.alloc(MAX_ATTACHMENT_FILE_BYTES + 1),
      'sub/inner.txt': 'x',
    });

    await expect(load(dir, { file: 'gone.txt' })).rejects.toThrow(
      /Attachment "gone.txt": no such file/,
    );
    await expect(load(dir, { file: 'sub' })).rejects.toThrow(/Attachment "sub".*no media type/);
    await expect(load(dir, { file: 'sub', mediaType: 'text/plain' })).rejects.toThrow(
      /not a regular file/,
    );
    await expect(load(dir, { file: 'empty.txt' })).rejects.toThrow(/holds 0 bytes/);
    await expect(load(dir, { file: 'big.txt' })).rejects.toThrow(/Attachment "big.txt".*holds/);
  });

  it('refuses files that together hold more than one prompt may send', async () => {
    const half = Buffer.alloc(MAX_ATTACHMENT_FILE_BYTES);
    const { dir } = await folder({ 'a.txt': half, 'b.txt': half });

    expect(half.length * 2).toBeGreaterThan(MAX_ATTACHMENT_TOTAL_BYTES);
    await expect(load(dir, { file: 'a.txt' }, { file: 'b.txt' })).rejects.toThrow(/together/);
  });

  it('needs no folder when the prompt attaches nothing', async () => {
    await expect(load('/no/such/folder')).resolves.toEqual([]);
  });
});

describe('attachmentsLine', () => {
  it('shows name, type and size for each file and never its bytes', async () => {
    const { dir } = await folder({ 'a.txt': 'hello', 'b.csv': 'x,y\n1,2\n' });
    const loaded = await load(dir, { file: 'a.txt' }, { file: 'b.csv' });

    expect(attachmentsLine(loaded)).toBe(
      '→ attachments: a.txt (text/plain, 5 B), b.csv (text/csv, 8 B)',
    );
  });
});
