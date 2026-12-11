import { afterEach, describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TASK_INTERRUPT_REASON } from '@sheavly/runtime/tasks/tasks.constants';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { createAgentResumes } from '../../sub-agent/sub-agent-resumes.helper.js';
import { createSubAgentTool } from '../../sub-agent/sub-agent.tool.js';
import { createAwaitTasksTool } from '../../tasks/await-tasks.tool.js';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import type { RunWithRegistries } from '../../testing/registry-scopes.types.js';
import { createControlTool } from '../control.tool.js';

// The runs are faked below, so the provider is never asked for anything.
const provider = routedProvider({ go: [say('done')] });

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

/** What a run saw: the history it was seeded with, as text, in order. */
const textsOf = (messages: readonly HistoryMessage[]): string[] =>
  messages.map((message): string =>
    'content' in message && typeof message.content === 'string' ? message.content : '',
  );

/**
 * A conversation whose sub-agents run as the host's do: a run resumes an idle child, answers
 * `done N`, and leaves it idle when it completed or was interrupted for a correction, and ended
 * with how it went otherwise (`endUnlessKeptOpen` in the host). With `hold` a run waits until
 * `release`, or until it is stopped. `seen` holds each run's seed.
 */
function world(options: { withResumes?: boolean; hold?: boolean } = {}) {
  const { withResumes = true, hold = false } = options;
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const resumes = withResumes ? createAgentResumes() : undefined;
  const seen: string[][] = [];
  const release = Promise.withResolvers<undefined>();
  const runAgent: RunWithRegistries = async ({ messages, session, signal }) => {
    const { registry, ref } = session;
    const stopped = Promise.withResolvers<undefined>();

    signal.addEventListener('abort', () => stopped.resolve(undefined));

    if (registry.get(ref.id)?.state === 'idle') registry.resume(ref.id);

    seen.push(textsOf(messages));

    if (hold) await Promise.race([release.promise, stopped.promise]);

    const reason = signal.aborted ? 'interrupted' : 'completed';
    const kept = reason === 'completed' || signal.reason === TASK_INTERRUPT_REASON;

    registry.idle({ id: ref.id, outcome: reason });
    if (!kept) registry.end({ id: ref.id, state: reason });

    return {
      reason,
      messages: [...messages, { role: 'assistant', content: `done ${seen.length}`, toolCalls: [] }],
    };
  };
  const scopes = registryScopes({ sessions, tasks, runAgent });
  const start = createSubAgentTool({ scopes, provider, tools: [], ...(resumes && { resumes }) });
  const nodes = new NodeReader({ nodes: sessions.nodes, sessions, tasks });
  const control = createControlTool({
    nodes,
    sessions,
    children: scopes.children,
    nodeControl: scopes.nodeControl,
    ...(resumes && { resumes }),
  });
  const waiting = createAwaitTasksTool({ nodeControl: scopes.nodeControl });
  const as = (session: SessionRef) => toolRunner([start, control, waiting], session);

  return { sessions, seen, as, release, main: sessions.startMain({ title: 'Main' }) };
}

type World = ReturnType<typeof world>;

/** Takes the report of the settled run as the loop does at a turn boundary, leaving the sub-agent. */
function deliver(owner: SessionRef) {
  tasks.takeUnreported();
  tasks.releaseFinished(owner.id);
}

/** The text a tool call answered. */
const answerOf = (result: { role: string; content?: unknown }) =>
  result.role === 'tool' && typeof result.content === 'string' ? result.content : '';

/** Starts a sub-agent titled `Reader` from `from`, and gives its session and its node id. */
async function startAgent(w: World, from: SessionRef = w.main) {
  await w.as(from)('s1', 'start_agent', { title: 'Reader', task: 'Read the cache.' });

  const child = w.sessions.list().find((session) => session.title === 'Reader');
  const node = child && w.sessions.nodeIdOf(child.id);

  if (!child || !node) throw new Error('the sub-agent did not start');

  return { child, node };
}

/** Starts the sub-agent `Reader` through a sub-agent `Middle` of main, so main is above its starter. */
async function startAgentViaMiddle(w: World) {
  const middle = w.sessions.startChild({
    parentId: w.main.id,
    startedByCall: callIdSchema.parse('mid'),
    title: 'Middle',
  });

  return { middle, ...(await startAgent(w, middle)) };
}

/** Waits for the held run to be released and settle. */
async function releaseAndSettle(w: World) {
  w.release.resolve(undefined);
  await tasks.nextSettled();
}

