import type { ActionPort, PortCall } from '../action/action.types.js';
import type { FakeActionPort, FakeAnswer } from './action-port.types.js';

/**
 * A fake port: each call is recorded with the signal it was given and answered by `answer`, which
 * resolves with an empty answer when not given. `answer` may return a promise a test settles by
 * hand, throw at once, or reject with `refusal(...)`: what a real port's failures look like.
 */
export function fakeActionPort(params: { answer?: FakeAnswer } = {}): FakeActionPort {
  const { answer = () => Promise.resolve({}) } = params;
  const sent: PortCall[] = [];
  const signals: AbortSignal[] = [];

  // Not async: an `answer` that throws makes the port throw at once, as a broken port can.
  const take = (call: PortCall, signal: AbortSignal): Promise<unknown> => {
    sent.push(call);
    signals.push(signal);

    return Promise.resolve(answer(call));
  };

  const port: ActionPort = {
    extension: ({ extension, action, body, signal }) =>
      take({ by: 'extension', extension, action, body }, signal),
    harness: ({ call, signal }) => take({ by: 'harness', call }, signal),
  };

  return { port, sent, signals };
}

/**
 * What the client's `RefusedError` looks like to the runtime: an error with a numeric `status` and
 * a text `message`, which is all the runtime reads of a rejection.
 */
export function refusal(params: { status: number; message?: string }): Error {
  return Object.assign(new Error(params.message ?? 'refused'), { status: params.status });
}
