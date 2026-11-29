import { describe, expect, it } from 'vitest';
import {
  agentLog,
  ev,
  itemsOf,
  lines,
  runTransform,
  stub,
  taskRunning,
  turnEnd,
} from '../../testing/channel-log.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';
import { MAX_PENDING_STARTS } from '../migration.constants.js';

const transform = async (parts: Parameters<typeof agentLog>[0]) =>
  runTransform({ entries: agentLog(parts) });

const started = (id: string) => ev(loopBody.toolStarted(id));
const settled = (id: string) => ev(loopBody.toolResult(id));
const call = (id: string) => ({ id, name: 'read_file' });

describe('a settled call is one tool item at its result', () => {
  it('replaces the start, the batch and the result with the item at the result, with the start’s turn', async () => {
    const { entries } = await transform([
      started('a'),
      ev(turnEnd(1)),
      ev(loopBody.toolBatch(['a'])),
      settled('a'),
      ev(loopBody.usage()),
    ]);

    expect(lines(entries)).toEqual([
      'opened',
      'event turn_end',
      'tool a turn 1 completed',
      'event usage',
    ]);
  });

  it('builds the item from the result entry: header, input, result and duration', async () => {
    const { entries } = await transform([
      started('a'),
      ev(turnEnd(1)),
      ev({ ...loopBody.toolResult('a'), artifacts: [{ kind: 'file_read' }] }),
    ]);

    expect(itemsOf(entries)).toMatchObject([
      {
        kind: 'tool_call',
        callId: 'a',
        name: 'read_file',
        description: 'calling read_file',
        turn: 1,
        input: { path: 'a.ts' },
        result: {
          content: 'ok',
          isError: false,
          durationMs: 1,
          artifacts: [{ kind: 'file_read' }],
        },
        reason: 'completed',
      },
    ]);
  });

  it('places parallel tools where they settled, not where they started', async () => {
    const { entries } = await transform([
      started('slow'),
      started('mid'),
      started('fast'),
      ev(turnEnd(1)),
      ev(loopBody.toolBatch(['slow', 'mid', 'fast'])),
      settled('fast'),
      settled('mid'),
      settled('slow'),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool fast turn 1 completed',
      'tool mid turn 1 completed',
      'tool slow turn 1 completed',
    ]);
  });

  it('pairs a repeated provider id with the start of its own turn', async () => {
    const { entries } = await transform([
      started('call_0'),
      ev(turnEnd(1)),
      settled('call_0'),
      started('call_0'),
      ev(turnEnd(2)),
      settled('call_0'),
    ]);

    expect(lines(entries).filter((line) => line.startsWith('tool'))).toEqual([
      'tool call_0 turn 1 completed',
      'tool call_0 turn 2 completed',
    ]);
  });

  it('pairs a repeated id inside one turn with the first start still waiting', async () => {
    const { entries } = await transform([
      started('call_0'),
      started('call_0'),
      ev(turnEnd(1)),
      settled('call_0'),
      settled('call_0'),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool call_0 turn 1 completed',
      'tool call_0 turn 1 completed',
    ]);
  });

  it('gives an orphan result the count of turns that ended, and starts the count again with a run', async () => {
    const { entries } = await transform([
      ev(turnEnd(1)),
      ev(turnEnd(2)),
      settled('x'),
      { type: 'run_started', cause: 'wake', messageId: '11111111-1111-4111-8111-111111111111' },
      settled('y'),
    ]);

    expect(lines(entries).filter((line) => line.startsWith('tool'))).toEqual([
      'tool x turn 2 completed',
      'tool y turn 0 completed',
    ]);
  });

  it('starts the turn count again at done, for a log from before run_started', async () => {
    const done = ev({ type: 'done', reason: 'completed' });
    const { entries } = await transform([
      started('a'),
      ev(turnEnd(1)),
      settled('a'),
      started('b'),
      ev(turnEnd(2)),
      settled('b'),
      done,
      started('c'),
      ev(turnEnd(1)),
      settled('c'),
      done,
      started('d'),
      ev(turnEnd(1)),
      settled('d'),
    ]);

    expect(lines(entries).filter((line) => line.startsWith('tool'))).toEqual([
      'tool a turn 1 completed',
      'tool b turn 2 completed',
      'tool c turn 1 completed',
      'tool d turn 1 completed',
    ]);
  });

  it('makes a call that launched a node an item with its task and no result', async () => {
    const { entries } = await transform([started('t'), ev(turnEnd(1)), ev(taskRunning('t'))]);
    const [item] = itemsOf(entries);

    expect(item).toMatchObject({
      kind: 'tool_call',
      turn: 1,
      task: { nodeId: 'task-node', durationMs: 1, info: { id: 'task_1' } },
    });
    expect(item).not.toHaveProperty('result');
  });

  it('gives a task with no node id the result its message holds, as the loop does', async () => {
    const { entries } = await transform([ev(turnEnd(1)), ev(loopBody.taskRunning('t'))]);

    expect(itemsOf(entries)).toMatchObject([{ result: { content: 'started', isError: false } }]);
  });

  it('counts a result whose message is not a tool message and goes on', async () => {
    const { entries, result } = await transform([
      ev({ ...loopBody.toolResult('a'), message: { role: 'user', content: 'hi' } }),
      ev(loopBody.usage()),
    ]);

    expect(lines(entries)).toEqual(['opened', 'event usage']);
    expect(result.dropped.invalid_event).toBe(1);
  });
});

