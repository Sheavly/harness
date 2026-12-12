import { simulate } from '@sheavly/ui/testing/simulate.fake';
import { describe, expect, it } from 'vitest';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { KEEP_ACTION as save } from '../../testing/interaction-views.constants.js';
import {
  keepButtonOf,
  optionsOf,
  sortableTable,
  stackOf as root,
} from '../../testing/interaction-views.fake.js';

const button = (id: string, extras: object = {}) => keepButtonOf({ id, ...extras });

const options = optionsOf('a', 'b', 'c');
const form = {
  type: 'form',
  id: 'frm',
  fields: [
    { name: 'title', label: 'T', kind: 'text', required: true, maxLength: 8 },
    { name: 'count', label: 'C', kind: 'number', min: 1 },
    { name: 'note', label: 'N', kind: 'text' },
    { name: 'on', label: 'O', kind: 'toggle' },
    { name: 'tags', label: 'G', kind: 'multiselect', options },
  ],
  submit: { label: 'Go', action: save },
};

describe('a button', () => {
  it('sends the action’s payload and no values, exactly what the oracle sends', async () => {
    const view = root(button('go'), {
      type: 'section',
      id: 'sec',
      title: 'S',
      actions: [button('sec-act')],
      children: [],
    });
    const { runtime, port, at } = startActionRuntime({ root: view });

    await runtime.actions().dispatch(at('go'));
    await runtime.actions().dispatch(at('sec-act'));

    const oracle = simulate({ root: view, key: 'main' });

    expect(port.sent.map((call) => call.by === 'extension' && call.body)).toEqual([
      oracle.click('go'),
      oracle.click('sec-act'),
    ]);
  });

  it('refuses what a user does not act on, and what is not there', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root({ type: 'text', id: 'words', content: 'hi' }),
    });

    expect(await runtime.actions().dispatch(at('words'))).toEqual({
      sent: false,
      reason: 'not_interactive',
    });
    expect(await runtime.actions().dispatch(at('nope'))).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(port.sent).toEqual([]);
  });

  it('names the authored component when a stand-in for a component this version does not know is clicked', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root({
        type: 'chart',
        id: 'chart-1',
        fallback: button('fallback-go'),
        children: [button('hidden')],
      }),
    });

    await runtime.actions().dispatch(at('fallback-go'));

    expect(await runtime.actions().dispatch(at('hidden'))).toEqual({
      sent: false,
      reason: 'unknown_component',
    });
    expect(port.sent).toMatchObject([{ body: { component: 'chart-1' } }]);
  });
});

describe('a form', () => {
  const given = { title: 'ok', count: 2, note: '', on: false, tags: ['b'] };

  it('sends the values the user gave, the given ones only, as the oracle does', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(form) });

    for (const [field, value] of Object.entries(given)) {
      runtime.local().fill({ ...at('frm'), field, value });
    }

    expect(await runtime.actions().dispatch(at('frm'))).toEqual({ sent: true, outcome: 'ok' });

    const oracle = simulate({ root: form, key: 'main' });

    for (const [field, value] of Object.entries(given)) oracle.fill('frm', field, value);

    const body = oracle.submit('frm');

    expect(port.sent).toEqual([
      {
        by: 'extension',
        extension: 'build',
        action: 'save',
        body: { ...body, values: { title: 'ok', count: 2, on: false, tags: ['b'] } },
      },
    ]);
  });

  it('sends nothing for values its fields refuse, says why on each field, and keeps what was typed', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(form) });
    const actions = runtime.actions();

    runtime.local().fill({ ...at('frm'), field: 'title', value: 'far too long for this' });
    runtime.local().fill({ ...at('frm'), field: 'count', value: 0 });

    expect(await actions.dispatch(at('frm'))).toEqual({ sent: false, reason: 'invalid' });
    expect(port.sent).toEqual([]);
    expect(actions.state(at('frm'))).toEqual({
      status: 'error',
      fieldErrors: { title: 'at most 8 characters', count: 'at least 1' },
    });
    expect(runtime.local().read(at('frm'))).toMatchObject({ dirty: ['title', 'count'] });
    expect(runtime.diagnostics().actionsRefused).toBe(1);

    runtime.local().fill({ ...at('frm'), field: 'title', value: 'ok' });
    runtime.local().fill({ ...at('frm'), field: 'count', value: 3 });

    expect(await actions.dispatch(at('frm'))).toEqual({ sent: true, outcome: 'ok' });
    expect(actions.state(at('frm')).status).toBe('idle');
  });

  it('says a required field is required before anything is sent', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(form) });

    await runtime.actions().dispatch(at('frm'));

    expect(runtime.actions().state(at('frm')).fieldErrors).toEqual({ title: 'required' });
    expect(port.sent).toEqual([]);
  });
});

