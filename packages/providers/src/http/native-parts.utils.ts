import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { ModelApiError } from '../errors/providers.errors.js';

/**
 * Stops a request that carries a native attachment part. A message only holds one when the
 * provider listed its media type in `native`, and no adapter lists any yet, so one reaching an
 * adapter is a wiring mistake: failing here is better than sending the model a request that
 * silently lacks the file.
 *
 * @throws ModelApiError `bad_payload`, naming the media type.
 */
export function assertNoNativeParts(message: ProviderMessage): void {
  if (message.role === 'assistant') return;

  const [first] = message.attachments ?? [];

  if (first === undefined) return;

  throw new ModelApiError({
    reason: 'bad_payload',
    message: `This adapter cannot send ${first.mediaType} as it is. Map the type in the adapter and list it in the provider's native media types, or leave it out so the model is given text.`,
  });
}
