/**
 * Why a read through the `attachments` run service failed: it came before the run's attachment
 * types existed. They are made from what the extensions contribute, once they have all activated,
 * so a read during `activate` would see only some of them.
 */
export class AttachmentTypesNotReadyError extends Error {
  override name = 'AttachmentTypesNotReadyError';

  constructor() {
    super('The run’s attachment types are not known until its extensions have activated.');
  }
}

/**
 * Why a conversation could not be built: its storage keeps files in another attachment store than
 * the one its harness reads with, so every reference a prompt stored would be one `read_attachment`
 * cannot find. Build the harness with `attachmentStore: storage.attachments`.
 */
export class AttachmentStoreMismatchError extends Error {
  override name = 'AttachmentStoreMismatchError';

  constructor() {
    super(
      'The harness must be built with the conversation’s own attachment store (`attachmentStore: storage.attachments`).',
    );
  }
}
