import { describe, expect, it } from 'vitest';
import { usageSnapshot } from '@sheavly/client/testing/frames.fake';
import { usageSnapshotSchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { componentsOf, presentedText } from '@sheavly/ui-runtime/testing/presented-view.fake';
import {
  callStarted,
  commandNode,
  itemEntry,
  mainAgent,
  manualScheduler,
  recordingSink,
  replyGrew,
  replyStarted,
  runDone,
  runStarted,
  treeEntryOf,
  treeOf,
  uuidOf,
} from '../../testing/transcript-events.fake.js';
import type { TranscriptSummary } from '../conversation.types.js';
import { TranscriptProjector } from '../transcript-projector.service.js';

function projectorWithRecording() {
  const recording = recordingSink();
  const timer = manualScheduler();
  const summaries: TranscriptSummary[] = [];
  const projector = new TranscriptProjector({
    sink: recording.sink,
    schedule: timer.schedule,
    onSummary: (summary) => summaries.push(summary),
  });

  return { ...recording, ...timer, projector, summaries };
}

/** A replay of `count` replies, one entry each, as a long conversation is read. */
function replay(projector: TranscriptProjector, count: number) {
  for (let n = 1; n <= count; n += 1) {
    projector.takeEntry(itemEntry({ n, item: reply(n, `reply ${String(n)}`) }));
  }
}

const reply = (n: number, text: string) => ({
  kind: 'message',
  id: uuidOf(n),
  text,
  reason: 'completed',
});

describe('the transcript projector: a reply', () => {
  it('draws nothing until its flush, then one view for all the deltas that came before it', () => {
    const { projector, placed, view, runAll, waiting } = projectorWithRecording();

    projector.takeLive(replyStarted(uuidOf(1)));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 0, text: 'Hel' }));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 3, text: 'lo' }));

    expect(placed).toHaveLength(0);
    expect(waiting()).toBe(1);

    runAll();

    expect(placed).toHaveLength(1);
    expect(presentedText(view(`message.${uuidOf(1)}`))).toContain('Hello');
  });

  it('takes only the text it lacks when a delta repeats what it has, and ignores one that leaves a gap', () => {
    const { projector, view, runAll } = projectorWithRecording();

    projector.takeLive(replyStarted(uuidOf(1)));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 0, text: 'abc' }));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 1, text: 'bcd' }));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 9, text: 'zzz' }));
    runAll();

    expect(presentedText(view(`message.${uuidOf(1)}`))).toContain('abcd');
    expect(presentedText(view(`message.${uuidOf(1)}`))).not.toContain('zzz');
  });

  it('is replaced under the same key by the item that completes it, in its place in the order', () => {
    const { projector, of, view, runAll } = projectorWithRecording();

    projector.takeLive(replyStarted(uuidOf(1)));
    projector.takeLive(replyGrew({ itemId: uuidOf(1), offset: 0, text: 'par' }));
    runAll();
    projector.takeEntry(itemEntry({ n: 2, order: 9, item: reply(1, 'The whole reply') }));
    runAll();

    const drawn = of(`message.${uuidOf(1)}`);

    expect(drawn).toHaveLength(2);
    expect(presentedText(view(`message.${uuidOf(1)}`))).toContain('The whole reply');
    expect(view(`message.${uuidOf(1)}`).owner).toEqual({ by: 'harness' });
  });

  it('presents one view for a delta however long the transcript is: the cost is not the transcript’s', () => {
    const { projector, placed, runAll } = projectorWithRecording();

    replay(projector, 300);

    runAll();

    const drawnBefore = placed.length;

    projector.takeLive(replyStarted(uuidOf(900)));
    runAll();

    for (let offset = 0; offset < 400; offset += 1) {
      projector.takeLive(replyGrew({ itemId: uuidOf(900), offset, text: 'x' }));
    }

    runAll();

    // The new reply, once, for all of its 400 deltas (it is not drawn while it holds no text): no other view is touched.
    expect(placed.length - drawnBefore).toBe(1);
  });
});