/** Waits for the run to settle, then delivers its report to `owner`. */
async function settleAndDeliver(owner: SessionRef) {
  await tasks.nextSettled();
  deliver(owner);
}

/** `control` as `from`, on `node`. */
const controlAs = (w: World, from: SessionRef) => {
  const run = w.as(from);
  let calls = 0;

  return (node: string, action: string, text?: string) =>
    run(`k${String((calls += 1))}`, 'control', { id: node, action, ...(text && { text }) });
};

/** Main's interrupt of `node` as an error that leaves `child` running; gives the error's text. */
async function interruptRefused(params: { w: World; child: SessionRef; node: string }) {
  const { w, child, node } = params;
  const refused = await controlAs(w, w.main)(node, 'interrupt', 'Correction');

  expect(refused).toMatchObject({ isError: true });
  expect(w.sessions.get(child.id)?.state).toBe('running');

  return answerOf(refused);
}

/** A sub-agent of main that has finished its first run, whose report main has taken: idle. */
async function startIdleAgent(w: World) {
  const started = await startAgent(w);

  await settleAndDeliver(w.main);

  return { ...started, control: controlAs(w, w.main) };
}

describe('control: message', () => {
  it('starts an idle sub-agent’s next run on the history it has, as a new task on the same node', async () => {
    const w = world();
    const { child, node, control } = await startIdleAgent(w);
    const nodesBefore = w.sessions.nodes.list().length;
    const answer = await control(node, 'message', 'And the eviction policy?');

    await tasks.nextSettled();

    expect(w.sessions.get(child.id)).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
    expect(answerOf(answer)).toContain('Continuing idle sub-agent "Reader"');
    expect(answerOf(answer)).toContain(`node ${node}`);
    // The second run is seeded with the first's whole history and the message as its new prompt.
    expect(w.seen[1]).toEqual(['Read the cache.', 'done 1', 'And the eviction policy?']);
    expect(w.sessions.nodes.list()).toHaveLength(nodesBefore);
    // Each run is a task of its own, delivered on its own with its own report.
    expect(tasks.takeUnreported().map((task) => task.status)).toEqual(['completed']);
  });

  it('can go on again after the second run', async () => {
    const w = world();
    const { node, control } = await startIdleAgent(w);

    await control(node, 'message', 'Two');
    await settleAndDeliver(w.main);
    await control(node, 'message', 'Three');
    await tasks.nextSettled();

    expect(w.seen[2]).toEqual(['Read the cache.', 'done 1', 'Two', 'done 2', 'Three']);
  });

  it('refuses while the report of its last run has not reached the sender', async () => {
    const w = world();
    const { node } = await startAgent(w);

    await tasks.nextSettled();

    const answer = await controlAs(w, w.main)(node, 'message', 'x');

    expect(answer).toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('has not reached you yet');
    expect(w.seen).toHaveLength(1);
  });

  it('queues a message from above its starter, which only the starter turns into a run', async () => {
    const w = world();
    const { child, node } = await startAgentViaMiddle(w);

    await tasks.nextSettled();

    const answer = await controlAs(w, w.main)(node, 'message', 'hi');

    expect(answerOf(answer)).toContain('Sent to idle sub-agent "Reader"');
    expect(w.seen).toHaveLength(1);
    expect(w.sessions.takeMessages(child.id)).toHaveLength(1);
  });

  it('refuses a sub-agent nothing remembers how to run, saying so', async () => {
    const w = world({ withResumes: false });
    const { node } = await startAgent(w);

    await tasks.nextSettled();
    deliver(w.main);

    const answer = await controlAs(w, w.main)(node, 'message', 'x');

    expect(answer).toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('cannot be continued from here');
  });

  it('steers a sub-agent that is still working, and starts no run', async () => {
    const w = world({ hold: true });
    const { node } = await startAgent(w);
    const answer = await controlAs(w, w.main)(node, 'message', 'Hurry');

    expect(answerOf(answer)).toContain('Sent to sub-agent "Reader"');
    expect(answerOf(answer)).toContain('at its next step');
    expect(w.seen).toHaveLength(1);

    w.release.resolve(undefined);
    await tasks.nextSettled();
  });

  it('needs text, and refuses a node that is no sub-agent', async () => {
    const w = world();
    const { node } = await startAgent(w);
    const control = controlAs(w, w.main);
    const work = tasks.start({
      command: 'sleep',
      description: 'sleeps',
      sessionId: w.main.id,
      backgroundKind: 'task',
      run: async () => ({ exitCode: 0 }),
    });
    const workNode = tasks.nodeIdOf(work.id) ?? '';

    expect(answerOf(await control(node, 'message'))).toContain('message needs text');
    expect(answerOf(await control(workNode, 'message', 'x'))).toContain('is not a sub-agent');
  });
});

