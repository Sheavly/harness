import { isCoreMediaType, nativeTypesOf } from '@sheavly/core/attachment/attachment.utils';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type {
  AttachmentNotice,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';

/**
 * The attachments of a prompt the model will not see: the core's own kind (an image) when the
 * provider's next call does not take it natively, so presentation turns it into a placeholder
 * line. A file with a text form (a PDF, a spreadsheet, text) is read as text and never named.
 * Read from the live provider, so it is what presentation will do for the model now in use.
 * Empty for none, and a notice for each attachment, in order.
 */
export function attachmentNoticesOf(params: {
  attachments: readonly StoredAttachment[];
  provider: Pick<Provider, 'native'>;
}): AttachmentNotice[] {
  const native = nativeTypesOf(params.provider);

  return params.attachments
    .filter(({ mediaType }) => isCoreMediaType(mediaType) && !native.includes(mediaType))
    .map(({ attachment, name }) => ({
      attachment,
      ...(name !== undefined && { name }),
      reason: 'not_seen_by_model' as const,
    }));
}
