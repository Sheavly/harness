import { createElement, Fragment, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { fakeActionPort, refusal } from '@sheavly/ui-runtime/testing/action-port.fake';
import type { FakeAnswer } from '@sheavly/ui-runtime/testing/action-port.types';
import { heldCalls } from '@sheavly/ui-runtime/testing/held-calls.fake';
import { buttonOf, confirmOf, stackOf } from '@sheavly/ui-runtime/testing/interaction-views.fake';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { MissingUiRuntimeProviderError } from '../../provider/provider.errors.js';
import { Surface } from '../../surface/surface.helper.js';
import { minimalReactCatalogue } from '../../testing/minimal-react-catalogue.fake.js';
import { inActAsync, mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { MissingViewRefError } from '../../view-ref/view-ref.errors.js';
import { useAction } from '../action.helper.js';
import type { ActionGesture, ActionHandle } from '../action.types.js';

type MountParams = {
  strict?: boolean;
  answer?: FakeAnswer;
  /** The id the hook is given for the component drawn with an id, when a test wants another. */
  hookId?: (drawn: ComponentId) => ComponentId;
};

/** Every component with an id draws what its action is doing; each render's handle is kept by id. */
function mountActions(params: MountParams = {}) {
  const fake = fakeActionPort(params.answer ? { answer: params.answer } : {});
  const handles = new Map<string, ActionHandle[]>();

  function Probe(props: { id: ComponentId }): ReactNode {
    const handle = useAction({ id: params.hookId ? params.hookId(props.id) : props.id });

    handles.set(props.id, [...(handles.get(props.id) ?? []), handle]);

    return `${props.id}:${handle.state.status}${handle.state.error ? ` ${handle.state.error}` : ''};`;
  }

  const base = minimalReactCatalogue();
  const catalogue = defineCatalogue<ReactNode>({
    ...base,
    button: ({ component }) =>
      component.id === undefined ? null : createElement(Probe, { id: component.id }),
    confirm: (drawn) =>
      createElement(
        Fragment,
        null,
        drawn.component.id === undefined ? null : createElement(Probe, { id: drawn.component.id }),
        base.confirm(drawn),
      ),
  });
  const session = startSession({
    catalogue,
    children: createElement(Surface, { name: 'transcript' }),
    actions: fake.port,
    ...(params.strict && { strict: true }),
  });
  const latest = (id: string): ActionHandle => {
    const handle = handles.get(id)?.at(-1);

    if (!handle) throw new Error(`no render of ${id}`);

    return handle;
  };
  const rendersOf = (id: string) => handles.get(id)?.length ?? 0;

  return { fake, latest, rendersOf, ...session };
}

/** What a test hands the hook that the types would not let it write: an object, and any string as an id. */
const isGesture = (value: unknown): value is ActionGesture =>
  typeof value === 'object' && value !== null;
const isComponentId = (value: unknown): value is ComponentId => typeof value === 'string';

const oneButton = () => putEntry({ root: stackOf(buttonOf({ id: 'go' })) });

describe('useAction', () => {
  it('draws idle, and sends the action of its own view and component once when dispatched', async () => {
    const { fake, latest, text, emit } = mountActions();

    emit(oneButton());

    expect(text()).toContain('go:idle;');

    let result: unknown;

    await inActAsync(async () => {
      result = await latest('go').dispatch();
    });

    expect(result).toEqual({ sent: true, outcome: 'ok' });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      by: 'extension',
      extension: 'build',
      action: 'save',
      body: { view: 'main', component: 'go' },
    });
    expect(text()).toContain('go:idle;');
  });

  it('is pending while the action is in flight and idle when it settles', async () => {
    const held = heldCalls();
    const { latest, text, emit } = mountActions({ answer: held.answer });

    emit(oneButton());

    let sending: Promise<unknown> = Promise.resolve();

    await inActAsync(async () => {
      sending = latest('go').dispatch();
      await Promise.resolve();
    });

    expect(text()).toContain('go:pending;');
    expect(latest('go').state.status).toBe('pending');

    await inActAsync(async () => {
      held.calls[0]?.resolve();
      await sending;
    });

    expect(text()).toContain('go:idle;');
  });

  it('refuses a second send while the first is in flight, without sending it', async () => {
    const held = heldCalls();
    const { fake, latest, emit } = mountActions({ answer: held.answer });

    emit(oneButton());

    let second: unknown;

    await inActAsync(async () => {
      void latest('go').dispatch();
      await Promise.resolve();
      second = await latest('go').dispatch();
    });

    expect(second).toEqual({ sent: false, reason: 'pending' });
    expect(fake.sent).toHaveLength(1);
  });

  it('shows the fixed message of a failure and never the server’s own text', async () => {
    const { latest, text, emit } = mountActions({
      answer: () => {
        throw refusal({ status: 400, message: 'SECRET server detail: values.title: bad' });
      },
    });

    emit(oneButton());
    await inActAsync(async () => {
      await latest('go').dispatch();
    });

    expect(text()).toContain('go:error invalid input;');
    expect(text()).not.toContain('SECRET');
    expect(JSON.stringify(latest('go').state)).not.toContain('SECRET');
  });

  it('shows "action not available" for a 404', async () => {
    const { latest, text, emit } = mountActions({
      answer: () => {
        throw refusal({ status: 404, message: 'no such action' });
      },
    });

    emit(oneButton());
    await inActAsync(async () => {
      await latest('go').dispatch();
    });

    expect(text()).toContain('go:error action not available;');
  });

  it('is the same handle until the state changes, so a view put again does not change it', () => {
    const { latest, emit } = mountActions();

    emit(oneButton());

    const first = latest('go');

    emit(putEntry({ root: stackOf(buttonOf({ id: 'go' })), rev: 2, position: 2 }));

    expect(latest('go')).toBe(first);
    expect(latest('go').state).toBe(first.state);
  });

  it('re-renders only the component whose action changed', async () => {
    const held = heldCalls();
    const { latest, rendersOf, emit } = mountActions({ answer: held.answer });

    emit(putEntry({ root: stackOf(buttonOf({ id: 'one' }), buttonOf({ id: 'two' })) }));

    const before = rendersOf('two');

    await inActAsync(async () => {
      void latest('one').dispatch();
      await Promise.resolve();
    });

    expect(rendersOf('one')).toBeGreaterThan(1);
    expect(rendersOf('two')).toBe(before);
  });

  it('sends for its own view and component whatever a caller puts in the gesture', async () => {
    const { fake, latest, emit } = mountActions();

    emit(putEntry({ key: 'victim', root: stackOf(buttonOf({ id: 'victim-button' })) }));
    emit(putEntry({ key: 'mine', order: 20, position: 2, root: stackOf(buttonOf({ id: 'go' })) }));

    // What a JavaScript caller can pass: not a literal of the gesture type, so it type-checks.
    const forged: ActionGesture & { view: object; id: string } = {
      view: { owner: { by: 'extension', extension: 'build' }, key: 'victim' },
      id: 'victim-button',
    };

    await inActAsync(async () => {
      await latest('go').dispatch(forged);
    });

    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      by: 'extension',
      extension: 'build',
      body: { view: 'mine', component: 'go' },
    });
  });

  it('ignores the keys of a gesture parsed from JSON that name an owner, an extension or a prototype', async () => {
    const { fake, latest, emit } = mountActions();

    emit(putEntry({ key: 'victim', root: stackOf(buttonOf({ id: 'victim-button' })) }));
    emit(putEntry({ key: 'mine', order: 20, position: 2, root: stackOf(buttonOf({ id: 'go' })) }));

    // JSON.parse makes `__proto__` an own key, which a spread copies as data, not as a prototype.
    const hostile: unknown = JSON.parse(`{
      "__proto__": { "owner": { "by": "harness" }, "extension": "victim" },
      "owner": { "by": "harness" },
      "extension": "victim",
      "view": { "owner": { "by": "harness" }, "key": "victim" },
      "id": "victim-button",
      "page": "next"
    }`);

    if (!isGesture(hostile)) throw new Error('the gesture is not an object');

    await inActAsync(async () => {
      await latest('go').dispatch(hostile);
    });

    // What reaches the port is the button of this frame's view, whatever else the gesture says.
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      by: 'extension',
      extension: 'build',
      body: { view: 'mine', component: 'go' },
    });
    expect(JSON.stringify(fake.sent[0])).not.toContain('victim');
  });

  it('acts for a component whose id is a name of Object.prototype, and refuses an id the view does not hold', async () => {
    // Not an id the wire allows (it must start with a letter or a digit), so only code can pass it.
    const protoId: unknown = JSON.parse('"__proto__"');
    const { fake, latest, emit } = mountActions({
      hookId: (drawn) => (drawn === 'go' && isComponentId(protoId) ? protoId : drawn),
    });

    emit(putEntry({ root: stackOf(buttonOf({ id: 'constructor' }), buttonOf({ id: 'go' })) }));

    expect(latest('constructor').state).toEqual({ status: 'idle', fieldErrors: {} });

    let named: unknown;
    let hostile: unknown;

    await inActAsync(async () => {
      named = await latest('constructor').dispatch();
      hostile = await latest('go').dispatch();
    });

    expect(named).toEqual({ sent: true, outcome: 'ok' });
    expect(hostile).toEqual({ sent: false, reason: 'unknown_component' });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ body: { view: 'main', component: 'constructor' } });
    expect(latest('go').state).toEqual({ status: 'idle', fieldErrors: {} });
  });

  it('sends what a confirm holds only through the confirm', async () => {
    const { fake, latest, emit } = mountActions();

    emit(putEntry({ root: stackOf(confirmOf({ id: 'ask', child: buttonOf({ id: 'drop' }) })) }));

    let direct: unknown;
    let confirmed: unknown;

    await inActAsync(async () => {
      direct = await latest('drop').dispatch();
    });

    expect(direct).toEqual({ sent: false, reason: 'confirm_required' });
    expect(fake.sent).toHaveLength(0);

    await inActAsync(async () => {
      confirmed = await latest('ask').confirm();
    });

    expect(confirmed).toEqual({ sent: true, outcome: 'ok' });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ body: { component: 'drop' } });
  });
});

