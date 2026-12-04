import type {
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { storedAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import type { AttachmentStore } from './attachment.types.js';

/** A store that answers with something it should not is unavailable, whatever it answered. */
function unavailable(message: string): AttachmentError {
  return new AttachmentError({ reason: 'unavailable', message });
}

/**
 * The store's record of `ref`, checked to be well formed and the one that was asked for: a store
 * is trusted to keep bytes, not to be right about what it answers, and what a message or a model
 * is told is built from this record.
 *
 * @throws AttachmentError whatever the store throws, or `unavailable` for a wrong answer.
 */
export async function recordOf(params: {
  store: AttachmentStore;
  ref: AttachmentRef;
}): Promise<StoredAttachment> {
  const { store, ref } = params;
  const parsed = storedAttachmentSchema.safeParse(await store.info(ref));

  if (!parsed.success || parsed.data.attachment !== ref) {
    throw unavailable('The store did not answer with the record that was asked for.');
  }

  return parsed.data;
}

/**
 * Keeps the bytes and returns the store's record of them, checked to be well formed and to say
 * what was kept: the size, the media type and the name. What goes into a message is this record.
 *
 * @throws AttachmentError whatever the store throws, or `unavailable` for a wrong answer.
 */
export async function putChecked(params: {
  store: AttachmentStore;
  put: Parameters<AttachmentStore['put']>[0];
}): Promise<StoredAttachment> {
  const { store, put } = params;
  const parsed = storedAttachmentSchema.safeParse(await store.put(put));

  if (
    !parsed.success ||
    parsed.data.bytes !== put.bytes.byteLength ||
    parsed.data.mediaType !== put.mediaType ||
    parsed.data.name !== put.name
  ) {
    throw unavailable('The store did not answer with a record of what it was given.');
  }

  return parsed.data;
}

/**
 * The bytes of `record`, checked to be as many as it says.
 *
 * @throws AttachmentError whatever the store throws, or `unavailable` for a wrong answer.
 */
export async function bytesOf(params: {
  store: AttachmentStore;
  record: StoredAttachment;
}): Promise<Uint8Array> {
  const { store, record } = params;
  const found = await store.read(record.attachment);

  if (!(found.bytes instanceof Uint8Array) || found.bytes.byteLength !== record.bytes) {
    throw unavailable('The store answered with bytes that are not the size it recorded.');
  }

  return found.bytes;
}
