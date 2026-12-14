import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { HarnessCall, PortCall } from '../action/action.types.js';
import type { Fixture } from '../conformance/conformance.types.js';
import {
  action,
  button,
  click,
  fill,
  form,
  interactionFixture,
  reaches,
  stack,
  submit,
} from './interaction-build.fake.js';

/**
 * The fixtures of who an action reaches: a view that names an extension in its body is never held,
 * an extension's action reaches its owner whatever the action is named or its payload says, and a
 * harness view reaches the closed table and nothing else.
 */
export function ownerInteractionFixtures(): Fixture[] {
  const approval = { approval: 'ap-1', response: { decision: 'approve' } };
  const node = nodeIdSchema.parse('agent-3');
  const harnessCall = (call: HarnessCall): PortCall => ({ by: 'harness', call });
  const approve: HarnessCall = {
    name: 'answer-approval',
    approval: 'ap-1',
    response: { decision: 'approve' },
  };
  const harnessView = stack(
    button('approve', action('answer-approval', approval)),
    button('cancel', action('cancel-node', { node: 'agent-2' })),
    button('halt', action('stop')),
    button('format', action('format-disk')),
    form(
      'say',
      [{ name: 'text', label: 'Text', kind: 'text', required: true }],
      action('message-node', { node: 'agent-3' }),
    ),
  );

  return [
    interactionFixture({
      name: 'owner/forged-extension-in-view-body',
      covers: ['interaction/owner'],
      owner: 'notes',
      root: stack(button('go', { name: 'save', extension: 'other' })),
      steps: [{ do: click('go'), expect: { blocked: 'unknown_component' } }],
    }),
    interactionFixture({
      name: 'owner/extension-name-comes-from-the-owner',
      covers: ['interaction/owner'],
      owner: 'notes',
      root: stack(button('go', action('stop', { extension: 'other', by: 'harness' }))),
      steps: [
        {
          do: click('go'),
          expect: {
            sent: reaches({
              action: 'stop',
              component: 'go',
              extension: 'notes',
              more: { payload: { extension: 'other', by: 'harness' } },
            }),
          },
        },
      ],
      text: ['go'],
    }),
    interactionFixture({
      name: 'owner/harness-reaches-the-closed-table',
      covers: ['interaction/owner', 'interaction/harness-actions'],
      owner: 'harness',
      root: harnessView,
      steps: [
        {
          do: click('approve'),
          expect: { sent: harnessCall(approve) },
        },
        {
          do: click('cancel'),
          expect: {
            sent: harnessCall({ name: 'cancel-node', node: nodeIdSchema.parse('agent-2') }),
          },
        },
        { do: click('halt'), expect: { sent: harnessCall({ name: 'stop' }) } },
        { do: click('format'), expect: { blocked: 'unknown_harness_action' } },
        { do: fill('say', 'text', 'hello'), expect: {} },
        {
          do: submit('say'),
          expect: { sent: harnessCall({ name: 'message-node', node, text: 'hello' }) },
        },
      ],
      text: ['approve'],
    }),
  ];
}
