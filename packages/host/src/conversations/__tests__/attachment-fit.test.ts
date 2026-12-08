import { describe, expect, it } from 'vitest';
import { AttachmentFitters } from '@sheavly/core/attachment/attachment-fitters.service';
import type { AttachmentFitter } from '@sheavly/core/attachment/attachment.types';
import type { NativeLimits } from '@sheavly/core/provider/provider.types';
import type {
  AttachmentRef,
  InlineAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { until } from '@sheavly/testing/wait/until.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import { attachmentConversations } from '../../testing/attachment-conversations.fake.js';

const pixel = Buffer.from(PIXEL_PNG_BASE64, 'base64');
const never = new AbortController().signal;

/** The PNG pixel with its header saying it is `width` by `height`: all a size check reads. */
function pngOfSize(size: { width: number; height: number }): Uint8Array {
  const bytes = Uint8Array.from(pixel);
  const view = new DataView(bytes.buffer);

  view.setUint32(16, size.width);
  view.setUint32(20, size.height);

  return bytes;
}

/** The names of `tiles` pixels cut from an image called `base`, numbered from one. */
function tileNames(params: { base: string | undefined; tiles: number }): string[] {
  const base = params.base ?? 'image';

  return [...Array(params.tiles).keys()].map((index) => `${base}-${index + 1}.png`);
}

/** Fitters whose one fitter cuts a PNG into `tiles` pixels named after it. */
function tiling(tiles: number): AttachmentFitters {
  const fit: AttachmentFitter['fit'] = ({ file }) =>
    Promise.resolve({
      files: tileNames({ base: file.name, tiles }).map((name) => ({
        bytes: pixel,
        mediaType: 'image/png',
        name,
      })),
      account: `split into ${tiles} images`,
    });

  return new AttachmentFitters([{ name: 'fake.tiles', mediaTypes: ['image/png'], fit }]);
}

/** The files a started prompt holds, by what the answer names; fails the test for any other answer. */
function noticesOf(answer: { status: string; attachmentNotices?: NoticeOf[] }): NoticeOf[] {
  if (answer.status !== 'started') {
    throw new Error(`expected a started prompt, got ${answer.status}`);
  }

  return answer.attachmentNotices ?? [];
}

/** What a started prompt's answer says of one file. */
type NoticeOf = { attachment: AttachmentRef; name?: string | undefined };

const tallInline = (name = 'page.png'): InlineAttachment => ({
  mediaType: 'image/png',
  name,
  data: Buffer.from(pngOfSize({ width: 1_200, height: 9_000 })).toString('base64'),
});

describe('a prompt with an image past the limit of the model in use', () => {
  it('stores the tiles a fitter makes of it, in order, with what was done in their facts', async () => {
    const made = attachmentConversations({
      fitters: tiling(3),
      limits: () => ({ maxImageSide: 2_000 }),
    });
    const id = await made.conversations.start();
    const answer = await made.conversations.submit({
      id,
      prompt: { text: 'see', attachments: [tallInline()] },
    });
    const store = made.attachmentsOf(id)?.store;

    if (!store) {
      throw new Error('the conversation keeps no attachments');
    }

    const files = await Promise.all(
      noticesOf(answer).map(({ attachment }) => store.info(attachment)),
    );

    expect(files.map((file) => file.name)).toEqual([
      'page.png-1.png',
      'page.png-2.png',
      'page.png-3.png',
    ]);
    expect(files[0]?.facts).toMatchObject({ fitted: 'split into 3 images' });
  });

  it('is refused as before, naming the limit, when the run has no fitter', async () => {
    const made = attachmentConversations({ limits: () => ({ maxImageSide: 2_000 }) });
    const id = await made.conversations.start();

    await expect(
      made.conversations.submit({ id, prompt: { text: 'see', attachments: [tallInline()] } }),
    ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'invalid_attachment' });
  });

  it('is judged against the model in use at the call: a switch to a smaller limit applies', async () => {
    const limits: { current: NativeLimits | undefined } = { current: undefined };
    const made = attachmentConversations({ fitters: tiling(2), limits: () => limits.current });
    const id = await made.conversations.start();
    const medium: InlineAttachment = {
      mediaType: 'image/png',
      name: 'm.png',
      data: Buffer.from(pngOfSize({ width: 100, height: 5_000 })).toString('base64'),
    };
    const namesOf = (answer: Parameters<typeof noticesOf>[0]) =>
      noticesOf(answer).map(({ name }) => name);

    // No limit stated: the image is kept as it is, nothing is fitted.
    const first = await made.conversations.submit({
      id,
      prompt: { text: 'one', attachments: [medium] },
    });

    expect(namesOf(first)).toEqual(['m.png']);
    await until(() => made.conversations.get(id).conversation.state === 'idle');

    // The model now states a limit: the same image goes through the fitter.
    limits.current = { maxImageSide: 2_000 };

    const second = await made.conversations.submit({
      id,
      prompt: { text: 'two', attachments: [medium] },
    });

    expect(namesOf(second)).toEqual(['m.png-1.png', 'm.png-2.png']);
  });
});

describe('an upload of an image past the limit of the model in use', () => {
  it('stores what a fitter makes of it when that is one file', async () => {
    const made = attachmentConversations({
      fitters: tiling(1),
      limits: () => ({ maxImageSide: 2_000 }),
    });
    const id = await made.conversations.start();
    const stored = await made.conversations.uploadAttachment({
      id,
      file: { mediaType: 'image/png', name: 'page.png' },
      read: async () => pngOfSize({ width: 1_200, height: 9_000 }),
      signal: never,
    });

    expect(stored).toMatchObject({
      name: 'page.png-1.png',
      facts: { fitted: 'split into 1 images' },
    });
  });

  it('is refused, saying to send it in a prompt, when the fitter would cut it into several files', async () => {
    const made = attachmentConversations({
      fitters: tiling(3),
      limits: () => ({ maxImageSide: 2_000 }),
    });
    const id = await made.conversations.start();

    await expect(
      made.conversations.uploadAttachment({
        id,
        file: { mediaType: 'image/png', name: 'page.png' },
        read: async () => pngOfSize({ width: 1_200, height: 9_000 }),
        signal: never,
      }),
    ).rejects.toMatchObject({
      name: 'AttachmentError',
      reason: 'invalid_attachment',
      message: expect.stringContaining('Send it in a prompt') as string,
    });
  });

  it('is kept as it is when the model states no limit, or the image is within it', async () => {
    const made = attachmentConversations({ fitters: tiling(3) });
    const id = await made.conversations.start();
    const stored = await made.conversations.uploadAttachment({
      id,
      file: { mediaType: 'image/png', name: 'pixel.png' },
      read: async () => Uint8Array.from(pixel),
      signal: never,
    });

    expect(stored).toMatchObject({ name: 'pixel.png', facts: { width: 1 } });
  });
});
