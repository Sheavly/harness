import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { describe, expect, it } from 'vitest';
import { LocalStateService } from '../../local/local-state.service.js';
import { resolve } from '../../resolve/resolve.utils.js';
import type { ViewRef } from '../../runtime/runtime.types.js';
import { fakeActionPort, refusal } from '../../testing/action-port.fake.js';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { hostileRejections, rejectingWith } from '../../testing/hostile-rejections.fake.js';
import { buttonOf, stackOf } from '../../testing/interaction-views.fake.js';
import { MAX_PENDING_ACTIONS } from '../action.constants.js';
import { ActionDispatcherService } from '../action-dispatcher.service.js';
import type { HeldView } from '../dispatch.types.js';
import { viewIndexOf } from '../view-index.utils.js';

const buttons = (count: number) =>
  Array.from({ length: count }, (_, i) => buttonOf({ id: `b${String(i)}` }));

describe('a rejection that is made to hurt the runtime', () => {
  it('fails every one of seventeen such actions in a row and leaves the runtime able to send', async () => {
    const hostile = hostileRejections();
    const total = MAX_PENDING_ACTIONS + 1;
    let call = 0;
    const { runtime, port, at } = startActionRuntime({
      root: stackOf(...buttons(total + 1)),
      answer: () => {
        call += 1;

        return call <= total ? rejectingWith(hostile[(call - 1) % hostile.length]?.thrown) : {};
      },
    });
    const actions = runtime.actions();

    for (let index = 0; index < total; index += 1) {
      expect(await actions.dispatch(at(`b${String(index)}`))).toEqual({
        sent: true,
        outcome: 'failed',
        error: 'action failed',
      });
      expect(actions.state(at(`b${String(index)}`))).toMatchObject({
        status: 'error',
        error: 'action failed',
      });
    }

    expect(await actions.dispatch(at(`b${String(total)}`))).toEqual({ sent: true, outcome: 'ok' });
    expect(port.sent).toHaveLength(total + 1);

    const unreadable = Array.from({ length: total }, (_, i) => hostile[i % hostile.length]).filter(
      (rejection) => rejection?.unreadable,
    );

    expect(runtime.diagnostics()).toMatchObject({
      actionsFailed: total,
      errors: unreadable.length,
    });
  });
});

/** A dispatcher built by hand around one button `go`, with the counter of its runtime replaced. */
function bareDispatcher(params: {
  count: (kind: 'refused' | 'failed') => void;
  answer: () => unknown;
  thrown?: unknown[];
}) {
  const root = stackOf(buttonOf({ id: 'go' }));
  const owner = { by: 'extension', extension: 'build' } as const;
  const held: HeldView = {
    owner,
    key: 'main',
    index: viewIndexOf({ authored: root, resolved: resolve({ node: root, widthClass: 'medium' }) }),
  };
  const lookup = (ref: ViewRef) => (ref.key === 'main' ? held : undefined);
  const local = new LocalStateService({
    indexOf: (ref) => lookup(ref)?.index,
    onThrow: () => undefined,
    isLocked: () => false,
    onFill: () => undefined,
  });
  const { port } = fakeActionPort({ answer: params.answer });
  const dispatcher = new ActionDispatcherService({
    lookup,
    local,
    port,
    count: params.count,
    onThrow: (report) => {
      params.thrown?.push(report.kind);
    },
  });

  return { dispatcher, at: { view: { owner, key: 'main' }, id: componentIdSchema.parse('go') } };
}