describe('a choice', () => {
  const choice = { type: 'choice', id: 'pick', options, action: save, multiple: { max: 2 } };

  it('sends the selection under the choice key, as the oracle does', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(choice) });

    await runtime.actions().dispatch({ ...at('pick'), selected: ['a', 'c'] });

    expect(port.sent.map((call) => call.by === 'extension' && call.body)).toEqual([
      simulate({ root: choice, key: 'main' }).choose('pick', ['a', 'c']),
    ]);
  });

  it('sends what the local state holds, and says the protocol’s words for a selection it refuses', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(choice) });
    const actions = runtime.actions();

    runtime.local().select({ ...at('pick'), values: ['a', 'b', 'c'] });

    expect(await actions.dispatch(at('pick'))).toEqual({ sent: false, reason: 'invalid' });
    expect(actions.state(at('pick'))).toEqual({
      status: 'error',
      error: 'select at most 2',
      fieldErrors: {},
    });
    expect(port.sent).toEqual([]);

    runtime.local().select({ ...at('pick'), values: ['a'] });
    await actions.dispatch(at('pick'));

    expect(port.sent).toMatchObject([{ body: { values: { selected: ['a'] } } }]);
    expect(runtime.local().read(at('pick'))).toEqual({ kind: 'choice', selected: undefined });
  });
});

describe('a table', () => {
  const table = (extras: object = {}): Record<string, unknown> =>
    sortableTable({
      paging: {
        next: { name: 'more', payload: { page: 2 } },
        prev: { name: 'less' },
        sortAction: save,
      },
      ...extras,
    });

  it('pages with the payload of the reference alone, naming the table', async () => {
    const { runtime, port, at } = startActionRuntime({ root: root(table()) });

    await runtime.actions().dispatch({ ...at('tbl'), page: 'next' });
    await runtime.actions().dispatch({ ...at('tbl'), page: 'prev' });

    expect(port.sent).toMatchObject([
      { action: 'more', body: { view: 'main', component: 'tbl', payload: { page: 2 } } },
      { action: 'less', body: { view: 'main', component: 'tbl' } },
    ]);
    expect(port.sent.map((call) => call.by === 'extension' && 'values' in call.body)).toEqual([
      false,
      false,
    ]);
  });

  it('sorts through its sortAction with the column and a direction that reverses the view’s own', async () => {
    const { runtime, port, put, at } = startActionRuntime({ root: root(table()) });

    await runtime.actions().dispatch({ ...at('tbl'), sortBy: 'name' });
    put(root(table({ sort: { by: 'name', dir: 'asc' } })));
    await runtime.actions().dispatch({ ...at('tbl'), sortBy: 'name' });

    expect(port.sent).toMatchObject([
      { action: 'save', body: { component: 'tbl', values: { by: 'name', dir: 'asc' } } },
      { action: 'save', body: { component: 'tbl', values: { by: 'name', dir: 'desc' } } },
    ]);
  });

  it('refuses a sort by a column that does not sort, a table that has no such action, and a gesture it has not', async () => {
    const { paging, ...withoutPaging } = table();
    const { runtime, port, at } = startActionRuntime({
      root: root(table(), { ...withoutPaging, id: 'bare' }),
    });

    expect(paging).toBeDefined();
    const actions = runtime.actions();

    expect(await actions.dispatch({ ...at('tbl'), sortBy: 'size' })).toEqual({
      sent: false,
      reason: 'invalid',
    });
    expect(actions.state(at('tbl'))).toMatchObject({ error: 'invalid input' });
    expect(await actions.dispatch({ ...at('bare'), sortBy: 'name' })).toEqual({
      sent: false,
      reason: 'not_interactive',
    });
    expect(await actions.dispatch({ ...at('bare'), page: 'next' })).toEqual({
      sent: false,
      reason: 'not_interactive',
    });
    expect(await actions.dispatch(at('tbl'))).toEqual({ sent: false, reason: 'not_interactive' });
    expect(port.sent).toEqual([]);
  });

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty', 'sortAction', 'NEXT', '', 7])(
    'refuses the page %j as not_interactive, whatever the table’s prototype or paging holds',
    async (page) => {
      const { runtime, port, at } = startActionRuntime({ root: root(table()) });
      const asked = { ...at('tbl'), page } as unknown as Parameters<
        ReturnType<typeof runtime.actions>['dispatch']
      >[0];

      expect(await runtime.actions().dispatch(asked)).toEqual({
        sent: false,
        reason: 'not_interactive',
      });
      expect(port.sent).toEqual([]);
    },
  );

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty', 'size', ''])(
    'refuses a sort by %j, which names no column that sorts, as invalid',
    async (sortBy) => {
      const { runtime, port, at } = startActionRuntime({ root: root(table()) });

      expect(await runtime.actions().dispatch({ ...at('tbl'), sortBy })).toEqual({
        sent: false,
        reason: 'invalid',
      });
      expect(port.sent).toEqual([]);
    },
  );
});
