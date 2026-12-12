import { describe, expect, it } from 'vitest';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { KEEP_ACTION as save } from '../../testing/interaction-views.constants.js';
import {
  choiceOf,
  confirmOf as confirmFake,
  keepButtonOf,
  stackOf as root,
} from '../../testing/interaction-views.fake.js';

const button = (id: string, extras: object = {}) => keepButtonOf({ id, ...extras });
const choice = (id: string) => choiceOf({ id, action: save });
const confirmOf = (child: object, id = 'ask') => confirmFake({ child, id });
const form = (id: string) => ({
  type: 'form',
  id,
  fields: [{ name: 'note', label: 'Note', kind: 'text', default: 'hi' }],
  submit: { label: 'Go', action: save },
});

const CHILDREN: [string, object][] = [
  ['a button', button('child', { style: 'danger' })],
  ['a form', form('child')],
  ['a choice', choice('child')],
];

describe('a confirm gates the action of what it holds', () => {
  it.each(CHILDREN)(
    'refuses the dispatch of %s inside a confirm and sends nothing',
    async (_, child) => {
      const { runtime, port, at } = startActionRuntime({ root: root(confirmOf(child)) });

      const result = await runtime.actions().dispatch(at('child'));

      expect(result).toEqual({ sent: false, reason: 'confirm_required' });
      expect(port.sent).toEqual([]);
      expect(runtime.diagnostics().actionsRefused).toBe(1);
    },
  );

  it('refuses a dispatch of the confirm itself: it is confirmed, not clicked', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root(confirmOf(button('child'))),
    });

    expect(await runtime.actions().dispatch(at('ask'))).toEqual({
      sent: false,
      reason: 'confirm_required',
    });
    expect(port.sent).toEqual([]);
  });

  it('sends a button child on confirm, named by the child and not the confirm', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root(confirmOf(button('child', { style: 'danger' }))),
    });

    const result = await runtime.actions().confirm(at('ask'));

    expect(result).toEqual({ sent: true, outcome: 'ok' });
    expect(port.sent).toEqual([
      {
        by: 'extension',
        extension: 'build',
        action: 'save',
        body: { view: 'main', component: 'child', payload: { keep: 1 } },
      },
    ]);
  });

  it('sends a form child on confirm with the values the local state holds', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(confirmOf(form('child'))) });

    runtime.local().fill({ ...at('child'), field: 'note', value: 'typed' });
    await runtime.actions().confirm(at('ask'));

    expect(port.sent).toMatchObject([{ body: { component: 'child', values: { note: 'typed' } } }]);
  });

  it('sends a choice child on confirm with the selection given or held', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(confirmOf(choice('child'))) });

    await runtime.actions().confirm({ ...at('ask'), selected: ['b'] });
    runtime.local().select({ ...at('child'), values: ['a'] });
    await runtime.actions().confirm(at('ask'));

    expect(port.sent).toMatchObject([
      { body: { component: 'child', values: { selected: ['b'] } } },
      { body: { component: 'child', values: { selected: ['a'] } } },
    ]);
  });

  it('gives no standing permission: each send needs its own confirm', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(confirmOf(button('child'))) });
    const actions = runtime.actions();

    await actions.confirm(at('ask'));

    expect(await actions.dispatch(at('child'))).toEqual({
      sent: false,
      reason: 'confirm_required',
    });
    expect(port.sent).toHaveLength(1);

    await actions.confirm(at('ask'));

    expect(port.sent).toHaveLength(2);
  });

  it('refuses a confirm that is not one, and one that is not there', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(button('plain')) });

    expect(await runtime.actions().confirm(at('plain'))).toEqual({
      sent: false,
      reason: 'not_interactive',
    });
    expect(await runtime.actions().confirm(at('nope'))).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(port.sent).toEqual([]);
  });

  it.each([
    [
      'a harness view',
      'harness',
      { ...button('wipe', { style: 'danger' }), action: { name: 'stop' } },
    ],
    ['an extension view', 'build', button('wipe', { style: 'danger' })],
  ])('refuses a danger button outside a confirm in %s', async (_, owner, danger) => {
    const { runtime, port, at } = startActionRuntime({ root: root(danger), owner });

    expect(await runtime.actions().dispatch(at('wipe'))).toEqual({
      sent: false,
      reason: 'confirm_required',
    });
    expect(port.sent).toEqual([]);
  });

  it('never reaches a confirm that stands in the children of a component this version does not know', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root({
        type: 'chart',
        id: 'chart',
        alt: 'a chart',
        children: [confirmOf(button('sneaky-child'), 'sneaky')],
      }),
    });

    expect(await runtime.actions().confirm(at('sneaky'))).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(await runtime.actions().dispatch(at('sneaky-child'))).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(port.sent).toEqual([]);
  });

  it('shows the state of what a confirm holds as the confirm’s own', async () => {
    let finish: (() => void) | undefined;
    const { runtime, at } = startActionRuntime({
      root: root(confirmOf(button('child'))),
      answer: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });
    const actions = runtime.actions();
    const sending = actions.confirm(at('ask'));

    expect(actions.state(at('ask')).status).toBe('pending');
    expect(actions.state(at('child'))).toBe(actions.state(at('ask')));

    finish?.();
    await sending;

    expect(actions.state(at('ask')).status).toBe('idle');
  });
});
