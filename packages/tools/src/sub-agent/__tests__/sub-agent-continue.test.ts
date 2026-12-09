import { afterEach, describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import type { RunWithRegistries } from '../../testing/registry-scopes.types.js';
import { createMessageAgentTool } from '../message-agent.tool.js';
import { createAgentResumes } from '../sub-agent-resumes.helper.js';
import { createSubAgentTool } from '../sub-agent.tool.js';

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
 * `done N`, and leaves the child idle with how it ended. `seen` holds each run's seed.
 */
function world(options: { withResumes?: boolean; hold?: boolean } = {}) {
  const { withResumes = true, hold = false } = options;
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const resumes = withResumes ? createAgentResumes() : undefined;
  const seen: string[][] = [];
  const release = Promise.withResolvers<undefined>();
  const runAgent: RunWithRegistries = async ({ messages, session }) => {
    const { registry, ref } = session;

    if (registry.get(ref.id)?.state === 'idle') registry.resume(ref.id);

    seen.push(textsOf(messages));

    if (hold) await release.promise;

    registry.idle({ id: ref.id, outcome: 'completed' });

    return {
      reason: 'completed',
      messages: [...messages, { role: 'assistant', content: `done ${seen.length}`, toolCalls: [] }],
    };
  };
  const scopes = registryScopes({ sessions, tasks, runAgent });
  const start = createSubAgentTool({ scopes, provider, tools: [], ...(resumes && { resumes }) });
  const message = createMessageAgentTool({
    sessions,
    children: scopes.children,
    taskControl: scopes.taskControl,
    ...(resumes && { resumes }),
  });
  const as = (session: SessionRef) => toolRunner([start, message], session);

  return { sessions, seen, as, release, main: sessions.startMain({ title: 'Main' }) };
}

/** Takes the report of the settled run as the loop does at a turn boundary, leaving the sub-agent. */
function deliver(params: { sessions: SessionRegistry; owner: SessionRef }) {
  tasks.takeUnreported();
  tasks.releaseFinished(params.owner.id);
}

/** The text a tool call answered. */
const answerOf = (result: { role: string; content?: unknown }) =>
  result.role === 'tool' && typeof result.content === 'string' ? result.content : '';

async function startAgent(w: ReturnType<typeof world>) {
  const result = await w.as(w.main)('s1', 'start_agent', {
    title: 'Reader',
    task: 'Read the cache.',
  });
  const child = w.sessions.list().find((session) => session.title === 'Reader');

  await tasks.nextSettled();

  return { result, child };
}

/** Starts the sub-agent and messages it at once, before its report could have been delivered. */
async function messageFirstAgent(w: ReturnType<typeof world>) {
  const { child } = await startAgent(w);
  const answer = await w.as(w.main)('m1', 'message_agent', { session: child?.id, message: 'x' });

  return { child, answer };
}

describe('message_agent to an idle sub-agent', () => {
  it('starts its next run on the history it already has, as a new task on the same node', async () => {
    const w = world();
    const { child } = await startAgent(w);
    const nodesBefore = w.sessions.nodes.list().length;

    deliver({ sessions: w.sessions, owner: w.main });

    expect(child && w.sessions.get(child.id)).toMatchObject({ state: 'idle' });

    const answer = await w.as(w.main)('m1', 'message_agent', {
      session: child?.id,
      message: 'And the eviction policy?',
    });

    await tasks.nextSettled();

    expect(answerOf(answer)).toContain('Continuing idle sub-agent "Reader"');
    // The second run is seeded with the first's whole history and the message as its new prompt.
    expect(w.seen[1]).toEqual(['Read the cache.', 'done 1', 'And the eviction policy?']);
    expect(child && w.sessions.get(child.id)).toMatchObject({
      state: 'idle',
      lastOutcome: 'completed',
    });
    expect(w.sessions.nodes.list()).toHaveLength(nodesBefore);
    // Each run is a task of its own, delivered on its own with its own report.
    expect(tasks.takeUnreported().map((task) => task.status)).toEqual(['completed']);
  });

  it('can go on again after the second run', async () => {
    const w = world();
    const { child } = await startAgent(w);

    deliver({ sessions: w.sessions, owner: w.main });
    await w.as(w.main)('m1', 'message_agent', { session: child?.id, message: 'Two' });
    await tasks.nextSettled();
    deliver({ sessions: w.sessions, owner: w.main });
    await w.as(w.main)('m2', 'message_agent', { session: child?.id, message: 'Three' });
    await tasks.nextSettled();

    expect(w.seen[2]).toEqual(['Read the cache.', 'done 1', 'Two', 'done 2', 'Three']);
  });

  it('refuses while the report of its last run has not reached the sender', async () => {
    const w = world();
    const { answer } = await messageFirstAgent(w);

    expect(answer).toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('has not reached you yet');
    expect(w.seen).toHaveLength(1);
  });

  it('queues a message from above its starter, which only the starter turns into a run', async () => {
    const w = world();
    const middle = w.sessions.startChild({
      parentId: w.main.id,
      startedByCall: callIdSchema.parse('mid'),
      title: 'Middle',
    });

    await w.as(middle)('s1', 'start_agent', { title: 'Reader', task: 'Read the cache.' });
    await tasks.nextSettled();

    const child = w.sessions.list().find((session) => session.title === 'Reader');
    const answer = await w.as(w.main)('m1', 'message_agent', { session: child?.id, message: 'hi' });

    expect(answerOf(answer)).toContain('Sent to idle sub-agent "Reader"');
    expect(w.seen).toHaveLength(1);
    expect(child && w.sessions.takeMessages(child.id)).toHaveLength(1);
  });

  it('refuses a sub-agent nothing remembers how to run, saying so', async () => {
    const { answer } = await messageFirstAgent(world({ withResumes: false }));

    expect(answer).toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('cannot be continued from here');
  });

  it('refuses a sub-agent that was closed, as released', async () => {
    const w = world();
    const { child } = await startAgent(w);

    deliver({ sessions: w.sessions, owner: w.main });
    expect(child && w.sessions.closeAgent(child.id)).toBe(true);

    const answer = await w.as(w.main)('m1', 'message_agent', { session: child?.id, message: 'x' });

    expect(answer).toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('closed or released');
  });

  it('steers a sub-agent that is still working, as before, and starts no run', async () => {
    const w = world({ hold: true });
    const started = await w.as(w.main)('s1', 'start_agent', { title: 'Reader', task: 'Read.' });
    const child = w.sessions.list().find((session) => session.title === 'Reader');
    const answer = await w.as(w.main)('m1', 'message_agent', {
      session: child?.id,
      message: 'Hurry',
    });

    expect(started).not.toMatchObject({ isError: true });
    expect(answerOf(answer)).toContain('Sent to sub-agent "Reader"');
    expect(answerOf(answer)).toContain('at its next step');
    expect(w.seen).toHaveLength(1);

    w.release.resolve(undefined);
    await tasks.nextSettled();
  });
});
