import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { activateAgents, startedWithFiles } from '../../testing/agents-run.fake.js';

// A 1x1 PNG: the store's own checks accept it, so the file is a real one.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** A run over a store holding one image, and the reference of a file in another conversation's store. */
async function withImage() {
  const store = new MemoryAttachments();
  const types = new AttachmentTypes([imageAttachmentType()]);
  const file = await store.put({ bytes: PNG, mediaType: 'image/png', name: 'shot.png' });
  const foreign = await new MemoryAttachments().put({ bytes: PNG, mediaType: 'image/png' });
  const run = await activateAgents({ attachmentAccess: { store, types: () => types } });

  return { run, file, foreign };
}

describe('the agents extension and files of the conversation', () => {
  it('hands the sub-agent the file named, as the conversation’s store records it', async () => {
    const { run, file } = await withImage();
    const { result, first } = await startedWithFiles({ run, attachments: [file.attachment] });

    expect(result.isError).toBe(false);
    expect(first).toMatchObject({
      role: 'user',
      content: 'Look at the files.',
      attachments: [file],
    });
  });

  it('refuses the reference of another conversation’s file as it refuses an unknown one', async () => {
    const { run, foreign } = await withImage();
    const { result, first } = await startedWithFiles({ run, attachments: [foreign.attachment] });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('not a file of this conversation');
    expect(first).toBeUndefined();
  });

  it('says an app that keeps no attachments has nothing to hand over, and starts nothing', async () => {
    const run = await activateAgents({});
    const { result, first } = await startedWithFiles({
      run,
      attachments: ['00000000-0000-4000-8000-0000000000a1'],
    });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('keeps no attachments');
    expect(first).toBeUndefined();
  });

  it('still starts a sub-agent that names no files when the app keeps none', async () => {
    const run = await activateAgents({});
    const { result, first } = await startedWithFiles({ run, attachments: [] });

    expect(result.isError).toBe(false);
    expect(first).not.toHaveProperty('attachments');
  });
});
