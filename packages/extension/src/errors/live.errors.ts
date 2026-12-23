import type { LiveFailure, LiveProblem } from '../live/live.types.js';

/**
 * An extension's `context.live` call was refused: before `activate` passed the host's check, after
 * the host stopped the extension, with nowhere to send frames, for a stream its manifest does not
 * declare, for a stream already open or a conversation with every slot taken, for a closed stream,
 * or for a frame that is wrong (`problem` says which part, never its value). Nothing was sent. The
 * message holds the extension's name (the host's) and the failure, never a value the author wrote.
 */
export class ExtensionLiveError extends Error {
  override name = 'ExtensionLiveError';
  readonly extension: string;
  readonly failure: LiveFailure;
  readonly problem: LiveProblem | undefined;

  constructor(params: {
    extension: string;
    failure: LiveFailure;
    problem?: LiveProblem;
    cause?: unknown;
  }) {
    const { extension, failure, problem } = params;

    super(
      `Extension ${extension} cannot send live frames: ${failure}${problem === undefined ? '' : ` (${problem})`}`,
      'cause' in params ? { cause: params.cause } : undefined,
    );
    this.extension = extension;
    this.failure = failure;
    this.problem = problem;
  }
}
