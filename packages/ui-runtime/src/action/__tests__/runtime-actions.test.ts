import { describe, expect, it, vi } from 'vitest';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';

const button = (id: string) => ({ type: 'button', id, label: id, action: { name: 'save' } });
const root = (...children: object[]) => ({ type: 'stack', id: 'root', children });

describe('runtime.actions()', () => {
  it('is one object for the life of the runtime', () => {
    const { runtime } = startActionRuntime({ root: root(button('go')) });

    expect(runtime.actions()).toBe(runtime.actions());
  });

  it('refuses every dispatch as no_port when the app wired none, and says the action is not available', async () => {
    const { runtime, at } = startActionRuntime({ root: root(button('go')), withPort: false });
    const actions = runtime.actions();

    expect(await actions.dispatch(at('go'))).toEqual({ sent: false, reason: 'no_port' });
    expect(actions.state(at('go'))).toEqual({
      status: 'error',
      error: 'action not available',
      fieldErrors: {},
    });
  });

  it('cannot reach a view it does not hold by naming another owner for it', async () => {
    const { runtime, port, view, at } = startActionRuntime({ root: root(button('go')) });
    const stranger = {
      ...at('go'),
      view: { ...view, owner: { by: 'extension', extension: 'other' } },
    } as const;

    expect(await runtime.actions().dispatch(stranger)).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(port.sent).toEqual([]);
  });

  it('aborts what is in flight when the runtime closes, publishes nothing, and refuses what comes after', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root(button('go')),
      answer: () => new Promise(() => undefined),
    });
    const actions = runtime.actions();
    const listener = vi.fn();

    actions.subscribe({ ...at('go'), listener });
    const sending = actions.dispatch(at('go'));

    expect(port.signals[0]?.aborted).toBe(false);
    listener.mockClear();
    runtime.close();

    expect(port.signals[0]?.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(actions.state(at('go')).status).toBe('idle');
    expect(await actions.dispatch(at('go'))).toEqual({ sent: false, reason: 'closed' });
    expect(sending).toBeInstanceOf(Promise);
  });

  it('settles a request that was in flight at close as closed, with nothing shown', async () => {
    let finish: (() => void) | undefined;
    const { runtime, at } = startActionRuntime({
      root: root(button('go')),
      answer: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });
    const sending = runtime.actions().dispatch(at('go'));

    runtime.close();
    finish?.();

    expect(await sending).toEqual({ sent: false, reason: 'closed' });
    expect(runtime.diagnostics().actionsFailed).toBe(0);
  });

  it('counts a listener that throws and still tells the others', async () => {
    const { runtime, at } = startActionRuntime({ root: root(button('go')) });
    const actions = runtime.actions();
    const other = vi.fn();

    actions.subscribe({
      ...at('go'),
      listener: () => {
        throw new Error('listener');
      },
    });
    actions.subscribe({ ...at('go'), listener: other });
    await actions.dispatch(at('go'));

    expect(other).toHaveBeenCalledTimes(2);
    expect(runtime.diagnostics().listenerErrors).toBe(2);
  });
});
