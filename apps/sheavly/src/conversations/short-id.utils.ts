import { SHORT_ID_LENGTH } from './conversations.constants.js';

/** The first characters of a conversation's id: what the list shows and the messages name it by. */
export function shortId(id: string): string {
  return id.slice(0, SHORT_ID_LENGTH);
}
