import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { ScopeLimitError } from '../../errors/scopes.errors.js';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { MAX_SCOPE_CHILDREN } from '../run-services.constants.js';

/** The session registry's methods that add to the combined stream: no scope may hand one out. */
const PUBLISHERS = Object.getOwnPropertyNames(SessionRegistry.prototype).filter((name) =>
  name.startsWith('publish'),
);

const clock = useFixedClock();
const STEP_MS = 1000;

const call = (id: string) => callIdSchema.parse(id);
// Typed as a session id, the value is the one a user's message carries.
const userSender = sessionIdSchema.parse('user');
const grants = ['sub-agent:create', 'sub-agent:message', 'sub-agent:observe', 'sub-agent:report'];
const owner = (name: string) => ({ name, requires: [CHILD_SESSIONS.name], grants });

/** Two extensions with the same grants over one run, and the child each started under the main session. */
async function twoOwners() {
  const run = scopeRun();

  await run.activate([owner('a'), owner('b')]);

  const a = run.servicesOf('a').get(CHILD_SESSIONS);
  const b = run.servicesOf('b').get(CHILD_SESSIONS);
  const parentId = run.harness.mainSession.id;
  const childOfA = a.startChild({ parentId, startedByCall: call('ca'), title: 'a' });
  const childOfB = b.startChild({ parentId, startedByCall: call('cb'), title: 'b' });

  return { run, a, b, childOfA, childOfB, parentId };
}

describe('the child-sessions service: grants', () => {
  it('refuses each verb without its grant, naming the extension and the grant', async () => {
    const run = scopeRun();
    const main = run.harness.mainSession.id;

    await run.activate([{ name: 'none', requires: [CHILD_SESSIONS.name], grants: [] }]);

    const scope = run.servicesOf('none').get(CHILD_SESSIONS);
    const verbs: [string, () => unknown][] = [
      [
        'sub-agent:create',
        () => scope.startChild({ parentId: main, startedByCall: call('c'), title: 't' }),
      ],
      [
        'sub-agent:create',
        () => scope.setModel({ id: main, modelId: modelIdSchema.parse(randomUUID()) }),
      ],
      ['sub-agent:message', () => scope.send({ id: main, content: 'x', from: main })],
      ['sub-agent:report', () => scope.report({ id: main, status: 'x' })],
      ['sub-agent:observe', () => scope.onUpdate(() => undefined)],
      ['sub-agent:create', () => scope.close(main)],
    ];

    for (const [grant, verb] of verbs) {
      expect(verb).toThrow(ExtensionUndeclaredError);
      expect(verb).toThrow(new RegExp(`none.*${grant}|${grant}.*none`, 's'));
    }
  });

  it('checks each grant on its own: create alone does not allow messaging', async () => {
    const run = scopeRun();
    const main = run.harness.mainSession.id;

    await run.activate([
      { name: 'maker', requires: [CHILD_SESSIONS.name], grants: ['sub-agent:create'] },
    ]);

    const scope = run.servicesOf('maker').get(CHILD_SESSIONS);
    const child = scope.startChild({ parentId: main, startedByCall: call('c'), title: 't' });

    expect(() => scope.send({ id: child.id, content: 'x', from: main })).toThrow(
      /sub-agent:message/,
    );
    expect(() => scope.report({ id: child.id, status: 'x' })).toThrow(/sub-agent:report/);
    expect(() => scope.onUpdate(() => undefined)).toThrow(/sub-agent:observe/);
  });
});

