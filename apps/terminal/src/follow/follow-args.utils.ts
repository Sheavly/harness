import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { FollowUsageError } from '../errors/follow.errors.js';
import { FOLLOW_USAGE } from './follow.constants.js';
import type { FollowTarget } from './follow.types.js';

/**
 * The follow command line, parsed: a conversation id (a lowercase UUID) and the session id of the
 * sub-agent in it (a sub-agent's session is its node). Throws `FollowUsageError` for any other
 * number of words, an option, or an id that is not one, so a typo never follows something else.
 */
export function parseFollowArgs(argv: readonly string[]): FollowTarget {
  const [conversationWord, sessionWord, ...extra] = argv;

  if (conversationWord === undefined || sessionWord === undefined || extra.length > 0) {
    throw new FollowUsageError(FOLLOW_USAGE);
  }

  const conversation = conversationIdSchema.safeParse(conversationWord);

  if (!conversation.success) {
    throw new FollowUsageError(`${FOLLOW_USAGE}: the conversation id is a lowercase UUID`);
  }

  const node = nodeIdSchema.safeParse(sessionWord);

  if (!node.success) {
    throw new FollowUsageError(
      `${FOLLOW_USAGE}: the session id is lowercase letters, digits, hyphens and underscores`,
    );
  }

  return { conversation: conversation.data, node: node.data };
}