describe('a call that never settled is an interrupted item', () => {
  const ends = [
    [
      'run_started',
      { type: 'run_started', cause: 'wake', messageId: '11111111-1111-4111-8111-111111111111' },
      'run_started',
    ],
    ['done', ev({ type: 'done', reason: 'failed' }), 'event done'],
    ['closed', { type: 'closed', state: 'lost' }, 'closed'],
  ] as const;

  it.each(ends)(
    'when %s comes first, before that entry and from the start’s header',
    async (_name, end, line) => {
      const { entries } = await transform([started('a'), ev(turnEnd(1)), end]);

      expect(lines(entries)).toEqual([
        'opened',
        'event turn_end',
        'tool a turn 1 interrupted',
        line,
      ]);
      expect(itemsOf(entries)).toMatchObject([
        {
          kind: 'tool_call',
          name: 'read_file',
          description: 'calling read_file',
          reason: 'interrupted',
        },
      ]);
      expect(itemsOf(entries)[0]).not.toHaveProperty('result');
    },
  );

  it('when the next turn’s first call starts, and at the end of the log', async () => {
    const { entries } = await transform([started('a'), ev(turnEnd(1)), started('b')]);

    expect(lines(entries)).toEqual([
      'opened',
      'event turn_end',
      'tool a turn 1 interrupted',
      'tool b turn 2 interrupted',
    ]);
  });

  it('holds the calls of a turn across its turn_end until their results come', async () => {
    const { entries } = await transform([started('a'), started('b'), ev(turnEnd(1)), settled('b')]);

    expect(lines(entries).slice(2)).toEqual([
      'tool b turn 1 completed',
      'tool a turn 1 interrupted',
    ]);
  });

  it('keeps at most MAX_PENDING_STARTS calls waiting: the oldest is interrupted as a crash', async () => {
    const ids = Array.from({ length: MAX_PENDING_STARTS + 1 }, (_, index) => `c${String(index)}`);
    const { entries } = await transform([
      ...ids.map(started),
      ev(turnEnd(1)),
      ev(turnEnd(2)),
      settled('c0'),
      settled('c1'),
    ]);
    const tools = itemsOf(entries).flatMap((item) => (item.kind === 'tool_call' ? [item] : []));
    const turnOf = (id: string) =>
      tools.find((item) => item.callId === id && item.reason === 'completed')?.turn;

    expect(tools.filter((item) => item.reason === 'interrupted')).toHaveLength(MAX_PENDING_STARTS);
    expect(turnOf('c0')).toBe(2); // evicted: an orphan, numbered by the turns that ended
    expect(turnOf('c1')).toBe(1); // still waiting: paired with its start
  });
});