describe('the child-sessions service: starting', () => {
  it('starts a child under the main session and under a child it owns', async () => {
    const { a, childOfA } = await twoOwners();
    const grandchild = a.startChild({
      parentId: childOfA.id,
      startedByCall: call('deep'),
      title: 'deep',
    });

    expect(grandchild.depth).toBe(childOfA.depth + 1);
  });

  it('refuses a parent it does not own, as an unknown session', async () => {
    const { a, childOfB } = await twoOwners();

    expect(() =>
      a.startChild({ parentId: childOfB.id, startedByCall: call('x'), title: 'x' }),
    ).toThrow(SessionError);
    expect(() =>
      a.startChild({ parentId: childOfB.id, startedByCall: call('x'), title: 'x' }),
    ).toThrow(/Unknown session/);
  });

  it('accepts a call id a sibling used before: a provider may reuse them across turns', async () => {
    const { a, b, parentId } = await twoOwners();

    expect(() =>
      a.startChild({ parentId, startedByCall: call('ca'), title: 'again' }),
    ).not.toThrow();
    expect(() => b.startChild({ parentId, startedByCall: call('ca'), title: 'x' })).not.toThrow();
  });

  it('returns a frozen copy: changing it throws and cannot redirect what the scope does', async () => {
    const { run, a, childOfA, parentId } = await twoOwners();
    const forged = childOfA as { id: string };

    expect(Object.isFrozen(childOfA)).toBe(true);
    expect(() => {
      forged.id = parentId;
    }).toThrow(TypeError);
    expect(childOfA.id).not.toBe(parentId);
    // The same child, named by the unchanged copy, still runs as itself.
    expect(() => a.report({ id: childOfA.id, status: 'ok' })).not.toThrow();
    expect(run.harness.sessions.get(parentId)?.status).toBeUndefined();
  });

  it('hands out a new copy each time and keeps its own record apart from them', async () => {
    const { a, childOfA, parentId } = await twoOwners();
    const other = a.startChild({ parentId, startedByCall: call('x'), title: 'x' });

    expect(other).not.toBe(childOfA);
    expect(Object.isFrozen(other)).toBe(true);
  });
});

describe('the child-sessions service: how many sub-agents a scope holds', () => {
  it('refuses a child past its share, leaves another scope’s room alone, and takes one again once one is released', async () => {
    const { run, a, b, childOfA, parentId } = await twoOwners();
    const start = (scope: typeof a, title: string) =>
      scope.startChild({ parentId, startedByCall: call(title), title });

    // `a` holds one already (`childOfA`).
    for (let held = 1; held < MAX_SCOPE_CHILDREN; held++) start(a, `child-${String(held)}`);

    expect(() => start(a, 'one too many')).toThrow(ScopeLimitError);
    // Another scope has its own share of the nodes the conversation holds.
    expect(run.harness.sessions.get(start(b, 'b-child').id)?.title).toBe('b-child');

    // A child released elsewhere (the loop does it for a delivered sub-agent) stops counting.
    run.harness.sessions.end({ id: childOfA.id, state: 'completed' });
    run.harness.sessions.release(childOfA.id);

    expect(run.harness.sessions.get(start(a, 'room again').id)?.title).toBe('room again');
    expect(() => start(a, 'and now full again')).toThrow(ScopeLimitError);
  });
});

/**
 * A scope holding as many sub-agents as it may, under the main session. `children` are in the order
 * they started; `start` takes one more, which is what makes the scope close idle ones.
 */
async function fullScope() {
  const { run, a, childOfA, parentId } = await twoOwners();
  const start = (title: string) => a.startChild({ parentId, startedByCall: call(title), title });
  const children = [childOfA];

  for (let held = 1; held < MAX_SCOPE_CHILDREN; held++) {
    children.push(start(`child-${String(held)}`));
  }

  const idOf = (index: number) => children[index]?.id ?? parentId;
  const sessions = run.harness.sessions;
  /**
   * The children at `indexes` finish a run and stay idle, in the order given and a step apart, so
   * the first is the least recently active; the others go on running.
   */
  const finishRuns = (...indexes: number[]) => {
    for (const index of indexes) {
      clock.advance(STEP_MS);
      sessions.idle({ id: idOf(index), outcome: 'completed' });
    }
  };
  /** Takes one more child, so the scope has to make room, and answers whether it was started. */
  const startFresh = () => sessions.get(start('fresh').id)?.title === 'fresh';

  return { run, sessions, parentId, start, idOf, finishRuns, startFresh };
}

