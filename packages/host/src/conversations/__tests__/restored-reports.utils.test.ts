import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { storedReportOfFailure, storedReportOfHistory } from '../restored-reports.utils.js';

const history: HistoryMessage[] = [
  { role: 'user', content: 'task', at: 1 },
  { role: 'assistant', content: 'the findings', toolCalls: [], at: 2 },
];

describe('storedReportOfHistory', () => {
  it('is the final reply of a history that holds entries, and empty for one that holds none', () => {
    expect(storedReportOfHistory(history)).toEqual({ kind: 'read', report: 'the findings' });
    expect(storedReportOfHistory([])).toEqual({ kind: 'empty' });
  });
});

describe('storedReportOfFailure', () => {
  it('is damaged only for a failure the store proved is the file’s', () => {
    expect(
      storedReportOfFailure(new StoreError({ reason: 'failed', message: 'x', damaged: true })),
    ).toEqual({ kind: 'damaged' });
  });

  // `failed` is a read the disk refused; the rest are refusals of an append, a cursor or a limit,
  // or a conversation that is gone: none says anything about the file.
  it.each<StoreError['reason']>([
    'failed',
    'out_of_order',
    'invalid',
    'cursor_out_of_range',
    'quota',
    'not_found',
  ])('is unreadable, so the report stays owed, for %s', (reason) => {
    expect(storedReportOfFailure(new StoreError({ reason, message: 'x' }))).toEqual({
      kind: 'unreadable',
    });
  });
});