describe('a request that ends in a way nobody planned for', () => {
  it('never rejects a dispatch because the counter throws, and still gives its slot back', async () => {
    let failing = true;
    const thrown: unknown[] = [];
    const { dispatcher, at } = bareDispatcher({
      count: () => {
        throw new Error('a counter that throws');
      },
      answer: () => (failing ? rejectingWith(refusal({ status: 500 })) : {}),
      thrown,
    });

    for (let round = 0; round <= MAX_PENDING_ACTIONS; round += 1) {
      expect(await dispatcher.dispatch(at)).toEqual({
        sent: true,
        outcome: 'failed',
        error: 'action failed',
      });
      expect(dispatcher.isPending(at)).toBe(false);
      expect(dispatcher.state(at).status).toBe('error');
    }

    // A refusal is counted too: it is a refusal, not a rejection.
    expect(await dispatcher.dispatch({ ...at, id: componentIdSchema.parse('nope') })).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(thrown).toHaveLength(MAX_PENDING_ACTIONS + 2);
    expect(new Set(thrown)).toEqual(new Set(['errors']));

    failing = false;

    expect(await dispatcher.dispatch(at)).toEqual({ sent: true, outcome: 'ok' });
  });
});

describe('the state of a component that changes under its action', () => {
  const form = {
    type: 'form',
    id: 'b0',
    fields: [],
    submit: { label: 'Go', action: { name: 'save' } },
  };

  it('is dropped when the id comes back as another kind of component', async () => {
    const { runtime, put, at } = startActionRuntime({
      root: stackOf(...buttons(1)),
      answer: () => new Promise(() => undefined),
    });
    const actions = runtime.actions();

    void actions.dispatch(at('b0'));
    expect(actions.state(at('b0')).status).toBe('pending');

    put(stackOf(form));

    expect(actions.state(at('b0')).status).toBe('idle');
    // The state is gone but the request is not: the id is still taken until it settles.
    expect(runtime.local().fill({ ...at('b0'), field: 'x', value: 'y' })).toMatchObject({
      reason: 'pending',
    });
  });

  it('keeps the slot of a request whose component is gone until it settles', async () => {
    const calls: (() => void)[] = [];
    const { runtime, put, at } = startActionRuntime({
      root: stackOf(...buttons(MAX_PENDING_ACTIONS + 1)),
      answer: () =>
        new Promise<void>((resolveCall) => {
          calls.push(resolveCall);
        }),
    });
    const actions = runtime.actions();
    const sending = buttons(MAX_PENDING_ACTIONS).map(({ id }) => actions.dispatch(at(id)));
    const last = `b${String(MAX_PENDING_ACTIONS)}`;

    put(stackOf(...buttons(MAX_PENDING_ACTIONS + 1).slice(1)));

    expect(actions.state(at('b0')).status).toBe('idle');
    expect(await actions.dispatch(at(last))).toEqual({ sent: false, reason: 'busy' });

    calls[0]?.();
    await sending[0];

    const next = actions.dispatch(at(last));

    calls[MAX_PENDING_ACTIONS]?.();

    expect(await next).toEqual({ sent: true, outcome: 'ok' });
    for (const call of calls) call();
    await Promise.all(sending);
  });
});

describe('a form with fields named like members of Object.prototype', () => {
  const names = ['constructor', 'hasOwnProperty', 'toString'];
  const form = {
    type: 'form',
    id: 'frm',
    fields: names.map((name) => ({ name, label: name, kind: 'text' })),
    submit: { label: 'Go', action: { name: 'save' } },
  };

  it('sends what was typed into them and shows the error of each', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: stackOf(form),
      answer: (call) =>
        port.sent.length === 1
          ? rejectingWith(
              refusal({ status: 400, message: names.map((n) => `values.${n}: bad`).join('; ') }),
            )
          : call,
    });
    const actions = runtime.actions();

    for (const name of names) {
      runtime.local().fill({ ...at('frm'), field: name, value: `typed ${name}` });
    }

    await actions.dispatch(at('frm'));

    expect(port.sent).toMatchObject([
      { body: { values: Object.fromEntries(names.map((name) => [name, `typed ${name}`])) } },
    ]);
    expect(Object.keys(actions.state(at('frm')).fieldErrors)).toEqual(names);
  });
});
