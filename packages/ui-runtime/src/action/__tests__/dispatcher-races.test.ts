import { describe, expect, it, vi } from 'vitest';
import { refusal } from '../../testing/action-port.fake.js';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { heldCalls } from '../../testing/held-calls.fake.js';
import { hostileRejections } from '../../testing/hostile-rejections.fake.js';
import { buttonOf, stackOf } from '../../testing/interaction-views.fake.js';
import { MAX_PENDING_ACTIONS } from '../action.constants.js';
import type { DispatchResult } from '../action.types.js';

const go = () => buttonOf({ id: 'go' });
const form = {
  type: 'form',
  id: 'go',
  fields: [{ name: 'note', label: 'Note', kind: 'text', default: 'hi' }],
  submit: { label: 'Go', action: { name: 'save' } },
};

/** A runtime with a request for `go` in flight, whose id was then removed and put back as `back`. */
function goPutBack(back: object) {
  const { calls, answer } = heldCalls();
  const started = startActionRuntime({ root: stackOf(go()), answer });
  const actions = started.runtime.actions();
  const first = actions.dispatch(started.at('go'));

  started.put(stackOf(buttonOf({ id: 'other' })));
  started.put(stackOf(back));

  return { ...started, actions, calls, first };
}

describe('a component whose id was removed and put back while its request is in flight', () => {
  it.each([
    ['the same kind', go()],
    ['another kind', form],
  ])(
    'still has one request in flight, as %s: a second dispatch is refused as pending',
    async (_, back) => {
      const { runtime, port, actions, calls, first, at } = goPutBack(back);

      // Its state was dropped with the component; its request was not.
      expect(actions.state(at('go')).status).toBe('idle');
      expect(await actions.dispatch(at('go'))).toEqual({ sent: false, reason: 'pending' });
      expect(runtime.local().fill({ ...at('go'), field: 'note', value: 'x' })).toMatchObject({
        reason: 'pending',
      });
      expect(port.sent).toHaveLength(1);

      calls[0]?.resolve();
      await first;

      const second = actions.dispatch(at('go'));

      calls[1]?.resolve();

      expect(await second).toEqual({ sent: true, outcome: 'ok' });
      expect(port.sent).toHaveLength(2);
    },
  );

  it('never shows the answer of the old request on the component that took its id', async () => {
    const { actions, calls, first, at } = goPutBack(go());

    calls[0]?.reject(refusal({ status: 500 }));

    expect(await first).toEqual({ sent: true, outcome: 'failed', error: 'action failed' });
    expect(actions.state(at('go')).status).toBe('idle');
  });
});

describe('a runtime that is closed with requests in flight', () => {
  it('settles them as closed, tells nobody, and counts nothing', async () => {
    const hostile = hostileRejections()[0]?.thrown;
    const listener = vi.fn();
    const held = heldCalls();
    const { runtime, at } = startActionRuntime({ root: stackOf(go()), answer: held.answer });
    const { calls } = held;
    const actions = runtime.actions();
    const sending = actions.dispatch(at('go'));

    // Told only from here on: the pending state was written before anyone listened.
    actions.subscribe({ ...at('go'), listener });
    runtime.close();
    calls[0]?.reject(hostile);

    expect(await sending).toEqual({ sent: false, reason: 'closed' });
    expect(listener).not.toHaveBeenCalled();
    expect(actions.state(at('go')).status).toBe('idle');
    expect(runtime.diagnostics()).toMatchObject({ actionsFailed: 0, actionsRefused: 0, errors: 0 });
  });
});

describe('a listener told that an action settled', () => {
  it('finds the slot free when it sends again from inside the notification', async () => {
    const { calls, answer } = heldCalls();
    const ids = Array.from({ length: MAX_PENDING_ACTIONS }, (_, i) => `b${String(i)}`);
    const { runtime, port, at } = startActionRuntime({
      root: stackOf(...ids.map((id) => buttonOf({ id }))),
      answer,
    });
    const actions = runtime.actions();
    let again: Promise<DispatchResult> | undefined;
    const sending = ids.map((id) => actions.dispatch(at(id)));

    actions.subscribe({
      ...at('b0'),
      listener: () => {
        if (actions.state(at('b0')).status === 'idle' && again === undefined) {
          again = actions.dispatch(at('b0'));
        }
      },
    });
    calls[0]?.resolve();
    await sending[0];

    // Sixteen were in flight and one settled: the listener's request took the freed slot.
    expect(port.sent).toHaveLength(MAX_PENDING_ACTIONS + 1);
    calls[MAX_PENDING_ACTIONS]?.resolve();

    expect(await again).toEqual({ sent: true, outcome: 'ok' });
    for (const call of calls) call.resolve();
    await Promise.all(sending);
  });

  it('may unsubscribe another listener from inside the notification, which is then not called', async () => {
    const { runtime, at } = startActionRuntime({ root: stackOf(go()) });
    const actions = runtime.actions();
    const second = vi.fn();
    let stopSecond: () => void = () => undefined;

    actions.subscribe({
      ...at('go'),
      listener: () => {
        stopSecond();
      },
    });
    stopSecond = actions.subscribe({ ...at('go'), listener: second });

    await actions.dispatch(at('go'));

    expect(second).not.toHaveBeenCalled();
  });

  it('sends the fresh values, not the delivered ones, when it submits the form again from inside', async () => {
    const { runtime, port, at } = startActionRuntime({ root: stackOf(form) });
    const actions = runtime.actions();
    let again: Promise<DispatchResult> | undefined;

    runtime.local().fill({ ...at('go'), field: 'note', value: 'typed' });
    actions.subscribe({
      ...at('go'),
      listener: () => {
        if (actions.state(at('go')).status === 'idle' && again === undefined) {
          again = actions.dispatch(at('go'));
        }
      },
    });

    await actions.dispatch(at('go'));
    await again;

    expect(port.sent).toMatchObject([
      { body: { values: { note: 'typed' } } },
      { body: { values: { note: 'hi' } } },
    ]);
  });
});
