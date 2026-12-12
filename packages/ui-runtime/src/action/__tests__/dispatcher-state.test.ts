import { describe, expect, it, vi } from 'vitest';
import { refusal } from '../../testing/action-port.fake.js';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { heldCalls } from '../../testing/held-calls.fake.js';
import { entryEvent, putEntry, removedEntry } from '../../testing/view-entries.fake.js';
import { MAX_PENDING_ACTIONS } from '../action.constants.js';

const save = { name: 'save' };
const button = (id: string) => ({ type: 'button', id, label: id, action: save });
const form = {
  type: 'form',
  id: 'frm',
  fields: [
    { name: 'note', label: 'Note', kind: 'text', default: 'hi' },
    { name: 'other', label: 'Other', kind: 'text' },
  ],
  submit: { label: 'Go', action: save },
};
const root = (...children: object[]) => ({ type: 'stack', id: 'root', children });

describe('a component whose action is in flight', () => {
  it('is pending, refuses a second click, and goes idle when the action ends', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, port, at } = startActionRuntime({ root: root(button('go')), answer });
    const actions = runtime.actions();
    const idle = actions.state(at('go'));
    const first = actions.dispatch(at('go'));

    expect(actions.state(at('go'))).toMatchObject({ status: 'pending' });
    expect(await actions.dispatch(at('go'))).toEqual({ sent: false, reason: 'pending' });
    expect(port.sent).toHaveLength(1);

    calls[0]?.resolve();

    expect(await first).toEqual({ sent: true, outcome: 'ok' });
    expect(actions.state(at('go'))).toBe(idle);
  });

  it('refuses edits of a form that is sending, and takes them again afterwards', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, at } = startActionRuntime({ root: root(form), answer });
    const sending = runtime.actions().dispatch(at('frm'));

    expect(runtime.local().fill({ ...at('frm'), field: 'note', value: 'x' })).toEqual({
      ok: false,
      reason: 'pending',
    });
    expect(runtime.local().reset(at('frm'))).toEqual({ ok: false, reason: 'pending' });

    calls[0]?.resolve();
    await sending;

    expect(runtime.local().fill({ ...at('frm'), field: 'note', value: 'x' })).toEqual({ ok: true });
  });

  it('keeps one state object until it changes, and tells whoever listens of each change', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, at } = startActionRuntime({ root: root(button('go')), answer });
    const actions = runtime.actions();
    const listener = vi.fn();

    actions.subscribe({ ...at('go'), listener });
    const sending = actions.dispatch(at('go'));
    const pending = actions.state(at('go'));

    expect(actions.state(at('go'))).toBe(pending);
    calls[0]?.resolve();
    await sending;

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('lets other components send meanwhile, up to the most the runtime has in flight', async () => {
    const { calls, answer } = heldCalls();
    const ids = Array.from({ length: MAX_PENDING_ACTIONS + 1 }, (_, index) => `b${index}`);
    const { runtime, at } = startActionRuntime({ root: root(...ids.map(button)), answer });
    const actions = runtime.actions();
    const sending = ids.slice(0, MAX_PENDING_ACTIONS).map((id) => actions.dispatch(at(id)));
    const last = ids[MAX_PENDING_ACTIONS] ?? '';

    expect(await actions.dispatch(at(last))).toEqual({ sent: false, reason: 'busy' });
    expect(actions.state(at(last)).status).toBe('idle');

    calls[0]?.resolve();
    await sending[0];

    const next = actions.dispatch(at(last));

    calls[MAX_PENDING_ACTIONS]?.resolve();

    expect(await next).toEqual({ sent: true, outcome: 'ok' });
    for (const call of calls) call.resolve();
    await Promise.all(sending);
  });
});