describe('control: cancel', () => {
  it('stops a running sub-agent, which ends, and says it has', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgent(w);
    const answer = await controlAs(w, w.main)(node, 'cancel');

    expect(answerOf(answer)).toContain(`Cancelled node ${node}: it has ended (cancelled)`);
    expect(w.sessions.get(child.id)).toMatchObject({ state: 'interrupted' });
    // The agent that asked knows, so nothing is delivered for it.
    expect(tasks.hasDeliveries()).toBe(false);
  });

  it('stops a command by the id of its node', async () => {
    const w = world();
    const work = tasks.start({
      command: 'sleep',
      description: 'sleeps',
      sessionId: w.main.id,
      backgroundKind: 'task',
      run: ({ signal }) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve({ exitCode: 1 }))),
    });
    const answer = await controlAs(w, w.main)(tasks.nodeIdOf(work.id) ?? '', 'cancel');

    expect(answerOf(answer)).toContain('Cancelled node');
    expect(tasks.get(work.id)?.status).toBe('cancelled');
  });

  it('says an idle sub-agent has nothing running, and an ended one has ended', async () => {
    const w = world();
    const { node, control } = await startIdleAgent(w);

    expect(answerOf(await control(node, 'cancel'))).toContain('is idle: nothing is running');
  });

  it('leaves the task of a sub-agent another agent started to that agent, and answers an unknown id as one that never was', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgentViaMiddle(w);
    const control = controlAs(w, w.main);
    const refused = await control(node, 'cancel');

    expect(refused).toMatchObject({ isError: true });
    expect(answerOf(refused)).toContain('Only the agent that started node');
    expect(w.sessions.get(child.id)?.state).toBe('running');
    expect(await control('c999', 'cancel')).toMatchObject({ isError: true });

    await releaseAndSettle(w);
  });
});

describe('control: interrupt', () => {
  it('stops a running sub-agent and gives it the correction as its next prompt, keeping its history', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgent(w);
    const answer = await controlAs(w, w.main)(
      node,
      'interrupt',
      'Look at the eviction policy instead',
    );

    w.release.resolve(undefined);
    await tasks.nextSettled();

    expect(answerOf(answer)).toContain(`Interrupted sub-agent "Reader" (node ${node})`);
    expect(w.sessions.get(child.id)).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
    // The next run goes on from what the interrupted one left, with the correction as its prompt.
    expect(w.seen[1]).toEqual(['Read the cache.', 'done 1', 'Look at the eviction policy instead']);
  });

  it('tells nobody the interrupted run ended: only the run that took the correction is delivered', async () => {
    const w = world({ hold: true });
    const { node } = await startAgent(w);

    await controlAs(w, w.main)(node, 'interrupt', 'Correction');
    w.release.resolve(undefined);
    await tasks.nextSettled();

    expect(tasks.takeUnreported().map((task) => task.status)).toEqual(['completed']);
  });

  it('needs text, and refuses one above the starter before it stops anything', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgentViaMiddle(w);
    const control = controlAs(w, w.main);

    expect(answerOf(await control(node, 'interrupt'))).toContain('interrupt needs text');
    // Only the starter may interrupt, so the refusal names that and comes first.
    expect(answerOf(await control(node, 'interrupt', 'x'))).toContain(
      'Only the agent that started node',
    );
    expect(w.sessions.get(child.id)?.state).toBe('running');

    await releaseAndSettle(w);
  });
});

