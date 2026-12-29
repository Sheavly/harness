import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { parseHarnessCall } from '../../action/harness-actions.validator.js';
import {
  componentsOf,
  presentedText,
  presentedViewProblems,
} from '../../testing/presented-view.fake.js';
import {
  storedCommandCall,
  storedEditCall,
  storedInterruptedCall,
  storedLaunchedTaskCall,
  storedOmittedResultCall,
  toolCallItem,
} from '../../testing/presenter-items.fake.js';
import { presentToolCall } from '../present-tool-call.utils.js';

const commandNode = nodeIdSchema.parse('cmd-1');
const header = { callId: 'call_9', name: 'edit_file', description: 'edit', turn: 1 };
const call = (more: object) =>
  toolCallItem({
    kind: 'tool_call',
    id: '10000000-0000-4000-8000-0000000000bb',
    ...header,
    reason: 'completed',
    ...more,
  });

describe('presentToolCall', () => {
  it.each([
    ['a command with its result', storedCommandCall()],
    ['a result left out', storedOmittedResultCall()],
    ['a launched task', storedLaunchedTaskCall()],
    ['an edit', storedEditCall()],
    ['an interrupted call', storedInterruptedCall()],
  ])('is a transcript view of %s owned by the harness, valid on the wire', (_name, item) => {
    const view = presentToolCall({ item, context: { node: commandNode } });

    expect(view).toMatchObject({
      owner: { by: 'harness' },
      key: `tool-call.${item.id}`,
      surface: 'transcript',
    });
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('binds a run_command log to the node output and never inlines the output', () => {
    const item = storedCommandCall();
    const view = presentToolCall({ item, context: { node: commandNode } });
    const [log] = componentsOf({ root: view.root, type: 'log' });

    expect(log).toMatchObject({ source: { kind: 'node-output', node: 'cmd-1' } });
    expect(log).not.toHaveProperty('lines');
    expect(JSON.stringify(view.root)).not.toContain('Tests 12 passed');
    expect(presentedText(view)).toContain('npm test -- --run');
  });

  it('draws no link to the node: a UI shows a link’s destination, which for a node is an internal address', () => {
    for (const view of [
      presentToolCall({ item: storedCommandCall(), context: { node: commandNode } }),
      presentToolCall({ item: storedLaunchedTaskCall() }),
    ]) {
      expect(componentsOf({ root: view.root, type: 'link' })).toEqual([]);
      expect(presentedText(view)).not.toContain('node:');
    }
  });

  it('says a command has no output here when no node is known, and still never inlines it', () => {
    const view = presentToolCall({ item: storedCommandCall() });

    expect(componentsOf({ root: view.root, type: 'log' })).toEqual([]);
    expect(presentedText(view)).toContain('Its output is not bound');
    expect(JSON.stringify(view.root)).not.toContain('Tests 12 passed');
  });

  it('binds a launched task to its own node, follows it while it runs, and offers cancel-node', () => {
    const view = presentToolCall({ item: storedLaunchedTaskCall() });
    const [log] = componentsOf({ root: view.root, type: 'log' });
    const [cancel] = componentsOf({ root: view.root, type: 'button' });

    expect(log).toMatchObject({ source: { kind: 'node-output', node: 'task-3' }, follow: true });
    expect(cancel).toMatchObject({ id: 'cancel', action: { name: 'cancel-node' } });
    expect(
      parseHarnessCall({
        name: 'cancel-node',
        payload: cancel?.action.payload,
        values: undefined,
      }),
    ).toEqual({ name: 'cancel-node', node: 'task-3' });
  });

  it('offers nothing to cancel once the task has ended, and stops following', () => {
    const view = presentToolCall({
      item: call({
        name: 'run_command',
        task: {
          info: {
            id: 't9',
            command: 'x',
            description: 'x',
            kind: 'task',
            status: 'completed',
            startedAt: 1,
            output: '',
          },
          nodeId: 'task-9',
          durationMs: 1,
        },
      }),
    });

    expect(componentsOf({ root: view.root, type: 'button' })).toEqual([]);
    expect(componentsOf({ root: view.root, type: 'log' })[0]).toMatchObject({ follow: false });
  });

  it('says how large a result was when it was left out, and shows no result', () => {
    const text = presentedText(presentToolCall({ item: storedOmittedResultCall() }));

    expect(text).toContain('2400000 characters');
    expect(text).not.toContain('Result');
  });

  it('shows another tool’s result as prose, through the same markdown rule', () => {
    const view = presentToolCall({
      item: call({ result: { content: '**Edited** `a.ts`', isError: false, durationMs: 3 } }),
    });

    expect(presentedText(view)).toContain('Edited');
    expect(JSON.stringify(view.root)).not.toContain('"markdown"');
  });

  it('shows a result the markdown rule refuses as plain text with a note', () => {
    const view = presentToolCall({
      item: call({ result: { content: `${'> '.repeat(40)}x`, isError: false, durationMs: 3 } }),
    });

    expect(presentedViewProblems(view)).toEqual([]);
    expect(presentedText(view)).toContain('Shown as plain text');
  });

  it('says how the call ended, whatever its result says', () => {
    expect(presentedText(presentToolCall({ item: storedInterruptedCall() }))).toContain(
      'interrupted',
    );
    expect(
      presentedText(
        presentToolCall({
          item: call({ result: { content: 'no', isError: true, durationMs: 1 } }),
        }),
      ),
    ).toContain('error');
  });

  it('collapses the input and says when it was left out or cut', () => {
    const big = call({
      input: { text: 'x'.repeat(20_000) },
      result: { content: 'ok', isError: false, durationMs: 1 },
    });
    const view = presentToolCall({ item: big });
    const sections = componentsOf({ root: view.root, type: 'section' });

    expect(sections.find(({ id }) => id === 'input')).toMatchObject({ collapsible: 'closed' });
    expect(presentedText(view)).toContain('is cut');
    expect(
      presentedText(presentToolCall({ item: call({ omitted: { input: 90_000 } }) })),
    ).toContain('input was too large to keep (90000 characters)');
  });

  it('shows a title a model wrote as one safe line, cut with a mark', () => {
    const view = presentToolCall({
      item: call({ name: 'edit\u202efile', description: `${'d'.repeat(250)}\nsecond line` }),
    });
    const [card] = componentsOf({ root: view.root, type: 'section' });

    expect(card?.title).toContain('⟦U+202E⟧');
    expect(card?.title).not.toContain('\n');
    expect(card?.title).toContain('…');
  });
  it.each([
    ['running', 'running', false],
    ['completed', 'done', false],
    ['failed', 'failed', false],
    ['cancelled', 'cancelled', false],
  ])(
    'says a launched task that is %s as %s, with Cancel only while it runs',
    (status, word, _x) => {
      const launched = storedLaunchedTaskCall();
      const item = toolCallItem({
        ...launched,
        task: { ...launched.task, info: { ...launched.task?.info, status } },
      });
      const view = presentToolCall({ item });
      const text = presentedText(view);

      expect(text).toContain(word);
      expect(text).not.toContain('task ' + word);
      expect(componentsOf({ root: view.root, type: 'button' }).length > 0).toBe(
        status === 'running',
      );
    },
  );

  it('shows no duration while a task runs, and a human one once it has finished', () => {
    const launched = storedLaunchedTaskCall();
    const withStatus = (status: string, durationMs: number) =>
      presentedText(
        presentToolCall({
          item: toolCallItem({
            ...launched,
            task: { ...launched.task, durationMs, info: { ...launched.task?.info, status } },
          }),
        }),
      );

    expect(withStatus('running', 15523.398654999997)).not.toContain('Took');
    expect(withStatus('completed', 15523.398654999997)).toContain('Took');
    expect(withStatus('completed', 15523.398654999997)).toContain('15.5 s');
    expect(withStatus('completed', 87.4)).toContain('87 ms');
    expect(withStatus('completed', 125_000)).toContain('2 min 5 s');
    expect(withStatus('completed', 15523.398654999997)).not.toContain('398654');
  });
});
