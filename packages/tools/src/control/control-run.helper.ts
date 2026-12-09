import { cancelNode, closeNode } from './control-node.helper.js';
import { interruptNode, messageNode } from './control-message.helper.js';
import type { ControlAction, ControlRequest } from './control.types.js';

/** Does what `action` says to the request's node, and answers what happened. */
export async function runControlAction(params: {
  action: ControlAction;
  request: ControlRequest;
}): Promise<string> {
  const { action, request } = params;

  switch (action) {
    case 'cancel':
      return await cancelNode(request);
    case 'message':
      return await messageNode(request);
    case 'interrupt':
      return await interruptNode(request);
    case 'close':
      return closeNode(request);
  }
}
