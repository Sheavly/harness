import type { createClient } from '@sheavly/client/client/client.helper';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';

/** The client a page reaches the backend with: a gateway client, or the fake of a test. */
export type WebClient = ReturnType<typeof createClient>;

/**
 * The views channel as a feed whose events are the client's own (schema-parsed): what `viewFeedOf`
 * makes. It is a runtime's `ViewFeed` too, which is the same two methods over untyped events.
 */
export type ChannelViewFeed = {
  subscribe(listener: (event: ViewsFrameEvent) => void): () => void;
  requestSnapshot(): void;
};
