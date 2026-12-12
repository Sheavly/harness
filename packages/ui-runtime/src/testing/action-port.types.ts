import type { ActionPort, HarnessCall } from '../action/action.types.js';
import type { ActionInvocation } from '@sheavly/ui/invocation/invocation.types';

/** What reached a fake port: an extension's action with the invocation, or a call of the harness table. */
export type SentCall =
  | { by: 'extension'; extension: string; action: string; body: ActionInvocation }
  | { by: 'harness'; call: HarnessCall };

/** What a fake port answers a call with; a returned promise that rejects is a failed action. */
export type FakeAnswer = (call: SentCall) => unknown;

/** A port a test drives: every call it received, in order, and the signal each one was given. */
export type FakeActionPort = { port: ActionPort; sent: SentCall[]; signals: AbortSignal[] };
