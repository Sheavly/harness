import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentRefusedError } from '@sheavly/client/errors/attachment-refused.errors';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from '@sheavly/protocol/attachment/attachment.constants';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { UploadCancelledError } from '../../errors/upload.errors.js';
import { MAX_ATTACHMENT_FILE_BYTES } from '../attachment-files.constants.js';
import { StagedAttachments } from '../staged-attachments.service.js';

const folders = useTempFolders({ prefix: 'staged-upload-', names: ['work'] });
const MB = 1024 * 1024;
const BIG = Uint8Array.from({ length: 5 * MB }, (_, index) => index % 251);

/** The record the backend keeps for an upload, as it answers one. */
function recordFor(params: { name: string; bytes: number }): StoredAttachment {
  return {
    attachment: attachmentRefSchema.parse(crypto.randomUUID()),
    mediaType: 'image/png',
    name: params.name,
    bytes: params.bytes,
  };
}

/** An upload that keeps what it is given, and the calls it was given. */
function acceptingUpload() {
  return vi.fn((file: { bytes: Uint8Array; mediaType: string; name?: string }) =>
    Promise.resolve(recordFor({ name: file.name ?? 'x', bytes: file.bytes.byteLength })),
  );
}

const image = (name: string, bytes = BIG) => ({ name, mediaType: 'image/png', bytes });

