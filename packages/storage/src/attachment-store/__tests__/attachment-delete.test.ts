import { mkdir, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { failureOf } from '@sheavly/testing/store/attachment-contract.fake';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileAttachmentStore } from '../attachment-store.service.js';
import type { AttachmentLimits } from '../attachment-store.types.js';

const temp = useTempFolder('file-attachments-delete-');
const folder = () => path.join(temp.path(), 'attachments');

function store(limits: Partial<AttachmentLimits> = {}) {
  return new FileAttachmentStore({ folder: folder(), limits });
}

/** Replaces `file` with a link to a file of its own outside the store's folder; returns that file. */
async function linkInstead(file: string): Promise<string> {
  const outside = path.join(temp.path(), `outside-${path.extname(file)}`);

  await writeFile(outside, FILE.bytes);
  await rm(file);
  await symlink(outside, file);

  return outside;
}

const posix = process.platform !== 'win32';
const FILE = { bytes: Uint8Array.of(1, 2, 3, 4, 5), mediaType: 'image/png', name: 'a.png' };
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

const bytesFile = (stored: StoredAttachment) => path.join(folder(), `${stored.attachment}.bin`);
const recordFile = (stored: StoredAttachment) => path.join(folder(), `${stored.attachment}.json`);

describe('FileAttachmentStore delete', () => {
  it('removes the record and the bytes, and leaves the other files', async () => {
    const attachments = store();
    const gone = await attachments.put(FILE);
    const kept = await attachments.put(FILE);

    await attachments.delete(gone.attachment);

    expect((await readdir(folder())).sort()).toEqual(
      [`${kept.attachment}.bin`, `${kept.attachment}.json`].sort(),
    );
  });

  it('counts the room again after the delete, and after a reopen', async () => {
    const attachments = store({ maxFiles: 2, maxBytes: 10 });
    const first = await attachments.put(FILE);

    await attachments.put(FILE);
    expect((await failureOf(attachments.put(FILE))).reason).toBe('quota_exceeded');
    await attachments.delete(first.attachment);
    await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 5 });
    expect((await failureOf(attachments.put(FILE))).reason).toBe('quota_exceeded');

    // A store that measures the disk gets the same count.
    expect((await failureOf(store({ maxFiles: 2 }).put(FILE))).reason).toBe('quota_exceeded');
  });

  it('runs after a put already queued, and before one queued behind it', async () => {
    const attachments = store({ maxFiles: 1 });
    const first = await attachments.put(FILE);
    const [refused, removed, second] = await Promise.allSettled([
      attachments.put(FILE),
      attachments.delete(first.attachment),
      attachments.put(FILE),
    ]);

    expect(refused.status).toBe('rejected');
    expect(removed.status).toBe('fulfilled');
    expect(second.status).toBe('fulfilled');
    expect(await readdir(folder())).toHaveLength(2);
  });

  it('resolves for a conversation whose folder was never made', async () => {
    const attachments = new FileAttachmentStore({ folder: path.join(temp.path(), 'none', 'a') });

    await expect(
      attachments.delete(attachmentRefSchema.parse(crypto.randomUUID())),
    ).resolves.toBeUndefined();
  });

  it('removes a damaged record or a record with no bytes, and measures the folder again', async () => {
    const damages = [
      (stored: StoredAttachment) => writeFile(recordFile(stored), 'not json'),
      (stored: StoredAttachment) => rm(bytesFile(stored)),
    ];

    for (const damage of damages) {
      await rm(folder(), { recursive: true, force: true });

      const attachments = store({ maxFiles: 1 });
      const stored = await attachments.put(FILE);

      await damage(stored);
      await attachments.delete(stored.attachment);

      expect(await readdir(folder())).toEqual([]);
      await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 5 });
    }
  });

  it('leaves bytes with no record (a delete that stopped partway) to the first-use cleanup', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);

    await rm(recordFile(stored));
    await expect(attachments.delete(stored.attachment)).resolves.toBeUndefined();

    const thenSeconds = (now() - TWO_HOURS_MS) / 1000;

    await utimes(bytesFile(stored), thenSeconds, thenSeconds);
    await store().put(FILE);

    await expect(stat(bytesFile(stored))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe.skipIf(!posix)('FileAttachmentStore delete and links', () => {
  it('removes nothing, and is unavailable, when the bytes are a link', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);
    const outside = await linkInstead(bytesFile(stored));
    const failure = await failureOf(attachments.delete(stored.attachment));

    expect(failure.reason).toBe('unavailable');
    expect(failure.message).not.toMatch(/[\\/]/);
    await expect(stat(recordFile(stored))).resolves.toBeDefined();
    await expect(stat(outside)).resolves.toBeDefined();
  });

  it('removes nothing, and is unavailable, when the record is a link or a folder', async () => {
    const attachments = store();
    const linked = await attachments.put(FILE);
    const folded = await attachments.put(FILE);
    const outside = await linkInstead(recordFile(linked));

    await rm(recordFile(folded));
    await mkdir(recordFile(folded));

    for (const stored of [linked, folded]) {
      expect((await failureOf(attachments.delete(stored.attachment))).reason).toBe('unavailable');
      await expect(stat(bytesFile(stored))).resolves.toBeDefined();
    }

    await expect(stat(outside)).resolves.toBeDefined();
  });

  it('does not delete through a folder that is a link', async () => {
    const elsewhere = path.join(temp.path(), 'elsewhere');
    const stored = await store().put(FILE);

    await rm(folder(), { recursive: true });
    await mkdir(elsewhere);
    await writeFile(path.join(elsewhere, `${stored.attachment}.json`), '{}');
    await symlink(elsewhere, folder());

    expect((await failureOf(store().delete(stored.attachment))).reason).toBe('unavailable');
    expect(await readdir(elsewhere)).toHaveLength(1);
  });
});
