import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WebClient } from '../ports/ports.types.js';

/** What `ConversationViews` is given: the page's client and the conversation to show the views of. */
export type ConversationViewsProps = { client: WebClient; id: ConversationId };