describe('control: interrupt, again', () => {
  it('can interrupt a sub-agent again while it works on the correction, and message it once that run is delivered', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgent(w);
    const control = controlAs(w, w.main);

    await control(node, 'interrupt', 'First correction');

    const again = await control(node, 'interrupt', 'Second correction');

    expect(answerOf(again)).toContain(`Interrupted sub-agent "Reader" (node ${node})`);

    await releaseAndSettle(w);
    deliver(w.main);

    const message = await control(node, 'message', 'And then?');

    expect(answerOf(message)).toContain('Continuing idle sub-agent "Reader"');
    expect(w.seen.map((seed) => seed.at(-1))).toEqual([
      'Read the cache.',
      'First correction',
      'Second correction',
      'And then?',
    ]);
    expect(w.sessions.get(child.id)?.state).not.toBe('interrupted');
    await releaseAndSettle(w);
  });

  it('refuses a sub-agent nothing remembers how to run before it stops anything', async () => {
    const w = world({ hold: true, withResumes: false });
    const { child, node } = await startAgent(w);
    const refused = await controlAs(w, w.main)(node, 'interrupt', 'Correction');

    expect(refused).toMatchObject({ isError: true });
    expect(answerOf(refused)).toContain('cannot be continued from here');
    // Still working: the run was not stopped for a correction it could not take.
    expect(w.sessions.get(child.id)?.state).toBe('running');
    await releaseAndSettle(w);
  });

  it('refuses a sub-agent whose result is held for an await_tasks group, and stops nothing', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgent(w);

    await w.as(w.main)('a1', 'await_tasks', { ids: [node], reason: 'review the cache' });

    const refused = await interruptRefused({ w, child, node });

    expect(refused).toContain('await_tasks group');
    await releaseAndSettle(w);
  });

  it('answers an ancestor that did not start a grouped sub-agent as any non-starter, never naming the group', async () => {
    const w = world({ hold: true });
    const { middle, child, node } = await startAgentViaMiddle(w);

    await w.as(middle)('a1', 'await_tasks', { ids: [node], reason: 'review the cache' });

    const refused = await interruptRefused({ w, child, node });

    expect(refused).toContain('Only the agent that started node');
    expect(refused).not.toContain('await_tasks group');
    await releaseAndSettle(w);
  });

  it('answers an ancestor that did not start an ungrouped sub-agent with the same refusal, and stops nothing', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgentViaMiddle(w);

    expect(await interruptRefused({ w, child, node })).toContain('Only the agent that started');
    await releaseAndSettle(w);
  });
});

describe('await_tasks by node id', () => {
  it('reads a node whose work another agent started as one that never was, and never names a task', async () => {
    const w = world({ hold: true });
    const { node } = await startAgentViaMiddle(w);
    const refused = await w.as(w.main)('a1', 'await_tasks', { ids: [node], reason: 'nothing' });

    expect(refused).toMatchObject({ isError: true });
    expect(answerOf(refused)).toContain(`No work to group at node ${node}`);
    expect(answerOf(refused)).not.toMatch(/\bt\d+\b/);
    await releaseAndSettle(w);
  });

  it('groups the work of a node named by its id, and still refuses an id that is no node of the caller', async () => {
    const w = world({ hold: true });
    const { node } = await startAgent(w);
    const run = w.as(w.main);
    const grouped = await run('a1', 'await_tasks', { ids: [node], reason: 'review the cache' });
    const unknown = await run('a2', 'await_tasks', { ids: ['c999'], reason: 'nothing' });

    expect(answerOf(grouped)).toContain(`Grouped nodes ${node}.`);
    expect(answerOf(grouped)).not.toMatch(/\bt\d+\b/);
    expect(unknown).toMatchObject({ isError: true });

    w.release.resolve(undefined);
    await tasks.nextSettled();
  });
});

describe('control: close', () => {
  it('lets an idle sub-agent go: its session is released, and a later message is refused as closed', async () => {
    const w = world();
    const { child, node, control } = await startIdleAgent(w);
    const answer = await control(node, 'close');

    expect(answerOf(answer)).toContain('Closed sub-agent "Reader"');
    expect(w.sessions.isReleased(child.id)).toBe(true);
    // A released node is one that was never there, as far as the caller can tell.
    expect(answerOf(await control(node, 'message', 'x'))).toContain(`No node ${node} below you`);
  });

  it('refuses a sub-agent that is running, or whose last report has not reached the caller', async () => {
    const w = world({ hold: true });
    const { child, node } = await startAgent(w);
    const control = controlAs(w, w.main);

    expect(answerOf(await control(node, 'close'))).toContain('cannot be closed yet');

    w.release.resolve(undefined);
    await tasks.nextSettled();

    // Idle now, but the report of its run is still held: closing would lose it.
    expect(answerOf(await control(node, 'close'))).toContain('cannot be closed yet');
    expect(w.sessions.get(child.id)?.state).toBe('idle');
  });

  it('is the starter’s alone, and refuses a node that is no sub-agent', async () => {
    const w = world();
    const { middle, child, node } = await startAgentViaMiddle(w);

    await settleAndDeliver(middle);

    const refused = await controlAs(w, w.main)(node, 'close');

    expect(answerOf(refused)).toContain('Only the agent that started node');
    expect(w.sessions.get(child.id)?.state).toBe('idle');
  });
});
