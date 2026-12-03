import { loopBody } from '../../../testing/loop-events.fake.js';
import {
  childId,
  childInfo,
  endedAs,
  grandchildId,
  grandchildInfo,
  idleAfter,
  mainId,
  mainInfo,
  OldStream,
  taskInfo,
  finishedTask,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { PreChannelError } from '../../../errors/pre-channel.errors.js';
import { describe, expect, it } from 'vitest';
import { planPreChannel } from '../pre-channel-plan.helper.js';

const planOf = async (stream: OldStream) =>
  planPreChannel(sourcesOf({ entries: stream.entries, history: [] }));

describe('the plan of a stream stored before the channel layout', () => {
  it('mints short ids in the order a session or a task first appears, never a stored id', async () => {
    const { entries, history } = story();
    const { plan } = await planPreChannel(sourcesOf({ entries, history }));

    expect(plan.nodes.map((node) => node.id)).toEqual(['a1', 'a2', 'c3']);
    expect(plan.nodes.map((node) => node.closed.kind)).toEqual(['agent', 'agent', 'command']);
    expect(plan.nodes.map((node) => node.parent)).toEqual([undefined, 'a1', 'a1']);
    expect(plan.nodes.map((node) => node.lane)).toEqual([1, 2, 3]);
    expect(plan.lanes).toBe(4);
  });

  it('names where each child was spawned in its parent’s channel of the earlier form', async () => {
    const { entries, history } = story();
    const { plan } = await planPreChannel(sourcesOf({ entries, history }));

    // The main agent's channel held its opening, the first run's start, the text and the tool call.
    expect(plan.nodes.map((node) => node.spawnedAt)).toEqual([undefined, 's3', 's5']);

    const [main] = plan.nodes;

    expect(main?.shape === 'agent' && main.named).toEqual(new Set(['s3', 's5']));
  });

  it('closes the node of a session the stream never saw end as lost, and says how many', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent({ session: childId(), body: loopBody.text('working') })
      .appendUpdate({ type: 'session_idle', session: mainInfo(idleAfter('completed')) });
    const { plan } = await planOf(stream);

    expect(plan.nodes.map((node) => node.closed.state)).toEqual(['completed', 'lost']);
    expect(plan.lost).toBe(1);
  });

  it('closes a main agent as a live close does, by where its session stood', async () => {
    const idle = await planOf(
      new OldStream()
        .appendUpdate({ type: 'session_started', session: mainInfo() })
        .appendUpdate({ type: 'session_idle', session: mainInfo(idleAfter('max_turns')) }),
    );
    const running = await planOf(
      new OldStream().appendUpdate({ type: 'session_started', session: mainInfo() }),
    );
    const ended = await planOf(
      new OldStream()
        .appendUpdate({ type: 'session_started', session: mainInfo() })
        .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('interrupted')) }),
    );

    expect(idle.plan.nodes[0]?.closed).toMatchObject({ state: 'failed', lastOutcome: 'max_turns' });
    expect(running.plan.nodes[0]?.closed).toMatchObject({ state: 'lost' });
    expect(ended.plan.nodes[0]?.closed).toMatchObject({
      state: 'cancelled',
      lastOutcome: 'interrupted',
    });
  });

  it('closes a command nobody saw end as lost, and a finished one as its task ended', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendTask({ type: 'task_started', session: mainId(), task: taskInfo() })
      .appendTask({
        type: 'task_started',
        session: mainId(),
        task: taskInfo({ id: 'task_2', kind: 'service', command: 'serve' }),
      })
      .appendTask({
        type: 'task_ended',
        session: mainId(),
        task: taskInfo(finishedTask(5)),
      });
    const { plan } = await planOf(stream);
    const work = plan.nodes.flatMap((node) => (node.shape === 'work' ? [node] : []));

    expect(work.map((node) => [node.id, node.closed.kind, node.closed.state, node.lost])).toEqual([
      ['c2', 'command', 'completed', false],
      ['s3', 'service', 'lost', true],
    ]);
  });

  it('counts a repeated session update as nothing, so the old cursors are the same', async () => {
    const once = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('a') })
      .appendUpdate({ type: 'session_started', session: childInfo() });
    const repeated = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_status', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('a') })
      .appendUpdate({ type: 'session_started', session: childInfo() });

    expect((await planOf(once)).plan.nodes[1]?.spawnedAt).toBe(
      (await planOf(repeated)).plan.nodes[1]?.spawnedAt,
    );
  });

  it('takes a sub-agent of a sub-agent as a child of the sub-agent', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendUpdate({ type: 'session_started', session: grandchildInfo() })
      .appendEvent({ session: grandchildId(), body: loopBody.text('deep') });
    const { plan } = await planOf(stream);

    expect(plan.nodes.map((node) => [node.id, node.parent])).toEqual([
      ['a1', undefined],
      ['a2', 'a1'],
      ['a3', 'a2'],
    ]);
  });

  it('makes a session that ended and began again a node of its own, as a reopen does', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('first life') })
      .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('completed')) })
      .appendUpdate({ type: 'session_idle', session: mainInfo(idleAfter('completed')) })
      .appendUpdate({ type: 'session_resumed', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('second life') });
    const { plan } = await planOf(stream);

    expect(plan.nodes.map((node) => [node.id, node.parent, node.closed.state])).toEqual([
      ['a1', undefined, 'completed'],
      ['a2', undefined, 'lost'],
    ]);
  });

  it('gives a session that never carried a snapshot a node from what the index says, and counts it', async () => {
    const stream = new OldStream().appendEvent({ session: mainId(), body: loopBody.text('hi') });
    const { plan, problems } = await planOf(stream);

    expect(plan.nodes[0]?.opened).toMatchObject({ id: 'a1', title: 'Old chat', kind: 'agent' });
    expect(problems).toContainEqual({ kind: 'session_without_info', count: 1 });
  });

  it('rejects with a typed error that names no content when a source cannot be read', async () => {
    const sources = sourcesOf({ entries: [], history: [] });
    const failing = {
      ...sources,
      stream: () => {
        throw new Error('a secret title in /home/someone/file');
      },
    };

    const caught = await planPreChannel(failing).catch((caughtError: unknown) => caughtError);

    expect(caught).toBeInstanceOf(PreChannelError);
    expect(caught).toMatchObject({ reason: 'stream_unreadable' });
    expect(caught instanceof Error && caught.message).not.toMatch(/secret|home/u);
  });
});
