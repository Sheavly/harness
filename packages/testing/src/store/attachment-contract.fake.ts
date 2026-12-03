import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';

/** What a store under test is held to; a store with no room for more than this is refused. */
type AttachmentContractLimits = { maxFiles?: number; maxBytes?: number };

const FILE = {
  bytes: Uint8Array.from([137, 80, 78, 71, 1, 2, 3, 4]),
  mediaType: 'image/png',
  name: 'photo.png',
  facts: { width: 2, height: 3 },
};

/** A reference as a caller could forge it: whatever text, typed as a reference, checked by nothing. */
const forged = (text: string): AttachmentRef => z.string().brand<'AttachmentRef'>().parse(text);

/** Test-only: the `AttachmentError` that `work` rejects with; fails the test if it does anything else. */
export async function failureOf(work: Promise<unknown>): Promise<AttachmentError> {
  const failure = await work.then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  expect(failure).toBeInstanceOf(AttachmentError);

  return failure as AttachmentError;
}

/**
 * Test-only: what every `AttachmentStore` does. `make` returns an empty store for one
 * conversation, a new and separate one on every call (a second call is another conversation),
 * held to `limits` when given (it may be async: a file store needs its conversation's folder
 * made first). `retire` ends a store as deleting its conversation does. The store keeps what it is
 * given, refuses what it could not read back, refuses what is not its own, holds a quota that a
 * burst of puts cannot pass, hands out copies of its bytes, and never puts a path in a message.
 */
