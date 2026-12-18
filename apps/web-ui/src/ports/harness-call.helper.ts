import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HarnessCall } from '@sheavly/ui-runtime/action/action.types';
import type { WebClient } from './ports.types.js';

/**
 * The client's typed call a harness action stands for: answer an approval, cancel a node, message
 * a node, stop the prompt. The runtime has already checked the call's arguments against the closed
 * table; a call it never builds, or a name added to the table without a case here, is a type
 * error. It resolves with the route's answer and rejects with the client's own error, which the
 * runtime reads for a status and nothing else.
 */
export async function harnessCall(params: {
  client: WebClient;
  id: ConversationId;
  call: HarnessCall;
  signal: AbortSignal;
}): Promise<unknown> {
  const { client, id, call, signal } = params;

  switch (call.name) {
    case 'answer-approval':
      return client.send('answerApproval', {
        id,
        approval: call.approval,
        body: { response: call.response },
        signal,
      });
    case 'cancel-node':
      return client.call('cancelNode', { id, node: call.node, signal });
    case 'message-node':
      return client.send('messageNode', { id, node: call.node, body: { text: call.text }, signal });
    case 'stop':
      return client.send('stopPrompt', { id, signal });
    default:
      return call satisfies never;
  }
}
