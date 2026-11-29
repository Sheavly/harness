import { describe, expect, it } from 'vitest';
import {
  agentLog,
  ev,
  itemsOf,
  lines,
  runTransform,
  stub,
} from '../../testing/channel-log.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';

const run = async (parts: Parameters<typeof agentLog>[0]) =>
  runTransform({ entries: agentLog(parts) });

const begin = (id: string) => ev(loopBody.toolStarted(id));
const finish = (id: string) => ev(loopBody.toolResult(id));
const endOfTurn = (turn: number) => ev({ ...loopBody.turnEnd(), turn });
const anonymous = (size = 70_000) => ({ ...stub('tool_result'), size });
const omittedSizes = (entries: Parameters<typeof itemsOf>[0]) =>
  itemsOf(entries).flatMap((item) =>
    item.kind === 'tool_call' && item.omitted ? [item.omitted.result] : [],
  );

describe('a result stub that names no call is anonymous', () => {
  it('settles the one start that waits, at the stub’s place', async () => {
    const { entries, result } = await run([
      begin('a'),
      endOfTurn(1),
      anonymous(),
      ev(loopBody.usage()),
    ]);

    expect(lines(entries)).toEqual([
      'opened',
      'event turn_end',
      'tool a turn 1 completed omitted',
      'event usage',
    ]);
    expect(result.dropped.unplaced_stub).toBe(0);
  });

  it('is dropped and counted when no start waits', async () => {
    const { entries, result } = await run([anonymous(), ev(loopBody.usage())]);

    expect(lines(entries)).toEqual(['opened', 'event usage']);
    expect(result.dropped.unplaced_stub).toBe(1);
  });

  it('waits for the flush when several starts wait, so a result that finishes first is not misattributed', async () => {
    const { entries, result } = await run([
      begin('a'),
      begin('b'),
      endOfTurn(1),
      anonymous(),
      finish('a'),
      begin('c'),
    ]);

    expect(lines(entries)).toEqual([
      'opened',
      'event turn_end',
      'tool a turn 1 completed',
      'tool b turn 1 completed omitted',
      'tool c turn 2 interrupted',
    ]);
    expect(itemsOf(entries)).toHaveLength(3);
    expect(result.dropped.unplaced_stub).toBe(0);
  });

  it('gives the sizes of several stubs to the calls left, oldest first, at the end of the log', async () => {
    const { entries } = await run([
      begin('a'),
      begin('b'),
      endOfTurn(1),
      anonymous(100),
      anonymous(200),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool a turn 1 completed omitted',
      'tool b turn 1 completed omitted',
    ]);
    expect(omittedSizes(entries)).toEqual([100, 200]);
  });

  it('flushes at done: the calls a stub stands for are omitted, the rest interrupted', async () => {
    const { entries } = await run([
      begin('a'),
      begin('b'),
      endOfTurn(1),
      anonymous(),
      ev({ type: 'done', reason: 'completed' }),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool a turn 1 completed omitted',
      'tool b turn 1 interrupted',
      'event done',
    ]);
  });

  it('drops and counts the stubs that outnumber the calls left', async () => {
    const { entries, result } = await run([
      begin('a'),
      begin('b'),
      endOfTurn(1),
      anonymous(),
      anonymous(),
      anonymous(),
    ]);

    expect(lines(entries).slice(2)).toEqual([
      'tool a turn 1 completed omitted',
      'tool b turn 1 completed omitted',
    ]);
    expect(result.dropped.unplaced_stub).toBe(1);
  });

  it('drops and counts a stub whose call settled by its own result and nothing is left', async () => {
    const { entries, result } = await run([
      begin('a'),
      begin('b'),
      endOfTurn(1),
      anonymous(),
      finish('a'),
      finish('b'),
    ]);

    expect(lines(entries).slice(2)).toEqual(['tool a turn 1 completed', 'tool b turn 1 completed']);
    expect(result.dropped.unplaced_stub).toBe(1);
  });
});
