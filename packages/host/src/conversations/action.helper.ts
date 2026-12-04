import type { ActionCall } from '@sheavly/extension/action/action.types';
import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { LiveConversation } from './conversations.types.js';

/**
 * Calls the action `call` names on `live`'s extensions (`LiveConversation.actions`) and answers
 * its JSON. A conversation built with no actions (an app with no extensions) is `not_found`; every
 * other failure is the `ExtensionActionError` of `ExtensionActions.call`, which the transport maps.
 */
export async function callConversationAction(
  params: ActionCall & { live: LiveConversation },
): Promise<JsonValue> {
  const { live, ...call } = params;

  if (!live.actions) {
    throw new ConversationsError({
      reason: 'not_found',
      message: 'No extension is active in this conversation',
    });
  }

  return live.actions.call(call);
}
