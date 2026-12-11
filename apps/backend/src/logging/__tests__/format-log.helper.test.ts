import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { collectingLogs } from '../../testing/logs.fake.js';
import { logFormatEvent } from '../format-log.helper.js';
import { LOG_EVENT } from '../logging.constants.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-000000000004');

describe('what is logged of an optional upgrade step that failed', () => {
  it('is one warning in the server log with the step name and the version, and nothing else', () => {
    const { logs, entries } = collectingLogs();

    logFormatEvent({ logs, event: { kind: 'step_skipped', id, step: 'index-effort', from: 3 } });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'warn',
      event: LOG_EVENT.FORMAT_STEP_SKIPPED,
      conversationId: id,
      code: 'index-effort',
      fromVersion: 3,
    });
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
      'code',
      'conversationId',
      'event',
      'fromVersion',
      'level',
      'service',
      'time',
    ]);
  });
});
