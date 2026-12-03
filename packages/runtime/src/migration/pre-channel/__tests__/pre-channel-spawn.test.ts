import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { describe, expect, it } from 'vitest';
import { lines } from '../../../testing/channel-log.fake.js';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { builtChannels } from '../../../testing/pre-channel-set.fake.js';
import {
  childInfo,
  doneBody,
  firstMessage,
  grandchildInfo,
  mainId,
  mainInfo,
  OldStream,
  secondMessage,
  taskInfo,
  userRecord,
  childId,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf } from '../../../testing/pre-channel-story.fake.js';

/**
 * A child's `spawnedAt` names the newest entry of its parent's channel when the child appeared:
 * the entry the parent had written from the stream entries before the child's first one. Every
 * test here puts kept events (`usage`, one entry each) around the spawn, and a run's start and
 * end, so that the entry before and the entry after the right one are other entries.
 */

const thirdMessage = () => messageIdSchema.parse('33333333-3333-4333-8333-333333333333');

const usage = (messageId?: ReturnType<typeof firstMessage>) => ({
  session: mainId(),
  body: loopBody.usage(),
  messageId,
});

const done = (messageId?: ReturnType<typeof firstMessage>) => ({
  session: mainId(),
  body: doneBody(mainInfo()),
  messageId,
});

const prompts = (...ids: ReturnType<typeof firstMessage>[]) =>
  ids.map((id, seq) => userRecord({ seq, content: `prompt ${String(seq)}`, id, at: 1_001 }));

/** A stream whose main session started and ran one prompt, `first`, to its end. */
const afterFirstRun = (first: ReturnType<typeof firstMessage>) =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent(usage(first))
    .appendEvent(done(first));

/** The channels of `stream`, whose history holds the prompts `ids` name, in that order. */
const builtWith = (stream: OldStream, ...ids: ReturnType<typeof firstMessage>[]) =>
  builtChannels(sourcesOf({ entries: stream.entries, history: prompts(...ids) }));

const spawnedAt = (read: Map<string, ChannelEntry[]>, node: string) =>
  read.get(node)?.[0]?.spawnedAt;

describe('where a child is spawned in its parent’s channel', () => {
  it('is the newest entry of the first run, with a command spawned after the next one', async () => {
    const first = firstMessage();
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent(usage(first))
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent(usage(first))
      .appendTask({ type: 'task_started', session: mainId(), task: taskInfo() })
      .appendEvent(usage(first))
      .appendEvent(done(first));
    const { read } = await builtWith(stream, first);

    expect(lines(read.get('a1') ?? [])).toEqual([
      'opened',
      'run_started',
      'event usage', // s2: the newest when the child appeared
      'event usage', // s3: the newest when the command started
      'event usage',
      'event done',
      'closed',
    ]);
    expect(spawnedAt(read, 'a2')).toEqual({ channel: 'a1', cursor: 's2' });
    expect(spawnedAt(read, 'c3')).toEqual({ channel: 'a1', cursor: 's3' });
  });

  it('is the newest entry of a later run, after a run that was told', async () => {
    const [first, second] = [firstMessage(), secondMessage()];
    const stream = afterFirstRun(first)
      .appendEvent(usage(second))
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent(usage(second));
    const { read } = await builtWith(stream, first, second);

    expect(lines(read.get('a1') ?? []).slice(0, 7)).toEqual([
      'opened',
      'run_started',
      'event usage',
      'event done',
      'run_started',
      'event usage', // s5: the newest when the child appeared
      'event usage',
    ]);
    expect(spawnedAt(read, 'a2')).toEqual({ channel: 'a1', cursor: 's5' });
  });

  it('is not moved by a run that was not told, which has no start entry', async () => {
    const [first, second, third] = [firstMessage(), secondMessage(), thirdMessage()];
    const stream = afterFirstRun(first)
      // The second prompt is in neither the queue nor the history: its run is not told.
      .appendEvent(usage(second))
      .appendEvent(done(second))
      .appendEvent(usage(third))
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent(usage(third))
      .appendEvent(done(third));
    const { read, set } = await builtWith(stream, first, third);

    expect(set.report().unjoinedPrompts).toBe(1);
    expect(lines(read.get('a1') ?? []).slice(0, 9)).toEqual([
      'opened',
      'run_started',
      'event usage',
      'event done',
      'event usage', // the untold run
      'event done',
      'run_started',
      'event usage', // s7: the newest when the child appeared
      'event usage',
    ]);
    expect(spawnedAt(read, 'a2')).toEqual({ channel: 'a1', cursor: 's7' });
  });

  it('is the newest entry of a sub-agent’s channel for its own child', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent(usage())
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent({ session: childId(), body: loopBody.usage() })
      .appendUpdate({ type: 'session_started', session: grandchildInfo() })
      .appendEvent({ session: childId(), body: loopBody.usage() })
      .appendEvent({ session: childId(), body: loopBody.usage() });
    const { read } = await builtWith(stream);

    expect(lines(read.get('a2') ?? [])).toEqual([
      'opened',
      'event usage', // s1: the newest when the grandchild appeared
      'event usage',
      'event usage',
      'closed',
    ]);
    expect(spawnedAt(read, 'a2')).toEqual({ channel: 'a1', cursor: 's1' });
    expect(spawnedAt(read, 'a3')).toEqual({ channel: 'a2', cursor: 's1' });
  });
});
