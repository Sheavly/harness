import { describe, expect, it } from 'vitest';
import { SessionRegistry } from '../sessions.service.js';
import { STARTED_BY, startDeepestSession } from '../../testing/sessions.fake.js';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';

/** What every sub-agent started in these tests is started by. */
const BY = { startedByCall: STARTED_BY };

const nope = sessionIdSchema.parse('nope');

/** A registry with a main session, a child of it and a grandchild. */
function threeLevels() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Main' });
  const child = sessions.startChild({ parentId: main.id, ...BY, title: 'Child' });
  const grandchild = sessions.startChild({ parentId: child.id, ...BY, title: 'Grandchild' });

  return { sessions, main, child, grandchild };
}

describe('who may message a sub-agent', () => {
  it('refuses the user, at any depth, and still lets the agent that started it steer it', () => {
    const { sessions, main, child, grandchild } = threeLevels();

    expect(() => sessions.send({ id: child.id, content: 'hi', from: 'user' })).toThrow(
      'only the agent that started it',
    );
    expect(() => sessions.send({ id: grandchild.id, content: 'hi', from: 'user' })).toThrow(
      'only the agent that started it',
    );
    // The main session still takes the user's messages, and a parent can steer its child.
    expect(() => sessions.send({ id: main.id, content: 'hi', from: 'user' })).not.toThrow();
    expect(() => sessions.send({ id: child.id, content: 'go', from: main.id })).not.toThrow();
    expect(sessions.takeMessages(child.id).map((message) => message.from)).toEqual([main.id]);
  });
});

describe('SessionRegistry', () => {
  it('gives every session a unique id, linked to its parent and the main session', () => {
    const { sessions, main, child, grandchild } = threeLevels();

    expect(main).toEqual({ id: main.id, rootId: main.id, depth: 1 });
    expect(child).toEqual({
      id: child.id,
      parentId: main.id,
      startedByCall: STARTED_BY,
      rootId: main.id,
      depth: 2,
    });
    expect(grandchild).toEqual({
      id: grandchild.id,
      parentId: child.id,
      startedByCall: STARTED_BY,
      rootId: main.id,
      depth: 3,
    });
    expect(new Set([main.id, child.id, grandchild.id]).size).toBe(3);
    expect(sessions.lineage(grandchild.id).map((s) => s.title)).toEqual([
      'Grandchild',
      'Child',
      'Main',
    ]);
    expect(sessions.children(main.id).map((s) => s.id)).toEqual([child.id]);
  });

  it('caps nesting at three levels: a fourth is refused', () => {
    const sessions = new SessionRegistry();
    const three = startDeepestSession(sessions);

    expect(() => sessions.startChild({ parentId: three.id, ...BY, title: '4' })).toThrow(
      'Sub-agents nest at most 3 levels',
    );
    expect(sessions.list()).toHaveLength(3);
  });

  it('refuses a sub-agent with no known, running parent, so none floats free', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    expect(() => sessions.startChild({ parentId: nope, ...BY, title: 'Orphan' })).toThrow(
      'Unknown parent session nope',
    );
    sessions.end({ id: main.id, state: 'completed' });
    expect(() => sessions.startChild({ parentId: main.id, ...BY, title: 'Late' })).toThrow(
      'has ended',
    );
  });

  it('records status reports and endings, and tells listeners in order', () => {
    const sessions = new SessionRegistry();
    const updates: string[] = [];

    sessions.subscribe((u) =>
      updates.push(`${u.type}:${u.session.title}:${u.session.status ?? ''}:${u.session.state}`),
    );

    const main = sessions.startMain({ title: 'Main' });

    sessions.report({ id: main.id, status: 'reading files' });
    sessions.report({ id: main.id, status: 'editing core package' });
    sessions.end({ id: main.id, state: 'completed' });
    sessions.report({ id: main.id, status: 'ignored after end' });
    sessions.end({ id: main.id, state: 'failed' }); // first ending wins

    expect(updates).toEqual([
      'session_started:Main::running',
      'session_status:Main:reading files:running',
      'session_status:Main:editing core package:running',
      'session_ended:Main:editing core package:completed',
    ]);
    expect(sessions.get(main.id)).toMatchObject({
      state: 'completed',
      status: 'editing core package',
    });
  });
});

describe('SessionRegistry inbox', () => {
  it('queues messages for a running session, oldest first, and takes them once', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    sessions.send({ id: main.id, content: 'one', from: 'user' });
    sessions.send({ id: main.id, content: 'two', from: 'user' });

    expect(sessions.hasMessages(main.id)).toBe(true);
    expect(sessions.takeMessages(main.id).map((m) => m.content)).toEqual(['one', 'two']);
    expect(sessions.takeMessages(main.id)).toEqual([]);
    expect(sessions.hasMessages(main.id)).toBe(false);
  });

  it('lets an ancestor message a sub-agent, and nobody else', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const a = sessions.startChild({ parentId: main.id, ...BY, title: 'A' });
    const aa = sessions.startChild({ parentId: a.id, ...BY, title: 'AA' });
    const b = sessions.startChild({ parentId: main.id, ...BY, title: 'B' });

    sessions.send({ id: aa.id, content: 'from parent', from: a.id });
    sessions.send({ id: aa.id, content: 'from main', from: main.id });
    expect(sessions.takeMessages(aa.id).map((m) => m.from)).toEqual([a.id, main.id]);

    expect(() => sessions.send({ id: aa.id, content: 'x', from: b.id })).toThrow('did not start');
    expect(() => sessions.send({ id: main.id, content: 'x', from: a.id })).toThrow('did not start');
    expect(() => sessions.send({ id: a.id, content: 'x', from: a.id })).toThrow('did not start');
    expect(() => sessions.send({ id: nope, content: 'x', from: 'user' })).toThrow(
      'Unknown session',
    );
  });

  it('refuses messages to an ended session', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    sessions.end({ id: main.id, state: 'completed' });
    expect(() => sessions.send({ id: main.id, content: 'late', from: 'user' })).toThrow(
      'has ended',
    );
  });

  it('tells listeners about each message', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const seen: string[] = [];

    sessions.subscribe((u) => {
      if (u.type === 'session_message') seen.push(`${u.session.id}:${u.message.content}`);
    });
    sessions.send({ id: main.id, content: 'hello', from: 'user' });

    expect(seen).toEqual([`${main.id}:hello`]);
  });

  it('wakes a loop waiting for a message, and when the session ends', async () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const woken: string[] = [];

    const first = sessions.nextMessage(main.id).then(() => woken.push('message'));

    sessions.send({ id: main.id, content: 'hi', from: 'user' });
    await first;

    const second = sessions.nextMessage(main.id).then(() => woken.push('ended'));

    sessions.end({ id: main.id, state: 'completed' });
    await second;

    expect(woken).toEqual(['message', 'ended']);
  });
});
