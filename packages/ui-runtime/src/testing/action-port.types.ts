import type { ActionPort, PortCall } from '../action/action.types.js';
import type { InteractionAnswer } from '../conformance/conformance.types.js';

/** A port that answers each call with what the step being performed says the extension answers. */
export type ScriptedPort = {
  fake: FakeActionPort;
  answerWith: (answer: InteractionAnswer | undefined) => void;
};

/** What a fake port answers a call with; a returned promise that rejects is a failed action. */
export type FakeAnswer = (call: PortCall) => unknown;

/** A port a test drives: every call it received, in order, and the signal each one was given. */
export type FakeActionPort = { port: ActionPort; sent: PortCall[]; signals: AbortSignal[] };
