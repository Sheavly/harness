import { describe, expect, it } from 'vitest';
import type { LogEntry } from '@sheavly/logger/logger/logger.types';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { FeedRecord } from '@sheavly/runtime/sessions/sessions.types';
import { until } from '@sheavly/testing/wait/until.fake';
import { logRunFailures } from '../failure-log.helper.js';

const CONVERSATION = conversationIdSchema.parse('00000000-0000-4000-8000-000000000011');
const MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-000000000012');
const FIRST_MODEL = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');
const SECOND_MODEL = modelIdSchema.parse('5c2a0b63-4d6f-4b88-8e75-1f3c8a2d9b41');
const PRIVATE = 'private-text-that-must-not-be-reported';

let counted = 0;
const event = (body: object) => agentEventSchema.parse({ seq: (counted += 1), ...body });

const textDelta = () => event({ type: 'text_delta', text: 'hello' });
const storageFailed = () => event({ type: 'storage_failed', error: 'disk full' });
const toolResult = (params: { isError: boolean; content: string }) => {
  const id = callIdSchema.parse('read-1');

  return event({
    type: 'tool_result',
    call: { id, name: 'read_file', input: { path: 'a.ts' } },
    description: 'Read',
    durationMs: 1,
    message: { role: 'tool', toolCallId: id, ...params },
  });
};
const runFailed = (session: SessionId) =>
  event({
    type: 'run_failed',
    error: 'Model failed',
    details: { name: 'ModelApiError', stack: 'at x', causes: [] },
    session: { id: session, rootId: session, depth: 1 },
  });
const hookFailed = () =>
  event({ type: 'hook_failed', hook: 'audit', handler: 'onError', error: 'Hook failed' });

/** A real registry whose main session runs `FIRST_MODEL` on `MESSAGE`, logging failures to `sink`. */
function logging(sink: (entry: LogEntry) => void | Promise<void>) {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Main' });
  const feed: FeedRecord[] = [];
  const reports: unknown[][] = [];

  sessions.setModel({ id: main.id, modelId: FIRST_MODEL });
  sessions.setMessage({ sessionId: main.id, messageId: MESSAGE });
  sessions.subscribeRun((record) => feed.push(record));

  const stop = logRunFailures({
    sessions,
    conversationId: CONVERSATION,
    sink,
    onWriteFailed: (...args: unknown[]) => reports.push(args),
  });

  return { sessions, main, feed, reports, stop };
}

/** A sink that collects what it is given. */
function collecting() {
  const entries: LogEntry[] = [];

  return { entries, sink: (entry: LogEntry) => void entries.push(entry) };
}

describe('the failure log of a conversation’s run feed', () => {
  it('writes a failed run, a failed hook and a tool that ended in error, with who, what and when', () => {
    const { entries, sink } = collecting();
    const { sessions, main, feed } = logging(sink);

    sessions.publish({ sessionId: main.id, event: runFailed(main.id) });
    sessions.publish({ sessionId: main.id, event: hookFailed() });
    sessions.publish({
      sessionId: main.id,
      event: toolResult({ isError: true, content: 'could not read' }),
    });

    expect(entries.map((entry) => entry.event)).toEqual([
      'run.failed',
      'hook.failed',
      'tool.failed',
    ]);

    for (const [index, entry] of entries.entries()) {
      expect(entry).toMatchObject({
        service: 'storage',
        level: 'error',
        sessionId: main.id,
        messageId: MESSAGE,
        conversationId: CONVERSATION,
        modelId: FIRST_MODEL,
        time: feed[index]?.at,
      });
      expect(entry).not.toHaveProperty('seq');
    }
  });

  it('writes nothing for a storage failure, a tool that succeeded or any other event', () => {
    const { entries, sink } = collecting();
    const { sessions, main } = logging(sink);

    sessions.publish({ sessionId: main.id, event: storageFailed() });
    sessions.publish({
      sessionId: main.id,
      event: toolResult({ isError: false, content: 'fine' }),
    });
    sessions.publish({ sessionId: main.id, event: textDelta() });

    expect(entries).toEqual([]);
  });

  it('names the model the session ran on when the event was published, not a later one', () => {
    const { entries, sink } = collecting();
    const { sessions, main } = logging(sink);

    sessions.publish({ sessionId: main.id, event: hookFailed() });
    sessions.setModel({ id: main.id, modelId: SECOND_MODEL });
    sessions.publish({ sessionId: main.id, event: hookFailed() });

    expect(entries.map((entry) => entry.modelId)).toEqual([FIRST_MODEL, SECOND_MODEL]);
  });

  it('writes one line for one failure, whatever else is heard', () => {
    const { entries, sink } = collecting();
    const { sessions, main } = logging(sink);

    sessions.publish({ sessionId: main.id, event: textDelta() });
    sessions.publish({ sessionId: main.id, event: hookFailed() });
    sessions.publish({ sessionId: main.id, event: textDelta() });

    expect(entries).toHaveLength(1);
  });

  it('stops writing once it is stopped', () => {
    const { entries, sink } = collecting();
    const { sessions, main, stop } = logging(sink);

    stop();
    sessions.publish({ sessionId: main.id, event: hookFailed() });

    expect(entries).toEqual([]);
  });

  describe.each([
    {
      how: 'rejects',
      failing: (): Promise<void> => Promise.reject(new Error(`disk full: ${PRIVATE}`)),
    },
    {
      how: 'throws at once',
      failing: (): Promise<void> => {
        throw new Error(`disk full: ${PRIVATE}`);
      },
    },
  ])('a sink that $how', ({ failing }) => {
    it('does not fail the run, goes on with later events and is reported once, without the entry or the error', async () => {
      const attempts: LogEntry[] = [];
      const { sessions, main, reports } = logging((entry) => {
        attempts.push(entry);

        return failing();
      });

      sessions.publish({ sessionId: main.id, event: hookFailed() });
      sessions.publish({ sessionId: main.id, event: runFailed(main.id) });
      sessions.publish({ sessionId: main.id, event: textDelta() });
      sessions.publish({
        sessionId: main.id,
        event: toolResult({ isError: true, content: PRIVATE }),
      });

      expect(attempts).toHaveLength(3);
      await until(() => reports.length > 0);
      // Let every failed write settle before asking how often it was reported.
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));

      expect(reports).toEqual([[]]);
      expect(JSON.stringify(reports)).not.toContain(PRIVATE);
    });
  });
});