describe('the child-sessions service: closing a sub-agent', () => {
  it('closes an idle child it owns, and frees its session and its slot', async () => {
    const { run, a, childOfA } = await twoOwners();
    const sessions = run.harness.sessions;

    sessions.idle({ id: childOfA.id, outcome: 'completed' });

    expect(a.close(childOfA.id)).toBe(true);
    expect(sessions.isReleased(childOfA.id)).toBe(true);
    expect(sessions.get(childOfA.id)).toBeUndefined();
  });

  it('changes nothing for a child that is running, or whose report is not delivered yet', async () => {
    const { run, a, childOfA, parentId } = await twoOwners();
    const sessions = run.harness.sessions;
    const held = Promise.withResolvers<{ exitCode: number; report: string }>();

    expect(a.close(childOfA.id)).toBe(false);
    expect(sessions.get(childOfA.id)?.state).toBe('running');

    run.harness.tasks.start({
      command: 'sub-agent',
      description: 'owed',
      callId: call('owed-call'),
      sessionId: parentId,
      agentSessionId: childOfA.id,
      backgroundKind: 'agent',
      run: () => held.promise,
    });
    sessions.idle({ id: childOfA.id, outcome: 'completed' });

    expect(a.close(childOfA.id)).toBe(false);
    expect(sessions.get(childOfA.id)?.state).toBe('idle');

    held.resolve({ exitCode: 0, report: 'done' });
    await run.harness.tasks.nextSettled();
  });

  it('changes nothing while a session under it still holds a report it owes', async () => {
    const { run, a, childOfA } = await twoOwners();
    const sessions = run.harness.sessions;
    const grandchild = a.startChild({
      parentId: childOfA.id,
      startedByCall: call('gc'),
      title: 'grandchild',
    });
    const held = Promise.withResolvers<{ exitCode: number; report: string }>();

    run.harness.tasks.start({
      command: 'sub-agent',
      description: 'owed',
      callId: call('owed-call'),
      sessionId: childOfA.id,
      agentSessionId: grandchild.id,
      backgroundKind: 'agent',
      run: () => held.promise,
    });
    sessions.idle({ id: grandchild.id, outcome: 'completed' });
    sessions.idle({ id: childOfA.id, outcome: 'completed' });

    // Closing the child would end and release the grandchild, and the report it owes with it.
    expect(a.close(childOfA.id)).toBe(false);
    expect(sessions.get(grandchild.id)?.state).toBe('idle');

    held.resolve({ exitCode: 0, report: 'done' });
    await run.harness.tasks.nextSettled();
  });

  it('treats another extension’s child as unknown', async () => {
    const { run, a, childOfB } = await twoOwners();

    run.harness.sessions.idle({ id: childOfB.id, outcome: 'completed' });

    expect(() => a.close(childOfB.id)).toThrow(SessionError);
    expect(run.harness.sessions.get(childOfB.id)?.state).toBe('idle');
  });
});

describe('the child-sessions service: sub-agents that stayed idle', () => {
  it('closes the least recently active idle ones to make room at the limit, and never one that is running', async () => {
    const { sessions, start, idOf, finishRuns, startFresh } = await fullScope();

    // The first is running. The third went idle before the second: it started later but was
    // active less recently, so it is the one that goes first.
    finishRuns(2, 1);

    expect(startFresh()).toBe(true);
    expect(sessions.isReleased(idOf(2))).toBe(true);
    expect(sessions.get(idOf(0))?.state).toBe('running');
    // One closed made room for one: the next idle one is still there until room is needed again.
    expect(sessions.get(idOf(1))?.state).toBe('idle');
    expect(() => start('no room')).not.toThrow();
    expect(sessions.isReleased(idOf(1))).toBe(true);
    expect(() => start('and now none idle is left')).toThrow(ScopeLimitError);
  });

  it('never closes an idle one whose report has not been delivered, and closes the next idle one instead', async () => {
    const { run, sessions, parentId, idOf, finishRuns, startFresh } = await fullScope();
    const held = Promise.withResolvers<{ exitCode: number; report: string }>();

    // Child 1 finished a run, but the task that carries its report is still held by the registry.
    run.harness.tasks.start({
      command: 'sub-agent',
      description: 'owed',
      callId: call('owed-call'),
      sessionId: parentId,
      agentSessionId: idOf(1),
      backgroundKind: 'agent',
      run: () => held.promise,
    });
    finishRuns(1, 2);

    expect(startFresh()).toBe(true);
    expect(sessions.get(idOf(1))?.state).toBe('idle');
    expect(sessions.isReleased(idOf(2))).toBe(true);

    held.resolve({ exitCode: 0, report: 'done' });
    await run.harness.tasks.nextSettled();
  });
});