describe('an event_omitted stub is told by its eventType', () => {
  it.each(['tool_result', 'task_running'])(
    'makes an omitted tool item of a %s stub that names its call',
    async (eventType) => {
      const { entries } = await transform([
        started('a'),
        ev(turnEnd(1)),
        stub(eventType, call('a')),
      ]);

      expect(lines(entries).slice(2)).toEqual(['tool a turn 1 completed omitted']);
      expect(itemsOf(entries)).toMatchObject([
        { kind: 'tool_call', name: 'read_file', description: '', omitted: { result: 70_000 } },
      ]);
    },
  );

  it.each(['tool_result', 'task_running'])(
    'settles the waiting start with a %s stub that names no call: one omitted item, none interrupted, nothing dropped',
    async (eventType) => {
      const { entries, result } = await transform([
        started('a'),
        ev(turnEnd(1)),
        stub(eventType),
        ev(loopBody.usage()),
      ]);

      expect(lines(entries)).toEqual([
        'opened',
        'event turn_end',
        'tool a turn 1 completed omitted',
        'event usage',
      ]);
      expect(itemsOf(entries)).toMatchObject([
        {
          callId: 'a',
          name: 'read_file',
          description: 'calling read_file',
          turn: 1,
          omitted: { result: 70_000 },
          reason: 'completed',
        },
      ]);
      expect(result.dropped.unplaced_stub).toBe(0);
    },
  );

  it('holds stubs that name no call while several starts wait, and gives them to the calls left unsettled at the flush', async () => {
    const { entries } = await transform([
      started('a'),
      started('b'),
      started('c'),
      ev(turnEnd(1)),
      stub('tool_result'),
      settled('b'),
      stub('tool_result'),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool b turn 1 completed',
      'tool a turn 1 completed omitted',
      'tool c turn 1 completed omitted',
    ]);
  });

  it('drops and counts a stub that names no call when no start waits', async () => {
    const { entries, result } = await transform([
      started('a'),
      ev(turnEnd(1)),
      settled('a'),
      stub('tool_result'),
    ]);

    expect(lines(entries)).toEqual(['opened', 'event turn_end', 'tool a turn 1 completed']);
    expect(result.dropped.unplaced_stub).toBe(1);
  });

  it('needs nothing of a start stub whose result is real', async () => {
    const { entries } = await transform([
      stub('tool_call_started', call('a')),
      ev(turnEnd(1)),
      settled('a'),
    ]);

    expect(lines(entries)).toEqual(['opened', 'event turn_end', 'tool a turn 1 completed']);
  });

  it('makes an interrupted item of a start stub with no result, with the stub’s header', async () => {
    const { entries } = await transform([stub('tool_call_started', call('a')), ev(turnEnd(1))]);

    expect(lines(entries)).toEqual(['opened', 'event turn_end', 'tool a turn 1 interrupted']);
    expect(itemsOf(entries)).toMatchObject([{ name: 'read_file', description: '' }]);
  });

  it.each([
    ['a result stub that names no call', stub('tool_result'), 'unplaced_stub'],
    ['a task stub that names no call', stub('task_running'), 'unplaced_stub'],
    ['a start stub that names no call', stub('tool_call_started'), 'unplaced_stub'],
    ['a text stub', stub('text_delta'), 'text_stub'],
    ['a reasoning stub', stub('reasoning'), 'reasoning_stub'],
  ] as const)('drops %s and counts it', async (_name, part, reason) => {
    const { entries, result } = await transform([part, ev(loopBody.usage())]);

    expect(lines(entries)).toEqual(['opened', 'event usage']);
    expect(result.dropped[reason]).toBe(1);
  });

  it('ends a text run, as any other entry does', async () => {
    const { entries } = await transform([
      ev(loopBody.text('a')),
      stub('text_delta'),
      ev(loopBody.text('b')),
    ]);

    expect(lines(entries)).toEqual(['opened', 'message a', 'message b']);
  });

  it('drops a batch stub without counting, and keeps a stub of an event it does not replace', async () => {
    const { entries, result } = await transform([stub('tool_batch'), stub('usage')]);

    expect(lines(entries)).toEqual(['opened', 'event_omitted']);
    expect(result.dropped).toEqual({
      invalid_event: 0,
      unplaced_stub: 0,
      text_stub: 0,
      reasoning_stub: 0,
      item_refused: 0,
    });
  });
});

describe('tool_batch is dropped', () => {
  it('leaves no entry of the batch, and no replaced event type in the new log', async () => {
    const { entries } = await transform([
      ev(loopBody.text('t')),
      started('a'),
      ev(loopBody.toolBatch(['a'])),
      ev(turnEnd(1)),
      settled('a'),
    ]);
    const replaced = [
      'text_delta',
      'reasoning',
      'tool_call_started',
      'tool_batch',
      'tool_result',
      'task_running',
    ];

    expect(lines(entries).filter((line) => replaced.includes(line.replace('event ', '')))).toEqual(
      [],
    );
  });
});
