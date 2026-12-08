import { describe, expect, it } from 'vitest';
import { pngFitter } from '../../testing/fitter.fake.js';
import { pngHeader } from '../../testing/images.fake.js';
import { AttachmentFitters } from '../attachment-fitters.service.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import { imageAttachmentType } from '../image-attachment.utils.js';
import { ingestAttachments } from '../ingest.helper.js';
import { MemoryAttachments } from '../memory-attachments.service.js';

const types = new AttachmentTypes([imageAttachmentType()]);
const tall = {
  mediaType: 'image/png',
  name: 'page.png',
  data: pngHeader({ width: 1_200, height: 9_000 }).toString('base64'),
};
const MAX_SIDE = 2_000;
const fit = (tiles: number) => ({
  fitters: new AttachmentFitters([pngFitter({ tiles, account: `split into ${tiles} images` })]),
  maxImageSide: MAX_SIDE,
});

describe('ingestAttachments with a fitter: an image past what the model takes', () => {
  it('is kept as the files the fitter made of it, each read by the image type', async () => {
    const store = new MemoryAttachments();
    const stored = await ingestAttachments({ types, store, inputs: [tall], fit: fit(3) });

    expect(stored).toHaveLength(3);
    expect(stored.map((file) => file.name)).toEqual([
      'page.png-1.png',
      'page.png-2.png',
      'page.png-3.png',
    ]);
    expect(stored[0]).toMatchObject({
      facts: { width: 1, height: 1, fitted: 'split into 3 images' },
    });
    expect(store.size).toBe(3);
  });

  it('keeps the other inputs in their place, one file each, with no account', async () => {
    const store = new MemoryAttachments();
    const small = {
      mediaType: 'image/png',
      name: 'dot.png',
      data: Buffer.from(pngHeader({ width: 1, height: 1 })).toString('base64'),
    };
    const stored = await ingestAttachments({ types, store, inputs: [small, tall], fit: fit(2) });

    expect(stored.map((file) => file.name)).toEqual([
      'dot.png',
      'page.png-1.png',
      'page.png-2.png',
    ]);
    expect(stored[0]?.facts).not.toHaveProperty('fitted');
  });

  it('is refused as before when there is no fit, or no fitter takes it', async () => {
    const store = new MemoryAttachments();
    const without = { fitters: new AttachmentFitters([]), maxImageSide: MAX_SIDE };

    await expect(ingestAttachments({ types, store, inputs: [tall] })).rejects.toMatchObject({
      reason: 'invalid_attachment',
    });
    await expect(
      ingestAttachments({ types, store, inputs: [tall], fit: without }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(store.size).toBe(0);
  });

  it('keeps nothing when a later input is refused: the tiles of the first are not left behind', async () => {
    const store = new MemoryAttachments();
    const bad = { mediaType: 'image/png', data: Buffer.from('not an image').toString('base64') };

    await expect(
      ingestAttachments({ types, store, inputs: [tall, bad], fit: fit(3) }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(store.size).toBe(0);
  });

  it('refuses a set that no message could hold, before anything is stored', async () => {
    const store = new MemoryAttachments();
    const inputs = Array.from({ length: 4 }, () => tall);

    // Four images of eight tiles are 32 files, more than the 20 a message holds.
    await expect(ingestAttachments({ types, store, inputs, fit: fit(8) })).rejects.toMatchObject({
      reason: 'invalid_attachment',
      message: expect.stringContaining('more than a message may hold') as string,
    });
    expect(store.size).toBe(0);
  });

  it('counts the files a message already names by reference toward what it may hold', async () => {
    const store = new MemoryAttachments();
    const small = {
      mediaType: 'image/png',
      data: pngHeader({ width: 1, height: 1 }).toString('base64'),
    };
    const held = await ingestAttachments({
      types,
      store,
      inputs: Array.from({ length: 19 }, () => small),
    });
    const references = held.map(({ attachment }) => ({ attachment }));

    // Nineteen references and one image that becomes three files are 22 files.
    await expect(
      ingestAttachments({ types, store, inputs: [...references, tall], fit: fit(3) }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(store.size).toBe(19);
  });

  it('keeps as many files as a message may hold', async () => {
    const store = new MemoryAttachments();
    const inputs = Array.from({ length: 5 }, () => tall);
    const stored = await ingestAttachments({ types, store, inputs, fit: fit(4) });

    expect(stored).toHaveLength(20);
  });

  it('does not count what a message holds when there is no fit: the caller bounds its inputs', async () => {
    const store = new MemoryAttachments();
    const small = {
      mediaType: 'image/png',
      data: pngHeader({ width: 1, height: 1 }).toString('base64'),
    };
    const stored = await ingestAttachments({
      types,
      store,
      inputs: Array.from({ length: 21 }, () => small),
    });

    expect(stored).toHaveLength(21);
  });

  it('keeps nothing when the quota runs out between the tiles', async () => {
    const store = new MemoryAttachments(2);

    await expect(
      ingestAttachments({ types, store, inputs: [tall], fit: fit(3) }),
    ).rejects.toMatchObject({ reason: 'quota_exceeded' });
    expect(store.size).toBe(0);
  });
});