describe('the child-sessions service: ownership', () => {
  it('lets each extension act on its own child and treats a foreign one as unknown', async () => {
    const { run, a, childOfA, childOfB } = await twoOwners();
    const main = run.harness.mainSession.id;
    const modelId = modelIdSchema.parse(randomUUID());

    a.setModel({ id: childOfA.id, modelId });
    a.send({ id: childOfA.id, content: 'hello', from: main });
    a.report({ id: childOfA.id, status: 'working' });

    expect(run.harness.sessions.get(childOfA.id)).toMatchObject({ modelId, status: 'working' });
    expect(run.harness.sessions.hasMessages(childOfA.id)).toBe(true);

    for (const act of [
      () => a.setModel({ id: childOfB.id, modelId }),
      () => a.send({ id: childOfB.id, content: 'hello', from: main }),
      () => a.report({ id: childOfB.id, status: 'mine now' }),
    ]) {
      expect(act).toThrow(SessionError);
      expect(act).toThrow(/Unknown session/);
    }

    expect(run.harness.sessions.hasMessages(childOfB.id)).toBe(false);
    expect(run.harness.sessions.get(childOfB.id)?.status).toBeUndefined();
  });

  it('never lets a message come from the user, a stranger or another extension’s child', async () => {
    const { run, a, childOfA, childOfB } = await twoOwners();

    // The type forbids 'user'; a caller that ignores it is refused all the same.
    for (const from of [userSender, childOfB.id, sessionIdSchema.parse('stranger')]) {
      expect(() => a.send({ id: childOfA.id, content: 'x', from })).toThrow(SessionError);
    }

    expect(run.harness.sessions.hasMessages(childOfA.id)).toBe(false);
  });

  it('lets an owned child steer its own sub-agent, and the registry’s ancestor rule still applies', async () => {
    const { run, a, childOfA } = await twoOwners();
    const grandchild = a.startChild({
      parentId: childOfA.id,
      startedByCall: call('deep'),
      title: 'deep',
    });

    a.send({ id: grandchild.id, content: 'from its parent', from: childOfA.id });

    expect(run.harness.sessions.hasMessages(grandchild.id)).toBe(true);
    // An owned child is not an ancestor of its sibling: the registry refuses.
    const sibling = a.startChild({
      parentId: run.harness.mainSession.id,
      startedByCall: call('sib'),
      title: 'sibling',
    });

    expect(() => a.send({ id: sibling.id, content: 'x', from: childOfA.id })).toThrow(
      /did not start/,
    );
  });

  it('delivers updates of owned children only, judged when each update arrives', async () => {
    const { run, a, childOfA, childOfB } = await twoOwners();
    const heard: string[] = [];

    a.onUpdate((update) => heard.push(`${update.type}:${update.session.id}`));
    run.harness.sessions.report({ id: childOfB.id, status: 'not for a' });
    run.harness.sessions.report({ id: childOfA.id, status: 'for a' });

    const later = a.startChild({
      parentId: childOfA.id,
      startedByCall: call('later'),
      title: 'later',
    });

    run.harness.sessions.report({ id: later.id, status: 'owned later' });

    // A child is owned once `startChild` returns, so the update announcing its start is not heard.
    expect(heard).toEqual([`session_status:${childOfA.id}`, `session_status:${later.id}`]);
  });

  it('gives a second extension with the same grants its own, empty ownership', async () => {
    const { b, childOfA } = await twoOwners();

    expect(() => b.report({ id: childOfA.id, status: 'x' })).toThrow(/Unknown session/);
  });
});

describe('the child-sessions service: what it leaves out', () => {
  it('has no member that publishes, ends, releases, reads inboxes or reaches the registries', async () => {
    const { a } = await twoOwners();

    expect(PUBLISHERS).toContain('publishItem');

    for (const name of [
      // Every way the registry adds to the run feed, read from it so a new one is covered too.
      ...PUBLISHERS,
      'end',
      'idle',
      'resume',
      'release',
      'releaseAgent',
      'queueNotice',
      'takeNotices',
      'takeMessages',
      'hasMessages',
      'subscribe',
      'subscribeRun',
      'cancelAll',
      'cancelSession',
      'sessions',
      'registry',
      'tasks',
    ]) {
      expect(name in a).toBe(false);
    }

    expect(Object.isFrozen(a)).toBe(true);
  });

  it('throws deactivated from every method once the host stops the extension', async () => {
    const run = scopeRun();
    const { deactivate } = await run.activate([owner('a')]);
    const scope = run.servicesOf('a').get(CHILD_SESSIONS);
    const main = run.harness.mainSession.id;
    const heard: unknown[] = [];

    scope.onUpdate((update) => heard.push(update));
    await deactivate();

    for (const act of [
      () => scope.startChild({ parentId: main, startedByCall: call('c'), title: 't' }),
      () => scope.send({ id: main, content: 'x', from: main }),
      () => scope.report({ id: main, status: 'x' }),
      () => scope.onUpdate(() => undefined),
    ]) {
      expect(act).toThrow(ScopeDeactivatedError);
    }

    run.harness.sessions.report({ id: main, status: 'later' });

    expect(heard).toEqual([]);
  });
});
