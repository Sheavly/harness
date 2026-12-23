import type { Readable, Writable } from 'node:stream';
import type { ProcessKillError } from '../errors/process.errors.js';

type ProcessOptions = {
  cwd: string;
  /** Run `file` through /bin/sh (then `args` should be empty). */
  shell: boolean;
  signal: AbortSignal;
  /** Added to the (secret-scrubbed) env, overriding what the harness inherited. */
  env?: Readonly<Record<string, string>>;
  /** No timeout when omitted. */
  timeoutMs?: number;
  /** Time between SIGTERM and SIGKILL when stopping the command; defaults to 20 seconds. */
  killGraceMs?: number;
  /** Streams output as it arrives, in addition to the returned copy. */
  onOutput?: (chunk: string) => void;
  /**
   * What the process reads as its standard input. The runner closes it when the process exits, so
   * whatever feeds it stops at once, as a shell's pipe does. Without it the process reads nothing.
   */
  input?: Readable;
  /**
   * Where the process's standard output goes instead of `output` and `onOutput` (standard error
   * stays in both). Closing it stops the process's output, as a shell's closed pipe does.
   */
  stdoutTo?: Writable;
};

/** What to run, and how. */
export type ProcessParams = ProcessOptions & { file: string; args: string[] };

export type ProcessResult = {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
};

/** A caller's signal with an optional deadline, and whether the deadline is what stopped it. */
export type Deadline = {
  /** Aborts when the caller's signal does, or when the time runs out. */
  signal: AbortSignal;
  /**
   * True once the time ran out without the caller having aborted: a cancel is not a timeout. A
   * caller that cancels after the deadline fired but before the command ended makes this false.
   */
  timedOut: () => boolean;
};

/** A command's two-step stop: ask it to end, then kill it if it has not. */
export type GracefulStop = {
  /** Sends SIGTERM to the group, then SIGKILL after the grace period. Later calls do nothing. */
  stop: () => void;
  /** Kills whatever is left of the group, for a command that ended after a stop. */
  sweep: () => ProcessKillError | undefined;
  /**
   * For a stopped command whose process exited: runs `settle` shortly after, in case a descendant
   * outside the group keeps the output pipes open and `close` never comes. No-op without a stop.
   */
  drainAfterExit: (settle: () => void) => void;
  /** Cancels the pending kill and drain. */
  dispose: () => void;
};

/** How one command of a script is joined to the next: a pipe, `&&`, `||` or `;`. */
export type Connector = '|' | '&&' | '||' | ';';

/** One command of a script: its program and arguments, and what joins it to the next, if any. */
export type ScriptStep = { argv: [string, ...string[]]; joinedBy?: Connector };

/** Commands to run as a shell would run a line of them, without a shell. */
export type ScriptParams = Omit<ProcessParams, 'file' | 'args' | 'shell' | 'input' | 'stdoutTo'> & {
  steps: [ScriptStep, ...ScriptStep[]];
};
