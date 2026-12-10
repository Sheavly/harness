import type { HistoryRecord } from '@sheavly/protocol/history/history.types';

/** One read of a sub-agent's stored history: the entries it returned, and whether more follow them. */
export type ActivityPage = { records: HistoryRecord[]; more: boolean };
