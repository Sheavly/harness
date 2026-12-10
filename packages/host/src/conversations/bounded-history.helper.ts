import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { BoundedHistory, HistoryReadLimits } from './conversations.types.js';

/**
 * Every entry of `log` and the bytes they measure (the UTF-8 length of each entry's JSON), or none
 * as soon as it holds more than `limits.entries` entries or more than `limits.bytes` bytes:
 * reading stops there, so a huge history costs a bounded read. Rejects with a `StoreError`.
 */
export async function readBoundedHistory(params: {
  log: HistoryLog;
  limits: HistoryReadLimits;
}): Promise<BoundedHistory | undefined> {
  const { log, limits } = params;
  const messages: BoundedHistory['messages'] = [];
  let bytes = 0;

  for await (const record of log.read()) {
    bytes += Buffer.byteLength(JSON.stringify(record.entry));

    if (messages.length >= limits.entries || bytes > limits.bytes) return undefined;

    messages.push(record.entry);
  }

  return { messages, bytes };
}
