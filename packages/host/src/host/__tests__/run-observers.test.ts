import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import type { SessionId, SessionRef, SessionUpdate } from '@sheavly/protocol/session/session.types';
import { sessionUpdateSchema } from '@sheavly/protocol/session/session.validator';
import type { TaskUpdate } from '@sheavly/protocol/task/task.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { createSubAgentTool } from '@sheavly/tools/sub-agent/sub-agent.tool';
import { registryScopes } from '@sheavly/tools/testing/registry-scopes.fake';
import { createHarness } from '../host.helper.js';
import {
  calls,
  routedProvider,
  say,
  toolCall,
} from '@sheavly/testing/provider/routed-provider.fake';

/** What the in-process observers told, in the order they told it, whichever observer it was. */
type Heard =
  | { kind: 'update'; sessionId: SessionId; update: SessionUpdate }
  | { kind: 'event'; sessionId: SessionId; event: EntryEvent }
  | { kind: 'task'; sessionId: SessionId | undefined; update: TaskUpdate };

const call = (id: string, name: string, input: Record<string, unknown>) =>
  toolCall({ id, name, input });
const toolUse: StreamEvent = { type: 'done', stopReason: 'tool_use' };

/**
 * The main session starts two sub-agents at once; the first starts one of its own. Every
 * session's events, updates and tasks are collected from the registries' observers: the run feed
 * (`subscribeRun`), the session updates (`subscribe`) and the tasks (`observe`).
 */
async function runTree(): Promise<{
  sessions: SessionRegistry;
  heard: Heard[];
  main: SessionRef;
}> {
  const heard: Heard[] = [];
  const provider = routedProvider({
    Main: [
      () => [
        call('a', 'start_agent', { title: 'A', task: 'Task A' }),
        call('b', 'start_agent', { title: 'B', task: 'Task B' }),
        toolUse,
      ],
      say('main done'),
    ],
    'Task A': [calls(call('a1', 'start_agent', { title: 'A1', task: 'Task A1' })), say('a done')],
    'Task B': [calls(call('b1', 'report_status', { status: 'working on b' })), say('b done')],
    'Task A1': [say('a1 done')],
  });
  const { sessions, tasks, mainSession: main } = createHarness({ provider, title: 'Main' });

  sessions.subscribe((update) => {
    heard.push({ kind: 'update', sessionId: update.session.id, update });
  });
  sessions.subscribeRun((record) => {
    if ('event' in record) {
      heard.push({ kind: 'event', sessionId: record.sessionId, event: record.event });
    }
  });
  tasks.observe(({ update, sessionId }) => {
    heard.push({ kind: 'task', sessionId, update });
  });

  const startAgent = createSubAgentTool({
    scopes: registryScopes({ sessions, tasks, runAgent: runSession }),
    provider,
    tools: [],
  });

  await runSession({
    provider,
    tools: [startAgent],
    messages: [{ role: 'user', content: 'Main' }],
    tasks,
    session: { registry: sessions, ref: main },
  });

  return { sessions, heard, main };
}

/**
 * Every session the updates announced after the observers were attached, in the order they
 * started. A delivered sub-agent is released from the registry, so the updates are where the
 * sub-agents stay; the main session started before anything listened.
 */
function startedSessions(heard: Heard[]) {
  return heard.flatMap((each) =>
    each.kind === 'update' && each.update.type === 'session_started' ? [each.update.session] : [],
  );
}

/** The main session and the sub-agents, by title. */
function idsByTitle(params: { heard: Heard[]; main: SessionRef }): Record<string, SessionId> {
  const { heard, main } = params;

  return {
    Main: main.id,
    ...Object.fromEntries(startedSessions(heard).map((session) => [session.title, session.id])),
  };
}

describe("the in-process observers of a run's sessions", () => {
  it('have every session’s events and updates, valid, and each session’s events in its own order', async () => {
    const { sessions, heard, main } = await runTree();
    const ids = new Set(Object.values(idsByTitle({ heard, main })));

    expect(startedSessions(heard).map((session) => session.title)).toEqual(['A', 'B', 'A1']);
    // Every delivered sub-agent was released; only the main session is still in the registry.
    expect(sessions.list().map((session) => session.title)).toEqual(['Main']);

    for (const each of heard) {
      if (each.kind === 'event') {
        expect(entryEventSchema.parse(each.event)).toEqual(each.event);
      }

      if (each.kind === 'update') {
        expect(sessionUpdateSchema.parse(each.update)).toEqual(each.update);
      }

      if (each.kind !== 'task') expect(ids.has(each.sessionId)).toBe(true);
    }

    // Every session's loop events are all there, in its own order, ending with its done.
    for (const id of ids) {
      const own = heard.flatMap((each) =>
        each.kind === 'event' && each.sessionId === id ? [each.event] : [],
      );

      expect(own.map((event) => event.seq)).toEqual(own.map((_, index) => index));
      expect(own.at(-1)?.type).toBe('done');
      // The history isn't in the feed: each done would otherwise hold the whole conversation.
      expect(own.at(-1)).not.toHaveProperty('messages');
    }
  });

  it('put each sub-agent after the call that started it, and both siblings run at once', async () => {
    const { heard, main } = await runTree();
    const byTitle = idsByTitle({ heard, main });
    const started = (title: string) =>
      heard.findIndex(
        (each) =>
          each.kind === 'update' &&
          each.update.type === 'session_started' &&
          each.sessionId === byTitle[title],
      );
    const ended = (title: string) =>
      heard.findIndex(
        (each) =>
          each.kind === 'update' &&
          each.update.type === 'session_ended' &&
          each.sessionId === byTitle[title],
      );
    const callStarted = (session: string, callId: string) =>
      heard.findIndex(
        (each) =>
          each.kind === 'event' &&
          each.sessionId === byTitle[session] &&
          each.event.type === 'tool_call_started' &&
          each.event.call.id === callId,
      );

    expect(callStarted('Main', 'a')).toBeLessThan(started('A'));
    expect(callStarted('Main', 'b')).toBeLessThan(started('B'));
    expect(callStarted('A', 'a1')).toBeLessThan(started('A1'));
    // B started before A (and its own sub-agent) finished: the siblings overlapped.
    expect(started('B')).toBeLessThan(ended('A'));
    expect(ended('A1')).toBeLessThan(ended('A'));
    expect(ended('A')).toBeLessThan(ended('Main'));
  });

  it('file each sub-agent’s task under the session that started it, started then ended', async () => {
    const { heard, main } = await runTree();
    const byTitle = idsByTitle({ heard, main });
    const taskEntries = heard.flatMap((each) =>
      each.kind === 'task'
        ? [
            {
              session: each.sessionId,
              type: each.update.type,
              command: each.update.task.command,
            },
          ]
        : [],
    );

    for (const [title, parent] of [
      ['A', 'Main'],
      ['B', 'Main'],
      ['A1', 'A'],
    ] as const) {
      const own = taskEntries.filter(({ command }) => command === `sub-agent: ${title}`);

      expect(own).toEqual([
        { session: byTitle[parent], type: 'task_started', command: `sub-agent: ${title}` },
        { session: byTitle[parent], type: 'task_ended', command: `sub-agent: ${title}` },
      ]);
    }
  });
});
