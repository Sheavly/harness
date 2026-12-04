import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { z } from 'zod';

/** What a call to an action may also say. */
export type ExtensionActionOptions = {
  /** Aborts the request, and with it the action's own signal on the backend. */
  signal?: AbortSignal;
};

/**
 * The actions of one extension of one conversation, as `client.extension({ id, name })` gives
 * them. Without a `schema` the answer is the JSON value the backend sent (the action's own
 * response schema already checked it there); with one it is parsed here too, so a caller gets a
 * typed answer, and a mismatch is an `AnswerError`.
 */
export type ExtensionActionCaller = {
  /**
   * Calls `action` with `body` (a JSON value; `{}` when left out). Throws `RefusedError` with the
   * backend's code: `bad_request` for a body the action's schema refuses (the message says where),
   * `not_found` for an extension or action the conversation does not have, and `internal` for an
   * action that failed or answered off its schema (the backend says nothing more); an
   * `InvalidParamError` before any request when the conversation id or either name is not one; an
   * `AnswerError` when the answer does not match a `schema` the caller gave.
   */
  call: {
    (action: string, body?: JsonValue, options?: ExtensionActionOptions): Promise<JsonValue>;
    <TAnswer>(
      action: string,
      body: JsonValue | undefined,
      options: ExtensionActionOptions & { schema: z.ZodType<TAnswer> },
    ): Promise<TAnswer>;
  };
};

/** The one request `callExtensionAction` makes, answered with its parsed JSON. */
export type SendAction = (call: {
  id: ConversationId;
  extension: string;
  action: string;
  body: JsonValue;
  signal?: AbortSignal;
}) => Promise<JsonValue>;
