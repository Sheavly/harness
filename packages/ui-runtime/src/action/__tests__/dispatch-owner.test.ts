import { describe, expect, it } from 'vitest';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { buttonOf, stackOf } from '../../testing/interaction-views.fake.js';

const button = (id: string, action: object) => buttonOf({ id, action });
const root = stackOf;

/** A runtime holding a button `go` that calls `action`, owned by `owner`, and the click of it. */
async function clickGo(params: { action: object; owner: string }) {
  const { runtime, port, at } = startActionRuntime({
    root: root(button('go', params.action)),
    owner: params.owner,
  });

  return { runtime, port, result: await runtime.actions().dispatch(at('go')) };
}

describe('the extension an action is sent to comes only from the stamped owner', () => {
  it.each([
    ['an extension name', { name: 'save', extension: 'other' }],
    ['an owner', { name: 'save', owner: { by: 'harness' } }],
    ['a harness flag', { name: 'save', by: 'harness' }],
  ])('never holds a view whose action reference carries %s', async (_, action) => {
    const { runtime, port, result } = await clickGo({ action, owner: 'notes' });

    expect(runtime.diagnostics().invalidEvents).toBe(1);
    expect(result).toEqual({ sent: false, reason: 'unknown_component' });
    expect(port.sent).toEqual([]);
  });

  it('copies a payload that names another extension or the harness as plain data, and still calls the owner', async () => {
    const payload = { extension: 'other', by: 'harness', owner: { by: 'harness' }, name: 'stop' };
    const { port } = await clickGo({ action: { name: 'save', payload }, owner: 'notes' });

    expect(port.sent).toEqual([
      {
        by: 'extension',
        extension: 'notes',
        action: 'save',
        body: { view: 'main', component: 'go', payload },
      },
    ]);
  });

  it('names the view by its stamped key and the component by its own id, whatever a payload says', async () => {
    const payload = { view: 'forged-view', component: 'forged-component' };
    const { port } = await clickGo({ action: { name: 'save', payload }, owner: 'notes' });

    expect(port.sent).toMatchObject([{ body: { view: 'main', component: 'go', payload } }]);
  });

  it.each(['stop', 'answer-approval', 'cancel-node', 'message-node'])(
    'sends an extension’s action named %s to the extension and never to the harness',
    async (name) => {
      const { port } = await clickGo({ action: { name }, owner: 'notes' });

      expect(port.sent).toMatchObject([{ by: 'extension', extension: 'notes', action: name }]);
    },
  );
});

describe('a view owned by the harness reaches the closed table and nothing else', () => {
  it.each([
    'save',
    'constructor',
    'tostring',
    'hasownproperty',
    'proto',
    'format-disk',
    'answer-prompt',
  ])(
    'refuses the name %s, which the table does not hold, and never calls the port',
    async (name) => {
      const { port, result } = await clickGo({ action: { name }, owner: 'harness' });

      expect(result).toEqual({ sent: false, reason: 'unknown_harness_action' });
      expect(port.sent).toEqual([]);
    },
  );

  it('sends the four actions of the table as calls with their arguments checked', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root(
        button('approve', {
          name: 'answer-approval',
          payload: { approval: 'ap-1', response: { decision: 'approve' } },
        }),
        button('cancel', { name: 'cancel-node', payload: { node: 'agent-2' } }),
        button('halt', { name: 'stop' }),
        {
          type: 'form',
          id: 'say',
          fields: [{ name: 'text', label: 'Text', kind: 'text', required: true }],
          submit: { label: 'Send', action: { name: 'message-node', payload: { node: 'agent-3' } } },
        },
      ),
      owner: 'harness',
    });
    const actions = runtime.actions();

    await actions.dispatch(at('approve'));
    await actions.dispatch(at('cancel'));
    await actions.dispatch(at('halt'));
    runtime.local().fill({ ...at('say'), field: 'text', value: 'hello' });
    await actions.dispatch(at('say'));

    expect(port.sent).toEqual([
      {
        by: 'harness',
        call: { name: 'answer-approval', approval: 'ap-1', response: { decision: 'approve' } },
      },
      { by: 'harness', call: { name: 'cancel-node', node: 'agent-2' } },
      { by: 'harness', call: { name: 'stop' } },
      { by: 'harness', call: { name: 'message-node', node: 'agent-3', text: 'hello' } },
    ]);
  });

  it('refuses arguments the entry does not take, and a value that tries to pick the node', async () => {
    const { runtime, port, at } = startActionRuntime({
      root: root(
        button('bad-approval', { name: 'answer-approval', payload: { approval: 'ap-1' } }),
        button('extra', { name: 'stop', payload: { now: true } }),
        {
          type: 'form',
          id: 'say',
          fields: [
            { name: 'text', label: 'Text', kind: 'text' },
            { name: 'node', label: 'Node', kind: 'text' },
          ],
          submit: { label: 'Send', action: { name: 'message-node', payload: { node: 'agent-3' } } },
        },
      ),
      owner: 'harness',
    });
    const actions = runtime.actions();

    runtime.local().fill({ ...at('say'), field: 'text', value: 'hello' });
    runtime.local().fill({ ...at('say'), field: 'node', value: 'agent-9' });

    for (const id of ['bad-approval', 'extra', 'say']) {
      expect(await actions.dispatch(at(id))).toEqual({
        sent: false,
        reason: 'unknown_harness_action',
      });
    }

    expect(port.sent).toEqual([]);
  });
});
