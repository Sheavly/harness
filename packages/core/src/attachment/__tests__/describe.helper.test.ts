import { describe, expect, it } from 'vitest';
import { AttachmentError } from '../../errors/attachment.errors.js';
import { describeAttachment } from '../describe.helper.js';
import { MemoryAttachments } from '../memory-attachments.service.js';
import type { AttachmentStore } from '../attachment.types.js';

const signal = () => new AbortController().signal;

/** `store` with its `info` answering as `info` says, the rest as it is. */
function withInfo(params: {
  store: AttachmentStore;
  info: AttachmentStore['info'];
}): AttachmentStore {
  const { store, info } = params;

  return {
    put: (put) => store.put(put),
    info,
    read: (ref) => store.read(ref),
    delete: (ref) => store.delete(ref),
  };
}

async function withFile() {
  const store = new MemoryAttachments();
  const file = await store.put({
    bytes: Buffer.from('hello'),
    mediaType: 'text/plain',
    name: 'a.txt',
  });

  return { store, file };
}

describe('describeAttachment', () => {
  it('gives the store’s record of a file, and no bytes', async () => {
    const { store, file } = await withFile();
    const answer = await describeAttachment({
      store,
      attachment: file.attachment,
      signal: signal(),
    });

    expect(answer).toEqual({ status: 'found', attachment: file });
    expect(JSON.stringify(answer)).not.toContain('hello');
  });

  it.each([
    ['a malformed reference', 'nope'],
    ['an unknown reference', '00000000-0000-4000-8000-0000000000aa'],
  ])('answers not_found for %s', async (_, attachment) => {
    const { store } = await withFile();

    expect(await describeAttachment({ store, attachment, signal: signal() })).toEqual({
      status: 'not_found',
    });
  });

  it('answers not_found for a reference of another conversation’s store', async () => {
    const { store } = await withFile();
    const foreign = await new MemoryAttachments().put({
      bytes: Buffer.from('secret'),
      mediaType: 'text/plain',
    });

    expect(
      await describeAttachment({ store, attachment: foreign.attachment, signal: signal() }),
    ).toEqual({ status: 'not_found' });
  });

  it('answers unavailable for a store that fails or answers with another record', async () => {
    const { store, file } = await withFile();
    const failing = withInfo({
      store,
      info: () => Promise.reject(new AttachmentError({ reason: 'unavailable', message: 'down' })),
    });
    // A last digit that differs from the real one, whatever it is: the reference is random.
    const other = file.attachment.replace(/.$/, (digit) => (digit === 'f' ? '0' : 'f'));
    const wrong = withInfo({
      store,
      info: () => Promise.resolve({ ...file, attachment: other as never }),
    });

    for (const broken of [failing, wrong]) {
      expect(
        await describeAttachment({ store: broken, attachment: file.attachment, signal: signal() }),
      ).toEqual({
        status: 'unavailable',
      });
    }
  });

  it('rejects with the abort reason when the caller stops, and does not call that an answer', async () => {
    const { store, file } = await withFile();
    const controller = new AbortController();

    controller.abort(new Error('stopped'));

    await expect(
      describeAttachment({ store, attachment: file.attachment, signal: controller.signal }),
    ).rejects.toThrow('stopped');
  });

  it('answers unavailable when the store takes longer than the deadline', async () => {
    const { store, file } = await withFile();
    const slow = withInfo({ store, info: () => new Promise(() => undefined) });

    expect(
      await describeAttachment({
        store: slow,
        attachment: file.attachment,
        signal: signal(),
        timeoutMs: 20,
      }),
    ).toEqual({ status: 'unavailable' });
  });
});
