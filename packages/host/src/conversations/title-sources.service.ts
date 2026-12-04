import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { ConversationId, SendPromptRequest } from '@sheavly/protocol/server/server.types';
import type { LiveConversation, TitleSource } from './conversations.types.js';
import { promptDisplayOf } from './run-start.helper.js';
import { titleSessionFrom } from './titling.helper.js';

/**
 * Where each live conversation's title came from. A first prompt titles only one still on
 * `default`. Every prompt goes through the inputs' `#send`, which a conversation runs one at a
 * time, so a check and a change here do not race.
 */
export class TitleSources {
  readonly #sources = new Map<ConversationId, TitleSource>();
  readonly #keepTitle: (params: { id: ConversationId; title: string }) => void;

  /** `keepTitle` keeps a title a conversation took from its first prompt where it is kept. */
  constructor(params: { keepTitle: (params: { id: ConversationId; title: string }) => void }) {
    this.#keepTitle = params.keepTitle;
  }

  /** Starts tracking live conversation `id`, whose title came from `source`. */
  open(params: { id: ConversationId; source: TitleSource }): void {
    this.#sources.set(params.id, params.source);
  }

  /** Forgets conversation `id`. */
  close(id: ConversationId): void {
    this.#sources.delete(id);
  }

  /** Records where `id`'s title came from; a conversation closed meanwhile is left out. */
  set(params: { id: ConversationId; source: TitleSource }): void {
    if (this.#sources.has(params.id)) this.#sources.set(params.id, params.source);
  }

  /**
   * Titles a conversation still on the `default` title from what the user typed, once: a title a
   * user chose is never replaced. A prompt with nothing to make a title of (only control
   * characters) leaves it untitled, so a later prompt may title it.
   */
  titleFromFirstPrompt(params: {
    id: ConversationId;
    live: LiveConversation;
    prompt: SendPromptRequest;
    attachments: readonly StoredAttachment[];
  }): void {
    const { id, live, prompt, attachments } = params;

    if (this.#sources.get(id) !== 'default') return;

    // A prompt of only files is titled by them, never left blank.
    const title = titleSessionFrom({ live, typed: promptDisplayOf({ prompt, attachments }) });

    if (title === undefined) return;

    this.#sources.set(id, 'prompt');
    this.#keepTitle({ id, title });
  }
}