describe('the transcript projector: the window', () => {
  it('draws the newest 192 items of a replay and counts the rest, and each as one view', () => {
    const { projector, placed, withdrawn, runAll, summaries } = projectorWithRecording();

    replay(projector, 300);

    runAll();

    expect(placed).toHaveLength(192);
    expect(withdrawn).toEqual([]);
    expect(placed.map(({ view }) => view.key)).not.toContain(`message.${uuidOf(1)}`);
    expect(placed.map(({ view }) => view.key)).toContain(`message.${uuidOf(300)}`);
    expect(summaries.at(-1)?.leftOut).toBe(108);
  });

  it('takes the oldest drawn view away when a newer item pushes it out', () => {
    const { projector, withdrawn, runAll } = projectorWithRecording();

    for (let n = 1; n <= 192; n += 1) {
      projector.takeEntry(itemEntry({ n, item: reply(n, `reply ${String(n)}`) }));
    }

    runAll();
    projector.takeEntry(itemEntry({ n: 193, item: reply(193, 'the newest') }));
    runAll();

    expect(withdrawn).toEqual([`message.${uuidOf(1)}`]);
  });
});

describe('the transcript projector: tool calls', () => {
  it('draws a running call, binds its log to the command node once the tree has it, and the item replaces it', () => {
    const { projector, view, runAll } = projectorWithRecording();
    const key = `tool-call.${uuidOf(5)}`;

    projector.takeLive(callStarted({ itemId: uuidOf(5), callId: 'call-5', name: 'run_command' }));
    runAll();

    expect(presentedText(view(key, 0))).toContain('running');
    expect(componentsOf({ root: view(key, 0).root, type: 'log' })).toEqual([]);

    const tree = treeOf({
      nodes: [mainAgent('running'), commandNode({ id: 'cmd-1', spawnedBy: 'call-5' })],
    });

    projector.takeEntry(
      treeEntryOf({
        n: 3,
        type: 'node_opened',
        fields: { node: commandNode({ id: 'cmd-1', spawnedBy: 'call-5' }) },
        after: tree,
      }),
    );
    runAll();

    const [log] = componentsOf({
      root: view(key).root,
      type: 'log',
    });

    expect(log).toMatchObject({ source: { kind: 'node-output', node: 'cmd-1' } });

    projector.takeEntry(
      itemEntry({
        n: 4,
        item: {
          kind: 'tool_call',
          id: uuidOf(5),
          callId: 'call-5',
          name: 'run_command',
          description: 'a call',
          turn: 1,
          input: { command: 'npm test' },
          result: { content: 'ok', isError: false, durationMs: 5 },
          reason: 'completed',
        },
        tree,
      }),
    );
    runAll();

    expect(presentedText(view(key))).toContain('done');
  });
});

