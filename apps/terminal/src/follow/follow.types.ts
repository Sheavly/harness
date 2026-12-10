import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { NodeUsage } from '@sheavly/protocol/usage/usage.types';
import type { TurnOutcome } from '../chat/chat.types.js';
import type { StatusInfo } from '../tui/tui.types.js';
import type { FollowSession } from './follow-session.service.js';

/** What a follower's screen does when the session has drawn something: it only shows it. */
export type FollowHooks = {
  /** The followed agent's task, or a message it was sent, as the user's message of the screen. */
  onEcho: (text: string) => void;
  /** A run the followed agent made came to its end. */
  onTurnEnd: (outcome: TurnOutcome) => void;
  /** A run the agent was woken for (not a message) came to its end. */
  onWakeEnd: () => void;
  /** The followed agent ended, and its last run is drawn: told before the notice that says so. */
  onAgentEnd: () => void;
  /** The line under the transcript changes: the running tools, whether the model thinks. */
  onStatus: (patch: Partial<StatusInfo>) => void;
  /** A line the screen says itself, apart from the agent's text. */
  onNotice: (text: string) => void;
};

/** What the command line names: the conversation, and the sub-agent in it to follow. */
export type FollowTarget = { conversation: ConversationId; node: NodeId };

/** Why a node cannot be followed: it is not there, it is the main agent, or it is not an agent. */
export type FollowNodeProblem =
  { reason: 'unknown' } | { reason: 'main' } | { reason: 'not_agent'; kind: string };

/**
 * What the feed tells the screen as it follows one sub-agent: the agent as the tree has it (once
 * found, and at each change), its usage record, and trouble with a source that is not the agent's
 * own channel. `onReady` comes once, after the agent was found and before its history is drawn.
 */
export type FollowFeedHandlers = {
  session: FollowSession;
  onNode: (node: FollowedAgent) => void;
  onUsage: (usage: NodeUsage | undefined) => void;
  onReady: () => void;
  onTrouble: (text: string) => void;
};

/** A node of the tree. */
type TreeNode = TreeView['nodes'][number];

/** The sub-agent being followed: an agent node that has a parent. */
export type FollowedAgent = Extract<TreeNode, { kind: 'agent' }> & { parent: NodeId };
