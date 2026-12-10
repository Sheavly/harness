import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { collectingLogs } from '../../testing/logs.fake.js';
import { LOG_EVENT } from '../logging.constants.js';
import { logStoredChannelsProblem } from '../stored-channels-log.helper.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-000000000003');

describe('what is logged of a restore that left sessions out', () => {
  it('is one warning with the kind and the two counts, and nothing else of the conversation', () => {
    const { logs, entries } = collectingLogs();

    logStoredChannelsProblem({
      logs,
      problem: { id, kind: 'restore_gaps', lostSessions: 4, factsUnknown: 1 },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'warn',
      event: LOG_EVENT.STORED_CHANNELS_PROBLEM,
      conversationId: id,
      code: 'restore_gaps',
      reason: 'lost_sessions:4,facts_unknown:1',
    });
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
      'code',
      'conversationId',
      'event',
      'level',
      'reason',
      'service',
      'time',
    ]);
  });
});

describe('what is logged of a sub-agent whose stored channel cannot be gone on from', () => {
  it('is one warning with the code and the session, and nothing the channel held', () => {
    const { logs, entries } = collectingLogs();
    const session = sessionIdSchema.parse('agent-1');

    logStoredChannelsProblem({
      logs,
      problem: { id, kind: 'agent_channel_unreadable', session },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'warn',
      event: LOG_EVENT.STORED_CHANNELS_PROBLEM,
      conversationId: id,
      code: 'agent_channel_unreadable',
      sessionId: session,
    });
  });
});

describe('what is logged of a storage failure that could not be published', () => {
  it('is one warning with the code and the conversation, never the failure', () => {
    const { logs, entries } = collectingLogs();

    logStoredChannelsProblem({ logs, problem: { id, kind: 'announce_failed' } });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'warn',
      event: LOG_EVENT.STORED_CHANNELS_PROBLEM,
      conversationId: id,
      code: 'announce_failed',
    });
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
      'code',
      'conversationId',
      'event',
      'level',
      'service',
      'time',
    ]);
  });
});
