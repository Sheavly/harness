import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ActionPort, HarnessActionName, HarnessCall } from '../action.types.js';
import { HARNESS_ACTIONS } from '../harness-actions.constants.js';
import { isHarnessActionName, parseHarnessCall } from '../harness-actions.validator.js';

const approve = { decision: 'approve' };

describe('the closed harness action table', () => {
  it('lists the four actions that have a route, in a fixed order', () => {
    expect([...HARNESS_ACTIONS]).toEqual([
      'answer-approval',
      'cancel-node',
      'message-node',
      'stop',
    ]);
  });

  it('types a name only from the table and a call by name', () => {
    expectTypeOf<HarnessActionName>().toEqualTypeOf<HarnessCall['name']>();
    // @ts-expect-error a name outside the table is not a HarnessActionName
    const outside: HarnessActionName = 'format-disk';

    expect(outside).toBe('format-disk');
  });

  it('types the port with one params object per method', () => {
    expectTypeOf<ActionPort['harness']>().parameter(0).toHaveProperty('call');
    expectTypeOf<ActionPort['extension']>().parameter(0).toHaveProperty('extension');
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'format-disk', '', 'Stop'])(
    'refuses %j as a name and never reads a prototype key',
    (name) => {
      expect(isHarnessActionName(name)).toBe(false);
      expect(parseHarnessCall({ name, payload: undefined, values: undefined })).toBeUndefined();
    },
  );
});

describe('parseHarnessCall', () => {
  it('builds answer-approval from the payload only', () => {
    expect(
      parseHarnessCall({
        name: 'answer-approval',
        payload: { approval: 'ap-1', response: approve },
        values: undefined,
      }),
    ).toEqual({ name: 'answer-approval', approval: 'ap-1', response: approve });
  });

  it.each([
    { approval: 'ap-1', response: { decision: 'maybe' } },
    { approval: 'ap-1' },
    { approval: 'ap-1', response: approve, extra: 1 },
    { approval: 7, response: approve },
  ])('refuses an answer-approval payload that is not exact: %j', (payload) => {
    expect(parseHarnessCall({ name: 'answer-approval', payload, values: undefined })).toBe(
      undefined,
    );
  });

  it('takes the message of a skip_with_message answer from the one typed field', () => {
    const payload = { approval: 'ap-1', response: { decision: 'skip_with_message' } };

    expect(
      parseHarnessCall({ name: 'answer-approval', payload, values: { message: 'use git status' } }),
    ).toEqual({
      name: 'answer-approval',
      approval: 'ap-1',
      response: { decision: 'skip_with_message', message: 'use git status' },
    });
  });

  it.each([
    { values: undefined },
    { values: { message: '   ' } },
    { values: { message: 'x', decision: 'approve' } },
    { values: { text: 'x' } },
  ])('refuses a skip_with_message answer without exactly a message: %j', ({ values }) => {
    const payload = { approval: 'ap-1', response: { decision: 'skip_with_message' } };

    expect(parseHarnessCall({ name: 'answer-approval', payload, values })).toBeUndefined();
  });

  it('never lets a typed value change the decision of another answer', () => {
    const payload = { approval: 'ap-1', response: approve };

    expect(
      parseHarnessCall({ name: 'answer-approval', payload, values: { message: 'x' } }),
    ).toBeUndefined();
  });

  it('builds cancel-node and stop', () => {
    expect(
      parseHarnessCall({ name: 'cancel-node', payload: { node: 'agent-2' }, values: undefined }),
    ).toEqual({ name: 'cancel-node', node: 'agent-2' });
    expect(parseHarnessCall({ name: 'stop', payload: undefined, values: undefined })).toEqual({
      name: 'stop',
    });
    expect(parseHarnessCall({ name: 'stop', payload: {}, values: undefined })).toEqual({
      name: 'stop',
    });
  });

  it('refuses a node id that is not a node id, and stop with an argument', () => {
    expect(
      parseHarnessCall({ name: 'cancel-node', payload: { node: 'Not A Node' }, values: undefined }),
    ).toBeUndefined();
    expect(
      parseHarnessCall({ name: 'stop', payload: { now: true }, values: undefined }),
    ).toBeUndefined();
    expect(
      parseHarnessCall({ name: 'stop', payload: undefined, values: { a: 1 } }),
    ).toBeUndefined();
  });

  it('takes the node of message-node from the payload and the text from the values', () => {
    expect(
      parseHarnessCall({
        name: 'message-node',
        payload: { node: 'agent-1' },
        values: { text: 'hi' },
      }),
    ).toEqual({ name: 'message-node', node: 'agent-1', text: 'hi' });
  });

  it('never lets a value pick the node, and refuses an empty or extra text field', () => {
    const payload = { node: 'agent-1' };

    expect(
      parseHarnessCall({ name: 'message-node', payload, values: { text: 'hi', node: 'agent-9' } }),
    ).toBeUndefined();
    expect(
      parseHarnessCall({ name: 'message-node', payload, values: { text: '' } }),
    ).toBeUndefined();
    expect(parseHarnessCall({ name: 'message-node', payload, values: undefined })).toBeUndefined();
    expect(
      parseHarnessCall({ name: 'message-node', payload: undefined, values: { text: 'hi' } }),
    ).toBeUndefined();
  });

  it('refuses an array or a null where an object is taken', () => {
    expect(
      parseHarnessCall({ name: 'cancel-node', payload: [], values: undefined }),
    ).toBeUndefined();
    expect(
      parseHarnessCall({ name: 'cancel-node', payload: null, values: undefined }),
    ).toBeUndefined();
  });
});
