import type { RestoreComparison } from '@sheavly/host/conversations/restore-compare.types';

/**
 * What comparing the two restores of a stored conversation says, and nothing the conversation holds:
 * whether they are equal, which fields differ, how many of each there are, how many agent nodes
 * have no session id (they are restored as lost), and how many bytes each restore read.
 */
export type RestoreReport = RestoreComparison & {
  result: 'equal' | 'different';
  withoutSessionIds: number;
  streamBytesRead: number;
  channelBytesRead: number;
};

/**
 * What a run of the comparison tool ends with: what to print and its exit code, 0 for equal, 1 for
 * a difference, 2 for a wrong call, a refusal or an error.
 */
export type CompareOutcome = { exitCode: 0 | 1 | 2; stdout: string; stderr: string };