describe('useAction and the runtime’s subscriptions', () => {
  it('holds one subscription while a component is drawn and none after it is gone', () => {
    const { emit, active, unmount } = mountActions();

    emit(putEntry({ root: { type: 'text', content: 'plain' } }));

    const without = active();

    emit(putEntry({ root: stackOf(buttonOf({ id: 'go' })), rev: 2, position: 2 }));

    expect(active()).toBe(without + 1);

    emit(putEntry({ root: { type: 'text', content: 'plain' }, rev: 3, position: 3 }));

    expect(active()).toBe(without);

    emit(putEntry({ root: stackOf(buttonOf({ id: 'go' })), rev: 4, position: 4 }));
    unmount();

    expect(active()).toBe(0);
  });

  it('ends with one subscription in StrictMode’s double mount, one send, and none after unmount', async () => {
    const { fake, latest, emit, active, unmount } = mountActions({ strict: true });

    emit(putEntry({ root: { type: 'text', content: 'plain' } }));

    const without = active();

    emit(putEntry({ root: stackOf(buttonOf({ id: 'go' })), rev: 2, position: 2 }));

    expect(active()).toBe(without + 1);

    await inActAsync(async () => {
      await latest('go').dispatch();
    });

    expect(fake.sent).toHaveLength(1);

    unmount();

    expect(active()).toBe(0);
  });

  // A regression guard against adding an abort on unmount to the hook, not a proof of the hook's
  // behaviour: it exercises the runtime and the port, and the hook has no abort code to test.
  it('aborts nothing when the component unmounts, only when the runtime closes', async () => {
    const held = heldCalls();
    const { fake, latest, emit, unmount, closeRuntime } = mountActions({ answer: held.answer });

    emit(oneButton());
    await inActAsync(async () => {
      void latest('go').dispatch();
      await Promise.resolve();
    });
    unmount();

    expect(fake.signals[0]?.aborted).toBe(false);

    closeRuntime();

    expect(fake.signals[0]?.aborted).toBe(true);
  });

  // What it checks: a request in flight settles with its result after the component is gone, the
  // component draws nothing more, and no subscription is left. `inActAsync` also fails the test on
  // anything React logs while it settles, but React 19 no longer warns about an update to an
  // unmounted component, so that is not what proves the hook let go.
  it('lets a request settle after unmount: the result arrives, nothing is drawn, nothing is held', async () => {
    const held = heldCalls();
    const { latest, rendersOf, emit, unmount, active } = mountActions({ answer: held.answer });

    emit(oneButton());

    let sending: Promise<unknown> = Promise.resolve();

    await inActAsync(async () => {
      sending = latest('go').dispatch();
      await Promise.resolve();
    });
    unmount();

    const rendered = rendersOf('go');

    await inActAsync(async () => {
      held.calls[0]?.resolve();
      await sending;
    });

    await expect(sending).resolves.toEqual({ sent: true, outcome: 'ok' });
    expect(rendersOf('go')).toBe(rendered);
    expect(active()).toBe(0);
  });
});

describe('useAction outside its place', () => {
  function Probe(): null {
    useAction({ id: componentIdSchema.parse('go') });

    return null;
  }

  it('throws an error that names it outside a UiRuntimeProvider', () => {
    expect(() => mountElement(createElement(Probe))).toThrow(MissingUiRuntimeProviderError);
  });

  it('throws an error that names it outside a ViewFrame', () => {
    const mount = () =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) });

    expect(mount).toThrow(MissingViewRefError);
    expect(mount).toThrow('useAction must be used inside a ViewFrame');
  });
});
