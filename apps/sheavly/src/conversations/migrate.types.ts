import type { MigrateStoredParams } from '@sheavly/client/client/migrate-stored.types';
import type { ListedConversation } from './conversations.types.js';

/** What the server reports of a migration, as the client hands it to `onProgress`. */
export type ReportedMigration = Parameters<NonNullable<MigrateStoredParams['onProgress']>>[0];

/** The status of a migration that is running: it has a phase, the channels done and maybe a total. */
export type MigrationUnderway = Extract<ReportedMigration, { state: 'running' }>;

/** What the process gives `migrate`, so a test supplies its own clock, timer and Ctrl+C. */
export type MigrationDeps = {
  /** Whether stderr is a terminal, where the bar is redrawn in place; else plain lines. */
  stderrIsTerminal: boolean;
  /** How many columns stderr's terminal has now, or undefined when it does not say. */
  columns: () => number | undefined;
  /** The time in milliseconds, monotonic (`performance.now()` in the process). */
  now: () => number;
  /** Calls `tick` every `ms` until the returned function is called. */
  repeat: (params: { ms: number; tick: () => void }) => () => void;
  /**
   * Starts listening for the first Ctrl+C and returns the signal it aborts, and how to stop
   * listening. Called once, by `migrate` only, so every other command keeps its own Ctrl+C.
   */
  watchInterrupt: () => { signal: AbortSignal; stop: () => void };
};

/** How one conversation's migration ended: what it came to, or the closed code of why not. */
export type MigrationResult =
  | {
      id: ListedConversation['id'];
      kind: 'migrated';
      /** Set when the first call timed out and a re-send found the channels it had made. */
      afterTimeout?: true;
    }
  | { id: ListedConversation['id']; kind: 'has_channels' | 'nothing_to_migrate' | 'live' }
  | { id: ListedConversation['id']; kind: 'failed'; reason: string };

/** What a run came to, as `--json` prints it. */
export type MigrationTally = {
  migrated: number;
  hadChannels: number;
  nothingToMigrate: number;
  live: number;
  failed: { id: ListedConversation['id']; reason: string }[];
  interrupted: boolean;
};

/** Which conversation of the run a line is about. */
export type MigrationPlace = {
  /** One-based position among the conversations of the run. */
  index: number;
  count: number;
  id: ListedConversation['id'];
};
