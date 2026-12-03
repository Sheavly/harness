import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { describe, expect, it } from 'vitest';
import { loopBody } from '../../../testing/loop-events.fake.js';
import {
  doneBody,
  endedAs,
  firstMessage,
  idleAfter,
  mainId,
  mainInfo,
  OldStream,
  secondMessage,
  taskInfo,
  userRecord,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf } from '../../../testing/pre-channel-story.fake.js';
import { decideRuns } from '../pre-channel-join.utils.js';
import { planPreChannel } from '../pre-channel-plan.helper.js';
import type { PromptCandidate, RunRecord } from '../pre-channel.types.js';

type Users = Parameters<typeof userRecord>[0][];

/** The runs of each agent node the plan decided, in plan order, and the counts. */
async function planned(params: { stream: OldStream; users: Users }) {
  const { plan, problems } = await planPreChannel(
    sourcesOf({ entries: params.stream.entries, history: params.users.map(userRecord) }),
  );

  return {
    runs: plan.nodes.flatMap((node) => (node.shape === 'agent' ? [node.runs] : [])),
    problems,
    windowJoined: plan.windowJoined,
  };
}

/** One run of a prompt that names no message: the session opens at 1000, the run starts at 1010. */
const firstRun = () =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent({ session: mainId(), body: loopBody.text('answer') })
    .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });

/** A prompt run, then a run woken by a task that ended (it names no message), at 1040. */
const promptThenWake = () =>
  firstRun()
    .appendUpdate({ type: 'session_idle', session: mainInfo(idleAfter('completed')) })
    .appendEvent({ session: mainId(), body: { type: 'task_completed', task: taskInfo() } })
    .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });

describe('a prompt joined by the time of its message', () => {
  it('is not given to a run that a task woke: a message that started no run is not its prompt', async () => {
    const { runs, problems, windowJoined } = await planned({
      stream: promptThenWake(),
      users: [
        { seq: 0, content: 'real prompt', id: firstMessage(), at: 1_005 },
        // A local slash command: it is in the history, and started no run.
        { seq: 1, content: '/clear', id: secondMessage(), at: 1_035 },
      ],
    });

    expect(runs).toEqual([
      [{ cause: 'prompt', messageId: firstMessage(), text: 'real prompt' }, undefined],
    ]);
    expect(problems).toEqual([{ kind: 'unmarked_run', count: 1 }]);
    expect(windowJoined).toBe(1);
  });

  it('is not taken from before the session opened, but is from after it', async () => {
    const stray = { seq: 0, content: 'stray', id: secondMessage(), at: 900 };
    const real = { seq: 1, content: 'real prompt', id: firstMessage(), at: 1_005 };
    const alone = await planned({ stream: firstRun(), users: [stray] });
    const both = await planned({ stream: firstRun(), users: [stray, real] });

    expect(alone.runs).toEqual([[undefined]]);
    expect(alone.problems).toEqual([{ kind: 'unmarked_run', count: 1 }]);
    expect(alone.windowJoined).toBe(0);
    expect(both.runs).toEqual([
      [{ cause: 'prompt', messageId: firstMessage(), text: 'real prompt' }],
    ]);
    expect(both.problems).toEqual([]);
    expect(both.windowJoined).toBe(1);
  });

  it('is not taken from the earlier life of the session for the first run of the next one', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('completed')) })
      .appendEvent({ session: mainId(), body: loopBody.text('second life') })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });
    const { runs, problems, windowJoined } = await planned({
      stream,
      users: [{ seq: 0, content: 'earlier', id: firstMessage(), at: 1_005 }],
    });

    expect(runs).toEqual([[], [undefined]]);
    expect(problems).toContainEqual({ kind: 'unmarked_run', count: 1 });
    expect(windowJoined).toBe(0);
  });

  it('is not taken from a message at or before the end of the run before', async () => {
    const stream = firstRun()
      .appendEvent({ session: mainId(), body: loopBody.text('again') })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });
    const { runs, windowJoined } = await planned({
      stream,
      // 1_020 is where the first run ended; the second run starts at 1_030.
      users: [
        { seq: 0, content: 'first', id: firstMessage(), at: 1_005 },
        { seq: 1, content: 'at the end', id: secondMessage(), at: 1_020 },
      ],
    });

    expect(runs[0]?.[0]).toMatchObject({ text: 'first' });
    expect(runs[0]?.[1]).toBeUndefined();
    expect(windowJoined).toBe(1);
  });
});

describe('a message in the window of two runs', () => {
  it('is joined to neither', () => {
    const message: PromptCandidate = { id: firstMessage(), at: 5, text: 'shared' };
    const run = (index: number): RunRecord => ({
      index,
      at: 10,
      messageId: undefined,
      since: undefined,
      opened: undefined,
      cause: 'prompt',
    });
    const runs = [0, 1].map((index) => ({ node: nodeIdSchema.parse('a1'), run: run(index) }));
    const decided = decideRuns({
      runs,
      queueTexts: new Map(),
      matches: {
        byId: new Map(),
        byWindow: new Map([
          [0, [message]],
          [1, [message]],
        ]),
      },
    });

    expect(decided).toEqual({
      decisions: [undefined, undefined],
      unjoined: 2,
      unmarked: 0,
      windowJoined: 0,
    });
  });
});
