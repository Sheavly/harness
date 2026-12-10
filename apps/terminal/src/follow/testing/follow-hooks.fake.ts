import type { TranscriptSink } from '../../tui/transcript-sink.service.js';
import type { FollowHooks } from '../follow.types.js';

/** Test-only: the hooks `run-follow.helper.ts` gives a follower, drawing onto `sink`. */
export function sinkFollowHooks(sink: TranscriptSink): FollowHooks {
  return {
    onEcho: (text) => sink.echo(text),
    onTurnEnd: (outcome) => sink.endTurn(outcome),
    onWakeEnd: () => sink.endRun(),
    onAgentEnd: () => undefined,
    onStatus: () => undefined,
    onNotice: (text) => sink.notice(text),
  };
}
