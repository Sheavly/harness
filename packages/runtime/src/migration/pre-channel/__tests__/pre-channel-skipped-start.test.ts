import type { LegacyStreamEntry } from '../../../format-steps/stream-to-channels/stream-form.types.js';
import { describe, expect, it } from 'vitest';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { builtChannels } from '../../../testing/pre-channel-set.fake.js';
import {
  doneBody,
  firstMessage,
  mainId,
  mainInfo,
  OldStream,
  secondMessage,
  taskInfo,
  userRecord,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf } from '../../../testing/pre-channel-story.fake.js';

const PROMPT = { seq: 0, content: 'real prompt', id: firstMessage(), at: 1_005 };

/** What each run's start says in the main agent's channel, for each run that has one. */
async function startsOf(params: {
  entries: readonly LegacyStreamEntry[];
  history: Parameters<typeof userRecord>[0][];
}) {
  const { set, read } = await builtChannels(
    sourcesOf({ entries: params.entries, history: params.history.map(userRecord) }),
  );

  return {
    report: set.report(),
    starts: (read.get('a1') ?? []).filter((entry) => entry.type === 'run_started'),
  };
}

/** The entries as the reader gives them when it skips the one at `index`: the rest keep their `at`. */
const without = (params: { stream: OldStream; index: number }) =>
  params.stream.entries.filter((_entry, at) => at !== params.index);

/** A run that names its message, ending at 1020; the next entry is the one at index 3, at 1030. */
const firstRun = () =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent({ session: mainId(), body: loopBody.text('answer'), messageId: firstMessage() })
    .appendEvent({ session: mainId(), body: doneBody(mainInfo()), messageId: firstMessage() });

/** A stream of the main agent whose session starts and that then says each body, in order. */
const streamOf = (bodies: Parameters<OldStream['appendEvent']>[0]['body'][]) =>
  bodies.reduce<OldStream>(
    (stream, body) => stream.appendEvent({ session: mainId(), body }),
    new OldStream().appendUpdate({ type: 'session_started', session: mainInfo() }),
  );

const goingOn = (text: string) => ({
  session: mainId(),
  body: loopBody.text(text),
  messageId: firstMessage(),
});

describe('a run whose first event the stream’s reader skipped', () => {
  it('starts at the next event of the run: its start moves to that event’s time, its cause stays', async () => {
    const stream = firstRun().appendEvent(goingOn('first')).appendEvent(goingOn('second'));
    const kept = await startsOf({ entries: stream.entries, history: [PROMPT] });
    const skipped = await startsOf({ entries: without({ stream, index: 3 }), history: [PROMPT] });
    const shape = ({ starts }: typeof kept) => starts.map(({ cause, at }) => [cause, at]);

    expect(shape(kept)).toEqual([
      ['prompt', 1_010],
      ['wake', 1_030],
    ]);
    expect(shape(skipped)).toEqual([
      ['prompt', 1_010],
      ['wake', 1_040],
    ]);
  });

  it('turns a run that a task woke into a prompt that takes a message of its window', async () => {
    const history = [PROMPT, { seq: 1, content: '/clear', id: secondMessage(), at: 1_025 }];
    // The woken run's first event is the delivery at index 3, which the reader skips.
    const stream = streamOf([
      loopBody.text('answer'),
      doneBody(mainInfo()),
      { type: 'task_completed', task: taskInfo() },
      loopBody.text('woken'),
      doneBody(mainInfo()),
    ]);
    const kept = await startsOf({ entries: stream.entries, history });
    const skipped = await startsOf({ entries: without({ stream, index: 3 }), history });

    expect(kept.starts.map((entry) => entry.text)).toEqual(['real prompt']);
    expect(kept.report.problems).toEqual([{ kind: 'unmarked_run', count: 1 }]);
    expect(skipped.starts.map((entry) => entry.text)).toEqual(['real prompt', '/clear']);
    expect(skipped.report.problems).toEqual([]);
  });

  it('leaves no run at all when every event of it was skipped', async () => {
    const stream = firstRun().appendEvent(goingOn('only'));
    const kept = await startsOf({ entries: stream.entries, history: [PROMPT] });
    const skipped = await startsOf({ entries: without({ stream, index: 3 }), history: [PROMPT] });

    expect(kept.starts).toHaveLength(2);
    expect(skipped.starts).toHaveLength(1);
  });
});