describe('StagedAttachments, an uploaded file', () => {
  it('is uploaded as it is and staged as a reference, which the next message names', async () => {
    const staged = new StagedAttachments();
    const upload = acceptingUpload();
    const outcome = await staged.stageUpload({ ...image('clipboard.png'), upload });

    const [sent] = upload.mock.calls[0] ?? [];

    // The very bytes it was given, compared by identity: a deep comparison of 5 MB is slow.
    expect(sent?.bytes).toBe(BIG);
    expect(sent).toMatchObject({ mediaType: 'image/png', name: 'clipboard.png' });
    expect(outcome).toMatchObject({
      kind: 'staged',
      file: { label: { name: 'clipboard.png', mediaType: 'image/png', bytes: 5 * MB } },
    });
    expect(staged.inputs).toEqual([{ attachment: expect.any(String) as string }]);
    expect(JSON.stringify(staged.inputs)).not.toContain('data');
  });

  it('may be far larger than a file sent inline, and takes nothing from what inline files may hold', async () => {
    const staged = new StagedAttachments();

    expect(BIG.byteLength).toBeGreaterThan(MAX_ATTACHMENT_FILE_BYTES);

    await staged.stageUpload({ ...image('shot.png'), upload: acceptingUpload() });
    await writeFile(path.join(folders.work, 'notes.txt'), Buffer.alloc(2 * MB));

    const [inline] = await staged.stage({ cwd: folders.work, paths: ['notes.txt'] });

    expect(inline?.kind).toBe('staged');
    expect(staged.files.map(({ label }) => label.name)).toEqual(['shot.png', 'notes.txt']);
  });

  it('counts towards the files of a message and the names already staged, before anything is sent', async () => {
    const staged = new StagedAttachments();
    const upload = acceptingUpload();

    await staged.stageUpload({ ...image('same.png'), upload });

    const sameName = await staged.stageUpload({ ...image('same.png'), upload });

    expect(sameName).toMatchObject({
      kind: 'refused',
      reason: 'a file with that name is already staged; /detach it first',
    });

    for (let n = 0; n < MAX_ATTACHMENTS_PER_MESSAGE - 1; n += 1) {
      await staged.stageUpload({ ...image(`f${String(n)}.png`), upload });
    }

    const tooMany = await staged.stageUpload({ ...image('one-more.png'), upload });

    expect(tooMany).toMatchObject({ kind: 'refused' });
    expect(tooMany.kind === 'refused' && tooMany.reason).toContain('at most 20 files');
    // The refused ones were never uploaded: the check comes first.
    expect(upload).toHaveBeenCalledTimes(MAX_ATTACHMENTS_PER_MESSAGE);
  });

  it('refuses bytes the server would refuse, by their size, without sending any of them', async () => {
    const upload = acceptingUpload();
    const staged = new StagedAttachments();
    const huge = await staged.stageUpload({
      ...image('huge.png', new Uint8Array(MAX_ATTACHMENT_BYTES + 1)),
      upload,
    });
    const empty = await staged.stageUpload({ ...image('empty.png', new Uint8Array()), upload });

    expect(huge).toMatchObject({
      kind: 'refused',
      reason: `holds ${String(MAX_ATTACHMENT_BYTES + 1)} bytes; a file must hold 1 to ${String(MAX_ATTACHMENT_BYTES)}`,
    });
    expect(empty).toMatchObject({
      kind: 'refused',
      reason: expect.stringContaining('holds 0 bytes') as string,
    });
    expect(upload).not.toHaveBeenCalled();
    expect(staged.files).toEqual([]);
  });

  it('takes bytes of exactly what the server takes', async () => {
    const upload = acceptingUpload();
    const outcome = await new StagedAttachments().stageUpload({
      ...image('limit.png', new Uint8Array(MAX_ATTACHMENT_BYTES)),
      upload,
    });

    expect(outcome.kind).toBe('staged');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('says a cancelled upload as the reason, and stages nothing', async () => {
    const staged = new StagedAttachments();
    const outcome = await staged.stageUpload({
      ...image('stopped.png'),
      upload: () => Promise.reject(new UploadCancelledError()),
    });

    expect(outcome).toEqual({
      kind: 'refused',
      path: 'stopped.png',
      reason: 'the upload was cancelled',
    });
    expect(staged.files).toEqual([]);
  });

  it('refuses a name that is not a name without uploading it', async () => {
    const upload = acceptingUpload();
    const outcome = await new StagedAttachments().stageUpload({
      ...image('a/b.png'),
      upload,
    });

    expect(outcome).toMatchObject({
      kind: 'refused',
      reason: 'its name is not a valid attachment name',
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it('says what the backend refuses it for, and stages nothing', async () => {
    const staged = new StagedAttachments();
    const upload = vi.fn(() =>
      Promise.reject(
        new AttachmentRefusedError({
          status: 413,
          reason: 'payload_too_large',
          message: 'The file is larger than the 32 MiB the server reads',
        }),
      ),
    );
    const outcome = await staged.stageUpload({ ...image('huge.png'), upload });

    expect(outcome).toEqual({
      kind: 'refused',
      path: 'huge.png',
      reason: 'The file is larger than the 32 MiB the server reads',
    });
    expect(staged.files).toEqual([]);
  });

  it('is not a refusal when the connection fails: that is the chat’s to show', async () => {
    const staged = new StagedAttachments();
    const upload = vi.fn(() => Promise.reject(new TypeError('fetch failed')));

    await expect(staged.stageUpload({ ...image('a.png'), upload })).rejects.toThrow('fetch failed');
    expect(staged.files).toEqual([]);
  });

  it('stages one of two uploads of one name at once, and says the other lost', async () => {
    const staged = new StagedAttachments();
    const upload = acceptingUpload();
    const outcomes = await Promise.all([
      staged.stageUpload({ ...image('same.png'), upload }),
      staged.stageUpload({ ...image('same.png'), upload }),
    ]);

    expect(outcomes.map(({ kind }) => kind).toSorted()).toEqual(['refused', 'staged']);
    expect(staged.files).toHaveLength(1);
  });

  it('is taken off by name like any staged file, and only the reference leaves the stage', async () => {
    const staged = new StagedAttachments();

    await staged.stageUpload({ ...image('gone.png'), upload: acceptingUpload() });

    expect(staged.detach('gone.png')).toEqual(['gone.png']);
    expect(staged.inputs).toEqual([]);
  });
});

describe('StagedAttachments, a file on disk with an upload to send it by', () => {
  /** A file in the work folder holding `size` bytes of PNG-looking data. */
  async function fileOf(params: { name: string; size: number }) {
    await writeFile(path.join(folders.work, params.name), Buffer.alloc(params.size, 7));
  }

  const stage = (params: {
    staged: StagedAttachments;
    name: string;
    upload?: ReturnType<typeof acceptingUpload>;
  }) =>
    params.staged.stage({
      cwd: folders.work,
      paths: [params.name],
      ...(params.upload && { upload: params.upload }),
    });

  it('sends a file over what the prompt’s body takes by upload, and a smaller one inline', async () => {
    const staged = new StagedAttachments();
    const upload = acceptingUpload();

    await fileOf({ name: 'big.png', size: MAX_ATTACHMENT_FILE_BYTES + 1 });
    await fileOf({ name: 'small.png', size: 1_000 });

    const [big] = await stage({ staged, name: 'big.png', upload });
    const [small] = await stage({ staged, name: 'small.png', upload });

    expect([big?.kind, small?.kind]).toEqual(['staged', 'staged']);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0]).toMatchObject({ name: 'big.png', mediaType: 'image/png' });
    expect(staged.inputs).toEqual([
      { attachment: expect.any(String) as string },
      expect.objectContaining({ data: expect.any(String) as string, name: 'small.png' }),
    ]);
  });

  it('refuses the same file without an upload, as it always did, naming the inline limit', async () => {
    const staged = new StagedAttachments();

    await fileOf({ name: 'big.png', size: MAX_ATTACHMENT_FILE_BYTES + 1 });

    const [outcome] = await stage({ staged, name: 'big.png' });

    expect(outcome).toMatchObject({
      kind: 'refused',
      reason: expect.stringContaining(String(MAX_ATTACHMENT_FILE_BYTES)) as string,
    });
  });

  it('refuses a file over what the server accepts without reading it all or uploading it', async () => {
    const staged = new StagedAttachments();
    const upload = acceptingUpload();

    await fileOf({ name: 'huge.png', size: MAX_ATTACHMENT_BYTES + 1 });

    const [outcome] = await stage({ staged, name: 'huge.png', upload });

    expect(outcome).toMatchObject({
      kind: 'refused',
      path: 'huge.png',
      reason: expect.stringContaining(String(MAX_ATTACHMENT_BYTES)) as string,
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it('says a refusal of the upload against the path as typed', async () => {
    const staged = new StagedAttachments();
    const upload = vi.fn(() =>
      Promise.reject(
        new AttachmentRefusedError({
          status: 422,
          reason: 'invalid_attachment',
          message: 'The bytes are not a PNG',
        }),
      ),
    );

    await fileOf({ name: 'fake.png', size: MAX_ATTACHMENT_FILE_BYTES + 1 });

    const [outcome] = await staged.stage({ cwd: folders.work, paths: ['fake.png'], upload });

    expect(outcome).toEqual({
      kind: 'refused',
      path: 'fake.png',
      reason: 'The bytes are not a PNG',
    });
    expect(staged.files).toEqual([]);
  });
});
