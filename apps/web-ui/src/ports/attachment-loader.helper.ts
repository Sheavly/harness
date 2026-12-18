import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ImageLoader } from '../images/images.types.js';
import type { WebClient } from './ports.types.js';

/**
 * The loader the image component is given: it downloads an attachment of conversation `id` through
 * the client and answers its bytes and the media type the server said. It checks nothing: the page
 * judges the type and the bytes before a picture is made (`checkImage`). A refusal, a lost
 * connection and an answer off the contract reject, and the image says only that it could not be
 * loaded. `signal` aborts the request, so an image that left the page stops its download.
 */
export function attachmentLoaderOf(params: { client: WebClient; id: ConversationId }): ImageLoader {
  const { client, id } = params;

  return async ({ attachment, signal }) => {
    const file = await client.download('getAttachment', { id, attachment, signal });

    return { bytes: file.bytes, mediaType: file.mediaType };
  };
}
