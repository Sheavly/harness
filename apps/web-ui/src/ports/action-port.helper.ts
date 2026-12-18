import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ActionPort } from '@sheavly/ui-runtime/action/action.types';
import { harnessCall } from './harness-call.helper.js';
import type { WebClient } from './ports.types.js';

/**
 * What a gesture on a view reaches, through the client: an extension's action is the one generic
 * invocation the runtime built, sent to the extension that owns the view; a harness view reaches
 * the closed table of the runtime (`harnessCall`). Every method is async, so a name the client
 * refuses before any request is a rejection like the rest.
 *
 * A failure is the client's own error, passed on unchanged: the runtime reads it for its status
 * (a 400 for the fields it names, a 404 for an action that is not there, anything else failed)
 * and shows only its own fixed messages, never the server's text. The answer is opaque and the
 * page shows none of it: the extension changes the view. `signal` aborts when the runtime closes.
 */
export function actionPortOf(params: { client: WebClient; id: ConversationId }): ActionPort {
  const { client, id } = params;

  return {
    extension: async ({ extension, action, body, signal }) =>
      client.extension({ id, name: extension }).call(action, body, { signal }),
    harness: ({ call, signal }) => harnessCall({ client, id, call, signal }),
  };
}
