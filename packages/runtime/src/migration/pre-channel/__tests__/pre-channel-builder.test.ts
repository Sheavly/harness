import { describe, expect, it } from 'vitest';
import { PreChannelError } from '../../../errors/pre-channel.errors.js';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { builtChannels } from '../../../testing/pre-channel-set.fake.js';
import {
  childId,
  childInfo,
  doneBody,
  finishedTask,
  firstMessage,
  mainId,
  mainInfo,
  OldStream,
  releasedChildStream,
  secondMessage,
  taskInfo,
  userRecord,
} from '../../../testing/pre-channel-stream.fake.js';
import { replayOf, sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { PreChannelBuilder } from '../pre-channel-builder.service.js';
import type { PreChannelSources } from '../pre-channel.types.js';

const storySources = (params: Parameters<typeof story>[0] = {}) => {
  const { entries, history } = story(params);

  return sourcesOf({ entries, history });
};

/** Sources whose stream is `later` from its second read on: the stored conversation changed while it was read. */
function changingAfterPlan(params: {
  sources: PreChannelSources;
  later: () => ReturnType<PreChannelSources['stream']>;
}): PreChannelSources {
  let reads = 0;

  return {
    ...params.sources,
    stream: () => {
      reads += 1;

      return reads === 1 ? params.sources.stream() : params.later();
    },
  };
}

/** The first error a set's channels end with when they are read in order, and none when all are read. */
async function firstFailure(sources: PreChannelSources) {
  const set = await PreChannelBuilder.build(sources);

  for (const { entries } of set.channels) {
    try {
      for await (const _entry of entries);
    } catch (caughtError) {
      return { set, caught: caughtError };
    }
  }

  return { set, caught: undefined };
}

describe('the set of channels built from a conversation stored before the channel layout', () => {
  it('lists the tree first and each node after the node that spawned it', async () => {
    const { set, read } = await builtChannels(storySources());

    expect(set.channels.map(({ channel }) => channel)).toEqual(['tree', 'a1', 'a2', 'c3']);
    expect([...read.keys()]).toEqual(['tree', 'a1', 'a2', 'c3']);
  });

  it('builds a stream that released a session as a set that verifies, with the release on the tree', async () => {
    const stream = releasedChildStream();
    const { set, caught } = await firstFailure(sourcesOf({ entries: stream.entries, history: [] }));
    const { read } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

    expect(caught).toBeUndefined();
    expect(set.report().ok).toBe(true);
    expect((read.get('tree') ?? []).map((entry) => entry.type)).toContain('session_released');
  });

  it('makes a command’s channel its opening and its end in bytes, with no output copied', async () => {
    const { read } = await builtChannels(storySources());
    const command = read.get('c3') ?? [];
    const main = (read.get('a1') ?? []).map((entry) => entry.cursor);

    expect(command.map((entry) => [entry.cursor, entry.type])).toEqual([
      ['b0', 'opened'],
      ['b5', 'closed'],
    ]);
    // It opens naming the log its output is in, with nothing in it yet, as a task that just started.
    expect(command[0]).toMatchObject({
      node: {
        id: 'c3',
        kind: 'command',
        command: 'make',
        output: '',
        outputLog: { bytes: 0, status: 'capturing' },
      },
      spawnedAt: { channel: 'a1' },
    });

    const spawned = command[0]?.spawnedAt;
    const cursor =
      typeof spawned === 'object' && spawned !== null && 'cursor' in spawned
        ? String(spawned.cursor)
        : '';

    expect(main).toContain(cursor);
    expect(command[1]).toMatchObject({
      state: 'completed',
      exitCode: 0,
      output: { status: 'complete' },
    });
  });

  it('closes a service nobody saw end as lost, at the size its output last had, and a command with no log with none', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendTask({
        type: 'task_started',
        session: mainId(),
        task: taskInfo({
          id: 'task_5',
          kind: 'service',
          command: 'serve',
          outputLog: {
            ref: '55555555-5555-4555-8555-555555555555',
            bytes: 40,
            status: 'capturing',
          },
        }),
      })
      .appendTask({
        type: 'task_started',
        session: mainId(),
        task: taskInfo({ id: 'task_6', command: 'quiet' }),
      })
      .appendTask({
        type: 'task_ended',
        session: mainId(),
        task: taskInfo({
          id: 'task_6',
          command: 'quiet',
          status: 'failed',
          exitCode: 2,
          endedAt: 1_100,
        }),
      });
    const { read } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

    expect(read.get('s2')?.map((entry) => [entry.cursor, entry.type, entry.state])).toEqual([
      ['b0', 'opened', undefined],
      ['b40', 'closed', 'lost'],
    ]);
    expect(read.get('s2')?.[1]).not.toHaveProperty('exitCode');
    expect(read.get('c3')?.map((entry) => [entry.cursor, entry.type])).toEqual([
      ['b0', 'opened'],
      ['b0', 'closed'],
    ]);
    expect(read.get('c3')?.[1]).toMatchObject({ state: 'failed', exitCode: 2 });
    expect(read.get('c3')?.[1]).not.toHaveProperty('output');
  });

  it('reports every channel as built, with what each was expected to hold', async () => {
    const { set } = await builtChannels(storySources());
    const report = set.report();

    expect(report).toMatchObject({
      ok: true,
      complete: true,
      lostNodes: 0,
      unjoinedPrompts: 0,
      unmapped: 0,
      unreadable: 0,
      approvalsOmitted: 0,
      problems: [],
    });
    expect(report.channels).toEqual([
      { channel: 'tree', kind: 'tree', expected: 8, written: 8 },
      { channel: 'a1', kind: 'agent', expected: undefined, written: 13 },
      { channel: 'a2', kind: 'agent', expected: undefined, written: 4 },
      { channel: 'c3', kind: 'command', expected: 2, written: 2 },
    ]);
  });

  it('is not ok until every channel was read to its end', async () => {
    const set = await PreChannelBuilder.build(storySources());

    expect(set.report()).toMatchObject({
      ok: false,
      complete: false,
      problems: [{ kind: 'incomplete', count: 4 }],
    });
  });

  it('verifies the set when the last channel is consumed to its end, and is not complete before', async () => {
    const set = await PreChannelBuilder.build(storySources());
    const last = set.channels.length - 1;

    for (const [index, { entries }] of set.channels.entries()) {
      if (index === last) {
        expect(set.report()).toMatchObject({ complete: false, ok: false });
      }

      for await (const _entry of entries);
    }

    expect(set.report()).toMatchObject({ complete: true, ok: true });
  });

  it('says how many prompts were joined by time, without making it a problem', async () => {
    const byId = await builtChannels(storySources());
    const byTime = await builtChannels(storySources({ ids: false, historyIds: true }));

    expect(byId.set.report()).toMatchObject({ windowJoined: 0, ok: true });
    expect(byTime.set.report()).toMatchObject({ windowJoined: 2, ok: true, problems: [] });
  });

  it('writes no start entry for a run a task woke, though a message that started no run lies in its window', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('answer') })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) })
      .appendEvent({ session: mainId(), body: { type: 'task_completed', task: taskInfo() } })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });
    const history = [
      userRecord({ seq: 0, content: 'real prompt', id: firstMessage(), at: 1_005 }),
      userRecord({ seq: 1, content: '/clear', id: secondMessage(), at: 1_025 }),
    ];
    const { set, read } = await builtChannels(sourcesOf({ entries: stream.entries, history }));
    const starts = (read.get('a1') ?? []).filter((entry) => entry.type === 'run_started');

    expect(starts.map((entry) => entry.text)).toEqual(['real prompt']);
    expect(set.report()).toMatchObject({
      ok: true,
      windowJoined: 1,
      problems: [{ kind: 'unmarked_run', count: 1 }],
    });
  });

  it('is still ok when only optional text is missing, and says how many prompts it could not join', async () => {
    const { entries, history } = story();
    const { set } = await builtChannels(sourcesOf({ entries, history: history.slice(1) }));

    expect(set.report()).toMatchObject({
      ok: true,
      unjoinedPrompts: 1,
      problems: [{ kind: 'unjoined_prompt', count: 1 }],
    });
  });

  it('counts the nodes it closed as lost', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent({ session: childId(), body: loopBody.text('cut off') });
    const { set } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

    expect(set.report().lostNodes).toBe(2);
  });

  it('builds the same set every time from the same stream and history', async () => {
    const first = await builtChannels(storySources());
    const second = await builtChannels(storySources());

    expect([...first.read]).toEqual([...second.read]);
    expect(first.set.report()).toEqual(second.set.report());
  });

  it('builds only the tree for a stream with no entries', async () => {
    const { set, read } = await builtChannels(sourcesOf({ entries: [], history: [] }));

    expect([...read.keys()]).toEqual(['tree']);
    expect(set.report()).toMatchObject({ ok: true, complete: true });
  });

  it('refuses the set with a typed error, and says why, when a child’s spawn point cannot be placed', async () => {
    const full = storySources();
    const { entries } = story();
    const withoutMain = entries.filter((entry) => entry.sessionId !== mainId());
    const { set, caught } = await firstFailure(
      changingAfterPlan({ sources: full, later: () => replayOf(withoutMain) }),
    );

    expect(caught).toBeInstanceOf(PreChannelError);
    expect(caught).toMatchObject({ reason: 'channel_mismatch' });
    expect(set.report().ok).toBe(false);
  });

  it('ends a child’s channel with spawn_unmapped, and not ok, when its parent’s new log lacks the position', async () => {
    const full = storySources();
    const { entries } = story();
    // The main agent's events are gone the second time the stream is read: its channel is shorter.
    const shorter = entries.filter(
      (entry) => !(entry.sessionId === mainId() && entry.kind === 'event'),
    );
    const { set, caught } = await firstFailure(
      changingAfterPlan({ sources: full, later: () => replayOf(shorter) }),
    );

    expect(caught).toBeInstanceOf(PreChannelError);
    expect(['spawn_unmapped', 'channel_mismatch']).toContain(Reflect.get(caught ?? {}, 'reason'));
    expect(set.report()).toMatchObject({ ok: false });
  });

  it('ends a channel with a typed error when the stream cannot be read again, and counts it', async () => {
    const sources = storySources();
    const { set, caught } = await firstFailure(
      changingAfterPlan({
        sources,
        later: () => {
          throw new Error('/home/someone/stream.jsonl line 4: a prompt text');
        },
      }),
    );
    const report = set.report();

    // The tree is read first, and reads the stream again for its queue notices.
    expect(caught).toMatchObject({ reason: 'stream_unreadable', channel: 'tree' });
    expect(report).toMatchObject({ ok: false, unreadable: 1 });
    expect(JSON.stringify(report)).not.toMatch(/home|prompt|Main|Child|build|make/u);
    expect(caught instanceof Error && caught.message).not.toMatch(/home|prompt/u);
  });

  it('puts no title, prompt or command in a report, only counts and kinds', async () => {
    const { set } = await builtChannels(storySources({ ids: false, historyIds: false }));
    const text = JSON.stringify(set.report());

    expect(set.report().unjoinedPrompts).toBe(2);
    expect(text).not.toMatch(/first prompt|second prompt|Main|Child|build|make|Old chat/u);
  });

  it('counts the entries the stream’s reader skipped as a warning, and none when it skipped none', async () => {
    const sources = storySources();
    const skipped = await builtChannels({
      ...sources,
      skippedEntries: () => 3,
      skippedByType: () => ({ usage_v1: 2, harness_notice: 1 }),
    });
    const none = await builtChannels({ ...sources, skippedEntries: () => 0 });

    expect(skipped.set.report().ok).toBe(true);
    expect(skipped.set.report().problems).toEqual([{ kind: 'skipped_entries', count: 3 }]);
    expect(skipped.set.report().skippedByType).toEqual({ usage_v1: 2, harness_notice: 1 });
    expect(none.set.report().problems).toEqual([]);
    expect(none.set.report().skippedByType).toEqual({});
  });

  it('finishes the tasks of a stream whose task entries come before any session of their own', async () => {
    const stream = new OldStream().appendTask({
      type: 'task_ended',
      session: mainId(),
      task: taskInfo(finishedTask(3)),
    });
    const { set, read } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

    expect([...read.keys()]).toEqual(['tree', 'a1', 'c2']);
    expect(set.report().problems).toContainEqual({ kind: 'session_without_info', count: 1 });
  });
});
