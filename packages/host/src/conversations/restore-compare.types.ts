import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';

/**
 * Everything a reopened conversation's registry lets a caller see of what it restored: its
 * sessions in order, which ids are released and when each started, what each live session last
 * reported and answered, and the reports the main session is owed.
 */
export type RestoreObservation = {
  sessions: SessionInfo[];
  released: { id: SessionId; startedAt: number }[];
  isReleased: [SessionId, boolean][];
  lastTokens: [SessionId, TokenUsage | undefined][];
  messages: [SessionId, MessageId | undefined][];
  owed: HistoryMessage[];
};

/**
 * How two restores of one conversation compare: whether they are equal, which observed fields
 * differ (names only) and how many of each there are. It never holds what a conversation says.
 */
export type RestoreComparison = {
  equal: boolean;
  differing: (keyof RestoreObservation)[];
  counts: Record<keyof RestoreObservation, number>;
};
