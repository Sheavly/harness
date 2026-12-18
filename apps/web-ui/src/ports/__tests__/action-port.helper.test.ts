import { describe, expect, it } from 'vitest';
import { InvalidParamError } from '@sheavly/client/errors/invalid-param.errors';
import { fakeServer, clientOn } from '@sheavly/client/testing/fake-server.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import type { HarnessActionName, HarnessCall } from '@sheavly/ui-runtime/action/action.types';
import { HARNESS_ACTIONS } from '@sheavly/ui-runtime/action/harness-actions.constants';
import { hangingClient } from '../../testing/hanging-client.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { actionPortOf } from '../action-port.helper.js';

const signal = new AbortController().signal;
const invocation = actionInvocationSchema.parse({ view: 'build', component: 'save' });
const NODE = nodeIdSchema.parse('agent-1');

/** One call of each action of the table: a name added to the table without one fails to compile. */
const CALL_OF: Record<HarnessActionName, HarnessCall> = {
  'answer-approval': {
    name: 'answer-approval',
    approval: approvalIdSchema.parse('ap-1'),
    response: { decision: 'approve' },
  },
  'cancel-node': { name: 'cancel-node', node: NODE },
  'message-node': { name: 'message-node', node: NODE, text: 'hello' },
  stop: { name: 'stop' },
};

/** A port over a fake server that answers `handlers`, and the calls the server got. */
function portOn(handlers: FakeHandlers) {
  const server = fakeServer(handlers);

  return { port: actionPortOf({ client: clientOn(server), id: SCRIPTED_ID }), server };
}

/** The routes the server was called on, with what each took. */
const reached = (server: ReturnType<typeof fakeServer>) =>
  server.calls.map(({ name, call }) => [name, call.params, call.body]);

describe('actionPortOf: an extension action', () => {
  it('sends the invocation the runtime built to the extension that owns the view', async () => {
    const { port, server } = portOn({ callExtensionAction: () => ({ saved: true }) });
    const body = actionInvocationSchema.parse({
      view: 'build',
      component: 'save',
      values: { title: 'x' },
    });

    expect(await port.extension({ extension: 'build', action: 'save', body, signal })).toEqual({
      saved: true,
    });
    expect(reached(server)).toEqual([
      ['callExtensionAction', { id: SCRIPTED_ID, extension: 'build', action: 'save' }, body],
    ]);
  });

  it.each([
    [400, 'bad_request'],
    [404, 'not_found'],
    [500, 'internal'],
  ] as const)(
    'rejects with the client’s own refusal for a %s, status and text as they are',
    async (status, code) => {
      const message = 'values.title: required; the secret path /srv/key';
      const { port } = portOn({
        callExtensionAction: () => ({ refuse: { status, code, message } }),
      });

      await expect(
        port.extension({ extension: 'build', action: 'save', body: invocation, signal }),
      ).rejects.toMatchObject({ name: 'RefusedError', status, code, message });
    },
  );

  it('rejects, and sends nothing, for an extension or action name the client refuses', async () => {
    const { port, server } = portOn({ callExtensionAction: () => null });

    await expect(
      port.extension({ extension: '../x', action: 'save', body: invocation, signal }),
    ).rejects.toBeInstanceOf(InvalidParamError);
    await expect(
      port.extension({ extension: 'build', action: 'Save It', body: invocation, signal }),
    ).rejects.toBeInstanceOf(InvalidParamError);
    expect(server.calls).toEqual([]);
  });

  it('lets go of the request when the signal aborts, as the runtime does on close', async () => {
    const { client, expectLetGoOnAbort } = hangingClient();
    const port = actionPortOf({ client, id: SCRIPTED_ID });

    await expectLetGoOnAbort((signal) =>
      port.extension({ extension: 'build', action: 'save', body: invocation, signal }),
    );
  });
});

describe('actionPortOf: the closed harness table', () => {
  it('answers an approval with its response', async () => {
    const { port, server } = portOn({ answerApproval: () => undefined });
    const approval = approvalIdSchema.parse('ap-1');

    await port.harness({
      call: { name: 'answer-approval', approval, response: { decision: 'approve' } },
      signal,
    });
    expect(reached(server)).toEqual([
      [
        'answerApproval',
        { id: SCRIPTED_ID, approval: 'ap-1' },
        { response: { decision: 'approve' } },
      ],
    ]);
  });

  it('cancels a node and gives back whether it ended', async () => {
    const { port, server } = portOn({ cancelNode: () => ({ ended: true }) });

    expect(await port.harness({ call: { name: 'cancel-node', node: NODE }, signal })).toEqual({
      ended: true,
    });
    expect(reached(server)).toEqual([
      ['cancelNode', { id: SCRIPTED_ID, node: 'agent-1' }, undefined],
    ]);
  });

  it('messages a node with the text', async () => {
    const { port, server } = portOn({ messageNode: () => undefined });

    await port.harness({ call: { name: 'message-node', node: NODE, text: 'hello' }, signal });
    expect(reached(server)).toEqual([
      ['messageNode', { id: SCRIPTED_ID, node: 'agent-1' }, { text: 'hello' }],
    ]);
  });

  it('stops the prompt', async () => {
    const { port, server } = portOn({ stopPrompt: () => undefined });

    await port.harness({ call: { name: 'stop' }, signal });
    expect(reached(server)).toEqual([['stopPrompt', { id: SCRIPTED_ID }, undefined]]);
  });

  it('maps every action of the table to exactly one route, and none to an extension', async () => {
    const answers: FakeHandlers = {
      answerApproval: () => undefined,
      cancelNode: () => ({ ended: false }),
      messageNode: () => undefined,
      stopPrompt: () => undefined,
    };
    const routes: string[] = [];

    for (const name of HARNESS_ACTIONS) {
      const { port, server } = portOn(answers);

      await port.harness({ call: CALL_OF[name], signal });
      expect(server.calls).toHaveLength(1);
      routes.push(server.calls[0]?.name ?? '');
    }

    expect(routes).toEqual(['answerApproval', 'cancelNode', 'messageNode', 'stopPrompt']);
  });

  it('rejects with the client’s refusal for a node that has ended', async () => {
    const { port } = portOn({
      cancelNode: () => ({ refuse: { status: 409, code: 'node_ended', message: 'gone' } }),
    });

    await expect(
      port.harness({ call: { name: 'cancel-node', node: NODE }, signal }),
    ).rejects.toMatchObject({ name: 'RefusedError', status: 409, code: 'node_ended' });
  });
});