export function describeAttachmentStore<TStore extends AttachmentStore>(params: {
  name: string;
  make: (limits?: AttachmentContractLimits) => TStore | Promise<TStore>;
  retire: (store: TStore) => Promise<void> | void;
}) {
  const { name, make, retire } = params;

  describe(`${name} as an AttachmentStore`, () => {
    it('keeps a file with its name and facts, and reads it back whole', async () => {
      const store = await make();
      const stored = await store.put(FILE);

      expect(stored).toMatchObject({
        mediaType: 'image/png',
        name: 'photo.png',
        facts: { width: 2, height: 3 },
        bytes: FILE.bytes.byteLength,
      });
      expect(attachmentRefSchema.safeParse(stored.attachment).success).toBe(true);
      expect(await store.info(stored.attachment)).toEqual(stored);

      const read = await store.read(stored.attachment);

      expect(read.attachment).toEqual(stored);
      expect([...read.bytes]).toEqual([...FILE.bytes]);
    });

    it('keeps a file with no name and no facts as it is, and gives every file its own reference', async () => {
      const store = await make();
      const first = await store.put({ bytes: FILE.bytes, mediaType: 'text/plain' });
      const second = await store.put({ bytes: FILE.bytes, mediaType: 'text/plain' });

      expect(first).not.toHaveProperty('name');
      expect(first).not.toHaveProperty('facts');
      expect(first.attachment).not.toBe(second.attachment);
    });

    it('answers not_found for a reference it never made, and for text that is no reference', async () => {
      const store = await make();
      const unknown = attachmentRefSchema.parse(crypto.randomUUID());
      const malformed = [
        '',
        'x',
        '../../etc/passwd',
        '..\\..\\windows',
        `${unknown}/../${unknown}`,
        unknown.toUpperCase(),
        `${unknown}.json`,
        'a/b',
      ];

      for (const ref of [unknown, ...malformed.map(forged)]) {
        // Asked one after the other: a rejection nobody awaits yet is an unhandled one.
        for (const ask of [() => store.info(ref), () => store.read(ref)]) {
          const failure = await failureOf(ask());

          expect(failure.reason).toBe('not_found');
          expect(failure.message).not.toMatch(/[\\/]/);
        }
      }
    });

    it('answers not_found in another conversation for a reference made in this one', async () => {
      const mine = await make();
      const theirs = await make();
      const stored = await mine.put(FILE);

      expect((await failureOf(theirs.info(stored.attachment))).reason).toBe('not_found');
      expect((await failureOf(theirs.read(stored.attachment))).reason).toBe('not_found');
      expect((await mine.info(stored.attachment)).attachment).toBe(stored.attachment);
    });

    it('refuses a put past the most files with quota_exceeded, and keeps what it holds', async () => {
      const store = await make({ maxFiles: 2 });
      const first = await store.put(FILE);

      await store.put(FILE);

      const failure = await failureOf(store.put(FILE));

      expect(failure.reason).toBe('quota_exceeded');
      expect(failure.message.length).toBeGreaterThan(20);
      expect([...(await store.read(first.attachment)).bytes]).toEqual([...FILE.bytes]);
    });

    it('refuses a put past the most bytes, and takes a smaller file that still fits', async () => {
      const store = await make({ maxBytes: 10 });

      await store.put({ bytes: new Uint8Array(6).fill(1), mediaType: 'text/plain' });

      const refused = await failureOf(
        store.put({ bytes: new Uint8Array(6).fill(2), mediaType: 'text/plain' }),
      );

      expect(refused.reason).toBe('quota_exceeded');
      expect(refused.message).not.toMatch(/[\\/]/);
      await expect(
        store.put({ bytes: new Uint8Array(4).fill(3), mediaType: 'text/plain' }),
      ).resolves.toMatchObject({ bytes: 4 });
    });

    it('lets a burst of puts take exactly the room there is, and loses none of them', async () => {
      const store = await make({ maxFiles: 5 });
      const results = await Promise.allSettled(
        Array.from({ length: 20 }, (_, index) =>
          store.put({ bytes: Uint8Array.of(index + 1), mediaType: 'text/plain' }),
        ),
      );
      const kept = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      const refused = results.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      );

      expect(kept).toHaveLength(5);
      expect(refused).toHaveLength(15);
      expect(refused.every((reason) => reason instanceof AttachmentError)).toBe(true);
      expect(
        refused.every((reason) => (reason as AttachmentError).reason === 'quota_exceeded'),
      ).toBe(true);

      for (const stored of kept) {
        expect((await store.read(stored.attachment)).attachment).toEqual(stored);
      }
    });

    it('refuses what its record could not hold with invalid_attachment, and keeps nothing for it', async () => {
      const store = await make({ maxFiles: 1 });
      const one = Uint8Array.of(1);
      const refused = [
        { bytes: new Uint8Array(0), mediaType: 'text/plain' },
        { bytes: one, mediaType: 'not a media type' },
        { bytes: one, mediaType: 'text/plain', name: '../escape' },
        { bytes: one, mediaType: 'text/plain', name: '' },
        { bytes: one, mediaType: 'text/plain', facts: { note: 'x'.repeat(201) } },
        { bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1), mediaType: 'text/plain' },
      ];

      for (const bad of refused) {
        expect((await failureOf(store.put(bad))).reason).toBe('invalid_attachment');
      }

      // None of them took the one file this conversation may keep.
      await expect(store.put({ bytes: one, mediaType: 'text/plain' })).resolves.toMatchObject({
        bytes: 1,
      });
    });

    it('reads back a copy: changing the bytes read, or the bytes put, changes nothing stored', async () => {
      const store = await make();
      const given = Uint8Array.from(FILE.bytes);
      const stored = await store.put({ bytes: given, mediaType: 'image/png' });

      given.fill(0);

      const first = await store.read(stored.attachment);

      expect([...first.bytes]).toEqual([...FILE.bytes]);
      first.bytes.fill(9);
      expect([...(await store.read(stored.attachment)).bytes]).toEqual([...FILE.bytes]);
    });

    it('after the conversation is deleted refuses a put as unavailable, with no path, and finds nothing', async () => {
      const store = await make();
      const stored = await store.put(FILE);

      await retire(store);

      const refused = await failureOf(store.put(FILE));

      expect(refused.reason).toBe('unavailable');
      expect(refused.message).not.toMatch(/[\\/]/);
      expect((await failureOf(store.info(stored.attachment))).reason).toBe('not_found');
      expect((await failureOf(store.read(stored.attachment))).reason).toBe('not_found');
    });

    it('deletes a file: it is then not_found, and its file and byte room is free again', async () => {
      const store = await make({ maxFiles: 1, maxBytes: 10 });
      const stored = await store.put({ bytes: new Uint8Array(6).fill(1), mediaType: 'text/plain' });

      expect((await failureOf(store.put(FILE))).reason).toBe('quota_exceeded');
      await expect(store.delete(stored.attachment)).resolves.toBeUndefined();
      expect((await failureOf(store.info(stored.attachment))).reason).toBe('not_found');
      expect((await failureOf(store.read(stored.attachment))).reason).toBe('not_found');
      await expect(
        store.put({ bytes: new Uint8Array(10).fill(2), mediaType: 'text/plain' }),
      ).resolves.toMatchObject({ bytes: 10 });
    });

    it('resolves a delete of a reference it does not have, a deleted one or text that is no reference', async () => {
      const store = await make();
      const kept = await store.put(FILE);
      const gone = await store.put(FILE);

      await store.delete(gone.attachment);

      for (const ref of [
        attachmentRefSchema.parse(crypto.randomUUID()),
        gone.attachment,
        ...['', 'x', '../../etc/passwd', `${kept.attachment}/../${kept.attachment}`].map(forged),
      ]) {
        await expect(store.delete(ref)).resolves.toBeUndefined();
      }

      expect((await store.info(kept.attachment)).attachment).toBe(kept.attachment);
    });

    it('leaves another conversation’s file alone when asked to delete its reference', async () => {
      const mine = await make();
      const theirs = await make();
      const stored = await theirs.put(FILE);

      await expect(mine.delete(stored.attachment)).resolves.toBeUndefined();
      expect([...(await theirs.read(stored.attachment)).bytes]).toEqual([...FILE.bytes]);
    });

    it('deletes after the conversation is deleted without failing', async () => {
      const store = await make();
      const stored = await store.put(FILE);

      await retire(store);
      await expect(store.delete(stored.attachment)).resolves.toBeUndefined();
    });

    it('holds the byte quota under a burst as well', async () => {
      const store = await make({ maxBytes: 10 });
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, () =>
          store.put({ bytes: new Uint8Array(3).fill(7), mediaType: 'text/plain' }),
        ),
      );

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
    });
  });
}
