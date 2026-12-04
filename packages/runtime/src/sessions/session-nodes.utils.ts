import type {
  RunOutcome,
  SessionId,
  SessionInfo,
  SessionState,
} from '@sheavly/protocol/session/session.types';
import { NODE_STATE_OF_OUTCOME } from '@sheavly/protocol/status/status.constants';
import type { NodeRecord, RestoredNode } from '../nodes/nodes.types.js';

/**
 * What a session shows of its agent `node`, beside who it is: `title` and `status` are as the
 * caller has them (a session keeps what it was given, a restore what the node holds).
 */
export function sessionDetailsOf(params: {
  node: Pick<NodeRecord, 'state' | 'lastOutcome' | 'startedAt' | 'endedAt' | 'modelId' | 'effort'>;
  id: SessionId;
  title: string;
  status: string | undefined;
}) {
  const { node, id, title, status } = params;
  const outcome = sessionOutcomeOf(node);

  return {
    id,
    title,
    state: sessionStateOf(node),
    startedAt: node.startedAt,
    ...(status !== undefined && { status }),
    ...(outcome && { lastOutcome: outcome }),
    ...(node.endedAt !== undefined && { endedAt: node.endedAt }),
    ...(node.modelId && { modelId: node.modelId }),
    ...(node.effort && { effort: node.effort }),
  };
}

/**
 * The state a session reports for its agent node. An open node is as it is; an ended one is how
 * its last run ended; a node the server was lost under reads as `interrupted`, the nearest
 * session state, since a session has no `lost`.
 */
function sessionStateOf(node: Pick<NodeRecord, 'state' | 'lastOutcome'>): SessionState {
  if (node.state === 'running' || node.state === 'idle') return node.state;
  if (node.state === 'lost') return 'interrupted';

  return node.lastOutcome ?? (node.state === 'cancelled' ? 'interrupted' : node.state);
}

/** How a session's last run ended, as the node keeps it; a lost node's was cut off. */
function sessionOutcomeOf(node: Pick<NodeRecord, 'state' | 'lastOutcome'>): RunOutcome | undefined {
  return node.state === 'lost' ? 'interrupted' : node.lastOutcome;
}

/**
 * What a node needs to be put back as `session` was: its state, end time and last outcome. An
 * ended session's state is how its last run ended, which is the outcome of its node, whose own
 * state is the one that outcome gives.
 */
export function restoredFieldsOf(
  session: SessionInfo,
): Pick<RestoredNode, 'state' | 'endedAt' | 'lastOutcome' | 'status'> {
  const status = session.status === undefined ? {} : { status: session.status };

  if (session.state === 'running' || session.state === 'idle') {
    return {
      state: session.state,
      ...(session.lastOutcome && { lastOutcome: session.lastOutcome }),
      ...status,
    };
  }

  return {
    state: NODE_STATE_OF_OUTCOME[session.state],
    endedAt: session.endedAt,
    lastOutcome: session.state,
    ...status,
  };
}
