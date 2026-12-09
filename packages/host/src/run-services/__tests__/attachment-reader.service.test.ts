import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { ATTACHMENTS } from '@sheavly/extension/run-services/run-services.utils';
import { scopeRun } from '../../testing/scope-run.fake.js';

const textType: AttachmentType = {
  name: 'scope.text',
  mediaTypes: ['text/plain'],
  inspect: () => ({}),
  toText: (file) => Promise.resolve(Buffer.from(file.bytes).toString('utf8')),
};
const signal = () => new AbortController().signal;
const reads = { name: 'reads', requires: [ATTACHMENTS.name], grants: ['attachment:read'] };

/** A run over one conversation's store, with a file in it. */
async function withFile(extensions = [reads]) {
  const store = new MemoryAttachments();
  const types = new AttachmentTypes([imageAttachmentType(), textType]);
  const file = await store.put({ bytes: Buffer.from('hello scope'), mediaType: 'text/plain' });
  const run = scopeRun({ attachmentAccess: { store, types: () => types } });
  const { deactivate } = await run.activate(extensions);

  return { run, file, deactivate };
}

describe('the attachments service', () => {
  it('reads text of the conversation’s file and says which media types the run takes', async () => {
    const { run, file } = await withFile();
    const attachments = run.servicesOf('reads').get(ATTACHMENTS);
    const answer = await attachments.readText({
      attachment: file.attachment,
      offset: 0,
      length: 100,
      signal: signal(),
    });

    expect(answer.status).toBe('text');
    expect(answer.status === 'text' && answer.text).toContain('hello scope');
    expect(attachments.takes('text/plain')).toBe(true);
    expect(attachments.takes('application/pdf')).toBe(false);
  });

  it('answers not_found for the reference of another conversation’s store', async () => {
    const { run } = await withFile();
    const foreign = await new MemoryAttachments().put({
      bytes: Buffer.from('secret'),
      mediaType: 'text/plain',
    });
    const answer = await run
      .servicesOf('reads')
      .get(ATTACHMENTS)
      .readText({ attachment: foreign.attachment, offset: 0, length: 100, signal: signal() });

    expect(answer).toEqual({ status: 'not_found' });
  });

  it('describes the conversation’s file by its record, without its bytes', async () => {
    const { run, file } = await withFile();
    const described = await run
      .servicesOf('reads')
      .get(ATTACHMENTS)
      .describe({ attachment: file.attachment, signal: signal() });

    expect(described).toEqual({ status: 'found', attachment: file });
    expect(JSON.stringify(described)).not.toContain('hello scope');
  });

  it('describes a reference of another conversation, or no reference at all, as not_found', async () => {
    const { run } = await withFile();
    const foreign = await new MemoryAttachments().put({
      bytes: Buffer.from('secret'),
      mediaType: 'text/plain',
    });
    const attachments = run.servicesOf('reads').get(ATTACHMENTS);

    expect(
      await attachments.describe({ attachment: foreign.attachment, signal: signal() }),
    ).toEqual({ status: 'not_found' });
    expect(await attachments.describe({ attachment: 'not a reference', signal: signal() })).toEqual(
      {
        status: 'not_found',
      },
    );
  });

  it('offers no bytes or store, and is frozen', async () => {
    const { run } = await withFile();
    const attachments = run.servicesOf('reads').get(ATTACHMENTS);

    expect(Object.keys(attachments).sort()).toEqual(['describe', 'readText', 'takes']);
    expect(Object.isFrozen(attachments)).toBe(true);
  });

  it('refuses both methods without attachment:read, naming the extension and the grant', async () => {
    const { run, file } = await withFile([{ ...reads, name: 'none', grants: [] }]);
    const attachments = run.servicesOf('none').get(ATTACHMENTS);
    const attempt = () =>
      attachments.readText({ attachment: file.attachment, offset: 0, length: 1, signal: signal() });

    await expect(attempt()).rejects.toThrow(ExtensionUndeclaredError);
    await expect(attempt()).rejects.toThrow(/none.*attachment:read/s);
    expect(() => attachments.takes('text/plain')).toThrow(/none.*attachment:read/s);
    await expect(
      attachments.describe({ attachment: file.attachment, signal: signal() }),
    ).rejects.toThrow(/none.*attachment:read/s);
  });

  it('is not provided when the app gives no access, so find returns undefined', async () => {
    const run = scopeRun();

    await run.activate([{ name: 'reads', requires: [], optional: [ATTACHMENTS.name], grants: [] }]);

    expect(run.servicesOf('reads').find(ATTACHMENTS)).toBeUndefined();
  });

  it('rejects after the host stops the extension', async () => {
    const { run, file, deactivate } = await withFile();
    const attachments = run.servicesOf('reads').get(ATTACHMENTS);

    await deactivate();

    await expect(
      attachments.readText({ attachment: file.attachment, offset: 0, length: 1, signal: signal() }),
    ).rejects.toThrow(ScopeDeactivatedError);
  });
});