describe('the transcript projector: a task that ends', () => {
  const launched = {
    kind: 'tool_call',
    id: uuidOf(5),
    callId: 'call-5',
    name: 'run_command',
    description: 'Count',
    turn: 1,
    input: { command: 'sleep 1', background: true },
    task: {
      info: {
        id: 't5',
        callId: 'call-5',
        nodeId: 'cmd-1',
        command: 'sleep 1',
        description: 'Count',
        kind: 'task',
        status: 'running',
        startedAt: 1,
        output: '',
      },
      nodeId: 'cmd-1',
      durationMs: 12,
    },
    reason: 'completed',
  };
  const key = 'tool-call.' + uuidOf(5);

  it.each([
    ['completed', 'done'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ] as const)('shows a card whose node ended %s as %s, with no Cancel', (state, word) => {
    const { projector, view, runAll } = projectorWithRecording();
    const node = (s: 'running' | typeof state) =>
      commandNode({ id: 'cmd-1', spawnedBy: 'call-5', state: s });
    const running = treeOf({ nodes: [mainAgent('running'), node('running')] });
    const ended = treeOf({ nodes: [mainAgent('idle'), node(state)] });

    projector.takeEntry(itemEntry({ n: 1, item: launched, tree: running }));
    runAll();

    expect(presentedText(view(key))).toContain('running');
    expect(componentsOf({ root: view(key).root, type: 'button' })).toHaveLength(1);

    projector.takeEntry(
      treeEntryOf({
        n: 2,
        type: 'node_closed',
        fields: { node: node(state) },
        before: running,
        after: ended,
      }),
    );
    runAll();

    expect(presentedText(view(key))).toContain(word);
    expect(presentedText(view(key))).not.toContain('running');
    expect(componentsOf({ root: view(key).root, type: 'button' })).toHaveLength(0);
  });
});

describe('the transcript projector: the tree', () => {
  const request = {
    id: 'ask-1',
    callId: 'call-1',
    tool: 'run_command',
    command: 'git push',
    concerns: [],
    options: ['approve', 'skip'],
  };

  it('draws an approval as a panel while it waits and takes it away when it is answered', () => {
    const { projector, view, withdrawn, runAll } = projectorWithRecording();
    const waiting = treeOf({
      nodes: [mainAgent('running')],
      approvals: [{ node: 'main', request }],
    });

    projector.takeEntry(
      treeEntryOf({
        n: 2,
        type: 'approval_requested',
        fields: { node: 'main', request },
        after: waiting,
      }),
    );
    runAll();

    expect(view('approval.ask-1').surface).toBe('panel');
    expect(presentedText(view('approval.ask-1'))).toContain('git push');

    projector.takeEntry(
      treeEntryOf({
        n: 3,
        type: 'approval_cancelled',
        fields: { node: 'main', id: 'ask-1' },
        before: waiting,
        after: treeOf({ nodes: [mainAgent('running')] }),
      }),
    );
    runAll();

    expect(withdrawn).toEqual(['approval.ask-1']);
  });

  it('draws the node tree only once a node besides the main agent exists', () => {
    const { projector, of, runAll } = projectorWithRecording();
    const one = treeOf({ nodes: [mainAgent('idle')] });
    const two = treeOf({
      nodes: [mainAgent('idle'), commandNode({ id: 'cmd-1', spawnedBy: 'c' })],
    });

    projector.takeEntry(
      treeEntryOf({ n: 1, type: 'node_updated', fields: { node: mainAgent('idle') }, after: one }),
    );
    runAll();

    expect(of('node-tree')).toHaveLength(0);

    projector.takeEntry(
      treeEntryOf({
        n: 2,
        type: 'node_opened',
        fields: { node: commandNode({ id: 'cmd-1', spawnedBy: 'c' }) },
        before: one,
        after: two,
      }),
    );
    runAll();

    expect(of('node-tree')).toHaveLength(1);
  });

  it('says a prompt is in flight from the run that started to its end, not from the node state', () => {
    const { projector, summaries, runAll } = projectorWithRecording();
    const running = treeOf({ nodes: [mainAgent('running')] });

    // A conversation not yet asked anything has a main agent whose state is running.
    projector.takeEntry(
      treeEntryOf({
        n: 1,
        type: 'node_updated',
        fields: { node: mainAgent('running') },
        after: running,
      }),
    );
    runAll();

    expect(summaries.at(-1)?.busy ?? false).toBe(false);

    projector.takeEntry(runStarted(2));
    runAll();

    expect(summaries.at(-1)?.busy).toBe(true);

    projector.takeEntry(runDone(3));
    runAll();

    expect(summaries.at(-1)?.busy).toBe(false);
  });

  it('counts the prompts that wait behind the one that runs', () => {
    const { projector, summaries, runAll } = projectorWithRecording();

    projector.takeEntry(
      treeEntryOf({ n: 1, type: 'queue_changed', fields: { queued: ['one', 'two'] } }),
    );
    runAll();

    expect(summaries.at(-1)?.queued).toBe(2);
  });
});

describe('the transcript projector: what the user sent, notices and usage', () => {
  it('draws a prompt as text titled for the user, never as markdown', () => {
    const { projector, placed, view, runAll } = projectorWithRecording();

    projector.takeEntry(
      treeEntryOf({
        n: 1,
        type: 'prompt_started',
        fields: { messageId: uuidOf(7), text: '**not bold**', queued: [] },
      }),
    );
    runAll();

    expect(placed[0]?.view).toMatchObject({ surface: 'transcript', title: 'You' });
    expect(presentedText(view(`prompt.${uuidOf(7)}`))).toContain('**not bold**');
  });

  it('raises a notice for a refused prompt, and takes it away when the user dismisses it', () => {
    const { projector, placed, withdrawn, runAll } = projectorWithRecording();

    projector.takeEntry(
      treeEntryOf({
        n: 1,
        type: 'prompt_refused',
        fields: { messageId: uuidOf(8), text: 'a line', error: 'no', queued: [] },
      }),
    );
    runAll();

    const notice = placed[0]?.view;

    expect(notice?.surface).toBe('notification');

    projector.dismiss(notice?.key ?? '');

    expect(withdrawn).toEqual([notice?.key]);
  });

  it('draws the usage on the status surface, once for the usage that came before its flush', () => {
    const { projector, of, view, runAll } = projectorWithRecording();
    const usage = (calls: number) => {
      const { total, nodes } = usageSnapshotSchema.parse(
        usageSnapshot({ n: calls, total: calls, nodes: [{ node: 'main', calls }] }),
      );

      return { total, nodes };
    };

    projector.takeUsage(usage(1));
    projector.takeUsage(usage(2));
    runAll();

    expect(of('usage')).toHaveLength(1);
    expect(view('usage').surface).toBe('status');
    expect(presentedText(view('usage'))).toContain('2');
  });
});