describe('what a failed action shows', () => {
  it.each([
    ['a 404', refusal({ status: 404, message: 'secret' }), 'action not available'],
    ['a 500', refusal({ status: 500, message: 'secret' }), 'action failed'],
    ['a 503', refusal({ status: 503, message: 'secret' }), 'action failed'],
    ['a 400 with no field named', refusal({ status: 400, message: 'secret' }), 'invalid input'],
    ['an error with no status', new Error('secret'), 'action failed'],
    ['a rejection that is a string', 'secret', 'action failed'],
    ['a rejection that is nothing', undefined, 'action failed'],
    ['a status that is not a whole number', { status: '404', message: 'secret' }, 'action failed'],
    [
      'a getter that throws',
      Object.defineProperty({}, 'status', {
        get: () => {
          throw new Error('trap');
        },
      }),
      'action failed',
    ],
  ])('says only the fixed message for %s, never the server’s text', async (_, thrown, message) => {
    const { runtime, at } = startActionRuntime({
      root: root(button('go')),
      // A thenable, so the rejection can be any value: a real port's rejection is not always an Error.
      answer: () => ({
        then: (_resolve: unknown, reject: (reason: unknown) => void) => {
          reject(thrown);
        },
      }),
    });
    const actions = runtime.actions();

    const result = await actions.dispatch(at('go'));

    expect(result).toEqual({ sent: true, outcome: 'failed', error: message });
    expect(actions.state(at('go'))).toEqual({ status: 'error', error: message, fieldErrors: {} });
    expect(JSON.stringify(actions.state(at('go')))).not.toContain('secret');
    expect(runtime.diagnostics().actionsFailed).toBe(1);
  });

  it('treats a port that throws at once as a failed action, and a retry goes through', async () => {
    let broken = true;
    const { runtime, port, at } = startActionRuntime({
      root: root(button('go')),
      answer: () => {
        if (broken) throw new Error('secret');

        return {};
      },
    });
    const actions = runtime.actions();

    expect(await actions.dispatch(at('go'))).toEqual({
      sent: true,
      outcome: 'failed',
      error: 'action failed',
    });

    broken = false;

    expect(await actions.dispatch(at('go'))).toEqual({ sent: true, outcome: 'ok' });
    expect(actions.state(at('go')).status).toBe('idle');
    expect(port.sent).toHaveLength(2);
  });

  it('maps a 400 onto the fields of the form it names, with the fixed message and no server text', async () => {
    const { runtime, at } = startActionRuntime({
      root: root(form),
      answer: () =>
        Promise.reject(
          refusal({
            status: 400,
            message:
              'values.note: Invalid input: expected string; values.ghost: bad; values.other: no',
          }),
        ),
    });
    const actions = runtime.actions();

    const result = await actions.dispatch(at('frm'));

    expect(result).toEqual({ sent: true, outcome: 'failed', error: 'invalid input' });
    expect(actions.state(at('frm'))).toEqual({
      status: 'error',
      fieldErrors: { note: 'invalid input', other: 'invalid input' },
    });
    expect(JSON.stringify(actions.state(at('frm')))).not.toContain('expected string');
  });

  it('stops showing what was said about a field once the user edits it', async () => {
    const { runtime, at } = startActionRuntime({
      root: root(form),
      answer: () =>
        Promise.reject(refusal({ status: 400, message: 'values.note: bad; values.other: bad' })),
    });
    const actions = runtime.actions();

    await actions.dispatch(at('frm'));
    runtime.local().fill({ ...at('frm'), field: 'note', value: 'fixed' });

    expect(actions.state(at('frm')).fieldErrors).toEqual({ other: 'invalid input' });

    runtime.local().fill({ ...at('frm'), field: 'other', value: 'fixed' });

    expect(actions.state(at('frm')).status).toBe('idle');
  });
});

describe('what a successful or failed send does to what the user typed', () => {
  it('clears the edits of a form once its values were delivered, and keeps them when it failed', async () => {
    let fail = true;
    const { runtime, at } = startActionRuntime({
      root: root(form),
      answer: () => (fail ? Promise.reject(refusal({ status: 500 })) : Promise.resolve({})),
    });
    const actions = runtime.actions();

    runtime.local().fill({ ...at('frm'), field: 'note', value: 'mine' });
    await actions.dispatch(at('frm'));

    expect(runtime.local().read(at('frm'))).toMatchObject({ dirty: ['note'] });

    fail = false;
    await actions.dispatch(at('frm'));

    expect(runtime.local().read(at('frm'))).toMatchObject({ dirty: [], values: { note: 'hi' } });
  });
});

describe('a view that changes while an action is in flight', () => {
  it('keeps the state of a component the new revision still has, and applies the answer to it', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, put, at } = startActionRuntime({ root: root(button('go')), answer });
    const actions = runtime.actions();
    const sending = actions.dispatch(at('go'));

    put(root(button('go'), button('extra')));

    expect(actions.state(at('go')).status).toBe('pending');

    calls[0]?.reject(refusal({ status: 500 }));
    await sending;

    expect(actions.state(at('go'))).toMatchObject({ status: 'error', error: 'action failed' });
  });

  it('drops the state of a component that is gone, and shows the answer nowhere', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, put, at } = startActionRuntime({
      root: root(button('go'), button('stay')),
      answer,
    });
    const actions = runtime.actions();
    const sending = actions.dispatch(at('go'));

    put(root(button('stay')));

    expect(actions.state(at('go')).status).toBe('idle');

    calls[0]?.reject(refusal({ status: 500 }));

    expect(await sending).toEqual({ sent: true, outcome: 'failed', error: 'action failed' });
    expect(actions.state(at('go')).status).toBe('idle');
  });

  it('never applies the answer of a view that was removed to the one put again under its key', async () => {
    const { calls, answer } = heldCalls();
    const { runtime, emit, at } = startActionRuntime({ root: root(button('go')), answer });
    const actions = runtime.actions();
    const sending = actions.dispatch(at('go'));

    emit(entryEvent(removedEntry({ position: 5 })));
    emit(entryEvent(putEntry({ rev: 1, position: 6, root: root(button('go')) })));

    expect(actions.state(at('go')).status).toBe('idle');

    calls[0]?.reject(refusal({ status: 500 }));
    await sending;

    expect(actions.state(at('go')).status).toBe('idle');
    expect(runtime.local().read(at('go'))).toEqual({ kind: 'none' });
  });

  it('counts a refused gesture and a failed action apart', async () => {
    const { runtime, at } = startActionRuntime({
      root: root(button('go')),
      answer: () => Promise.reject(refusal({ status: 500 })),
    });

    await runtime.actions().dispatch(at('nope'));
    await runtime.actions().dispatch(at('go'));

    expect(runtime.diagnostics()).toMatchObject({ actionsRefused: 1, actionsFailed: 1 });
  });
});
