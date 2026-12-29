import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import {
  componentsOf,
  presentedText,
  presentedViewProblems,
} from '../../testing/presented-view.fake.js';
import { storedCommandCall } from '../../testing/presenter-items.fake.js';
import { presentRunningToolCall, presentToolCall } from '../present-tool-call.utils.js';
import { presenterActionProblems } from '../../testing/presenter-guards.fake.js';
import type { RunningToolCall } from '../presenters.types.js';

const commandNode = nodeIdSchema.parse('cmd-1');
const started = {
  id: storedCommandCall().id,
  name: 'run_command',
  description: 'Run the unit tests',
};

describe('presentRunningToolCall', () => {
  it('is the card of the call that will complete: the same key and surface, so the item replaces it', () => {
    const running = presentRunningToolCall({ started, context: { node: commandNode } });
    const completed = presentToolCall({
      item: storedCommandCall(),
      context: { node: commandNode },
    });

    expect(running).toMatchObject({
      owner: { by: 'harness' },
      key: completed.key,
      surface: 'transcript',
    });
    expect(presentedViewProblems(running)).toEqual([]);
    expect(presentedText(running)).toContain('running');
  });

  it('binds a followed log to the node of a command, never holding its output', () => {
    const view = presentRunningToolCall({ started, context: { node: commandNode } });
    const [log] = componentsOf({ root: view.root, type: 'log' });

    expect(log).toMatchObject({ source: { kind: 'node-output', node: 'cmd-1' }, follow: true });
    expect(log).not.toHaveProperty('lines');
  });

  it('offers cancel-node for the node, and only a harness action of the closed table', () => {
    const view = presentRunningToolCall({ started, context: { node: commandNode } });

    expect(componentsOf({ root: view.root, type: 'button' })).toHaveLength(1);
    expect(presenterActionProblems(view.root)).toEqual([]);
  });

  it('says it is working, with nothing to cancel, before the command’s node is known', () => {
    const view = presentRunningToolCall({ started });

    expect(componentsOf({ root: view.root, type: 'log' })).toEqual([]);
    expect(componentsOf({ root: view.root, type: 'button' })).toEqual([]);
    expect(presentedText(view)).toContain('Working');
  });

  it('draws a tool that is not a command with no log', () => {
    const view = presentRunningToolCall({
      started: { ...started, name: 'read_file' },
      context: { node: commandNode },
    });

    expect(componentsOf({ root: view.root, type: 'log' })).toEqual([]);
  });

  it('never throws, whatever it is given: a view that says it could not be shown', () => {
    const hostile: RunningToolCall = {
      get id(): RunningToolCall['id'] {
        throw new TypeError('boom');
      },
      name: 'run_command',
      description: '',
    };
    const view = presentRunningToolCall({ started: hostile });

    expect(presentedViewProblems(view)).toEqual([]);
    expect(view.key).toBe('tool-call.unknown');
  });
});
