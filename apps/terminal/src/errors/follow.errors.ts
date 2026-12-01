import type { FollowNodeProblem } from '../follow/follow.types.js';

/** The follow command line is not `<conversation id> <session id>`; the message shows how to write it. */
export class FollowUsageError extends Error {
  override name = 'FollowUsageError';
}

/**
 * Standard input, standard output or both are not a terminal: the follower is a screen and has no
 * plain form. The message names which one is wrong.
 */
export class FollowNeedsTerminalError extends Error {
  override name = 'FollowNeedsTerminalError';

  constructor(params: { stdin: boolean; stdout: boolean }) {
    super(`follow draws a screen and needs a terminal: ${FollowNeedsTerminalError.wrong(params)}`);
  }

  private static wrong(params: { stdin: boolean; stdout: boolean }): string {
    if (!params.stdin && !params.stdout) return 'neither standard input nor standard output is one';

    return params.stdin ? 'standard output is not one' : 'standard input is not one';
  }
}

/** There is no running backend to attach to: the follower never starts one. */
export class FollowNoBackendError extends Error {
  override name = 'FollowNoBackendError';

  constructor() {
    super(
      'follow attaches to a backend that is already running: set BACKEND_URL and BACKEND_TOKEN',
    );
  }
}

/**
 * The conversation is not running on the backend: it is stored, closed or unknown. The follower
 * reads a live conversation only, and never reopens, resumes or closes one.
 */
export class FollowNotRunningError extends Error {
  override name = 'FollowNotRunningError';

  constructor(params: { conversation: string }) {
    super(
      `conversation ${params.conversation} is not running on this backend: follow reads a live conversation and never reopens one`,
    );
  }
}

/** The node asked for is not a sub-agent of the conversation; the message says what it is. */
export class FollowNodeError extends Error {
  override name = 'FollowNodeError';

  constructor(params: { node: string; problem: FollowNodeProblem }) {
    const { node, problem } = params;

    super(FollowNodeError.messageOf({ node, problem }));
  }

  private static messageOf(params: { node: string; problem: FollowNodeProblem }): string {
    const { node, problem } = params;

    switch (problem.reason) {
      case 'unknown':
        return `there is no node ${node} in this conversation`;
      case 'main':
        return `${node} is the main agent: follow shows one sub-agent, and the chat shows the main one`;
      case 'not_agent':
        return `${node} is a ${problem.kind}, not a sub-agent: follow shows one sub-agent`;
    }
  }
}
