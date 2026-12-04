import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { z } from 'zod';
import { AnswerError } from '../errors/client.errors.js';
import type {
  ExtensionActionCaller,
  ExtensionActionOptions,
  SendAction,
} from './extension-actions.types.js';

/**
 * The actions of extension `name` of conversation `id`, over `send`, which makes the one request
 * the contract defines (`callExtensionAction`) and answers its parsed JSON. `createClient` hands
 * one out as `client.extension({ id, name })`. Without a `schema` the answer is the JSON value the
 * backend sent (the action's own response schema already checked it there); with one it is parsed
 * here too, so a caller gets a typed answer.
 */
export class ExtensionActionCalls implements ExtensionActionCaller {
  readonly #id: ConversationId;
  readonly #name: string;
  readonly #send: SendAction;

  constructor(params: { id: ConversationId; name: string; send: SendAction }) {
    this.#id = params.id;
    this.#name = params.name;
    this.#send = params.send;
  }

  /**
   * Calls `action` with `body` (a JSON value; `{}` when left out). Throws `RefusedError` with the
   * backend's code: `bad_request` for a body the action's schema refuses (the message says where),
   * `not_found` for an extension or action the conversation does not have, and `internal` for an
   * action that failed or answered off its schema (the backend says nothing more); an
   * `InvalidParamError` before any request when the conversation id or either name is not one; an
   * `AnswerError` when the answer does not match a `schema` the caller gave.
   */
  async call(
    action: string,
    body?: JsonValue,
    options?: ExtensionActionOptions,
  ): Promise<JsonValue>;
  async call<TAnswer>(
    action: string,
    body: JsonValue | undefined,
    options: ExtensionActionOptions & { schema: z.ZodType<TAnswer> },
  ): Promise<TAnswer>;
  async call(
    action: string,
    body: JsonValue = {},
    options: ExtensionActionOptions & { schema?: z.ZodType } = {},
  ): Promise<unknown> {
    const { signal, schema } = options;
    const answer = await this.#send({
      id: this.#id,
      extension: this.#name,
      action,
      body,
      ...(signal && { signal }),
    });

    if (!schema) return answer;

    const parsed = schema.safeParse(answer);

    if (!parsed.success) {
      throw new AnswerError({ route: 'callExtensionAction', cause: parsed.error });
    }

    return parsed.data;
  }
}
