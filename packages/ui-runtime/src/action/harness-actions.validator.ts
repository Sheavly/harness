import {
  approvalIdSchema,
  approvalResponseSchema,
} from '@sheavly/protocol/approval/approval.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { messageNodeRequestSchema } from '@sheavly/protocol/node-command/node-command.validator';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { HARNESS_ACTIONS } from './harness-actions.constants.js';
import type { HarnessActionName, HarnessCall } from './action.types.js';

/** What a harness action is built from: the author's static payload and the user's values. */
type Arguments = { payload: unknown; values: unknown };

/** The record when it holds exactly these own keys (own, so a prototype key never counts). */
function recordWithKeys(params: {
  value: unknown;
  keys: readonly string[];
}): Record<string, unknown> | undefined {
  const { value, keys } = params;

  if (!isRecord(value)) return undefined;

  const own = Object.keys(value);

  return own.length === keys.length && keys.every((key) => own.includes(key)) ? value : undefined;
}

/**
 * The response of an approval answer: the payload's, whole, or for `skip_with_message` the
 * decision the author fixed plus the one `message` field the user typed. Nothing else is taken
 * from the values, so a field never picks the decision.
 */
function approvalResponseOf(params: { response: unknown; values: unknown }) {
  const { response, values } = params;
  const decision = recordWithKeys({ value: response, keys: ['decision'] });

  if (decision?.decision !== 'skip_with_message') {
    return values === undefined ? approvalResponseSchema.safeParse(response) : undefined;
  }

  const typed = recordWithKeys({ value: values, keys: ['message'] });

  return approvalResponseSchema.safeParse({
    decision: 'skip_with_message',
    message: typed?.message,
  });
}

function answerApproval(args: Arguments): HarnessCall | undefined {
  const payload = recordWithKeys({ value: args.payload, keys: ['approval', 'response'] });
  const approval = approvalIdSchema.safeParse(payload?.approval);
  const response = approvalResponseOf({ response: payload?.response, values: args.values });

  if (!approval.success || !response?.success) return undefined;

  return { name: 'answer-approval', approval: approval.data, response: response.data };
}

function cancelNode(args: Arguments): HarnessCall | undefined {
  const payload = recordWithKeys({ value: args.payload, keys: ['node'] });
  const node = nodeIdSchema.safeParse(payload?.node);

  return args.values === undefined && node.success
    ? { name: 'cancel-node', node: node.data }
    : undefined;
}

/** The node comes from the author's payload and only the text from the user: a field never picks the node. */
function messageNode(args: Arguments): HarnessCall | undefined {
  const payload = recordWithKeys({ value: args.payload, keys: ['node'] });
  const values = recordWithKeys({ value: args.values, keys: ['text'] });
  const node = nodeIdSchema.safeParse(payload?.node);
  const message = messageNodeRequestSchema.safeParse(values);

  return node.success && message.success
    ? { name: 'message-node', node: node.data, text: message.data.text }
    : undefined;
}

function stop(args: Arguments): HarnessCall | undefined {
  const emptyPayload =
    args.payload === undefined || recordWithKeys({ value: args.payload, keys: [] }) !== undefined;

  return emptyPayload && args.values === undefined ? { name: 'stop' } : undefined;
}

/** One case per name of the table: a name added to the table without one fails to typecheck. */
function readerOf(name: HarnessActionName): (args: Arguments) => HarnessCall | undefined {
  switch (name) {
    case 'answer-approval':
      return answerApproval;
    case 'cancel-node':
      return cancelNode;
    case 'message-node':
      return messageNode;
    case 'stop':
      return stop;
  }
}

/** Whether `name` is in the closed table (a name such as `constructor` is not). */
export function isHarnessActionName(name: string): name is HarnessActionName {
  return (HARNESS_ACTIONS as readonly string[]).includes(name);
}

/**
 * The call a harness action stands for, or `undefined` when the name is not in the closed table or
 * the arguments are not exactly what that action takes (an extra key, a wrong type, a value where
 * none is taken). The payload is author-static and the values are the user's, and they are never
 * merged.
 */
export function parseHarnessCall(params: {
  name: string;
  payload: unknown;
  values: unknown;
}): HarnessCall | undefined {
  const { name, payload, values } = params;

  return isHarnessActionName(name) ? readerOf(name)({ payload, values }) : undefined;
}
