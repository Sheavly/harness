/**
 * Why a call on the live conversations failed, for a transport to map to its own errors (the
 * server's codes): no conversation has that id, a skill a prompt picked doesn't exist, a model to
 * switch to isn't one the conversation has, its storage failed (the conversation is refused
 * rather than carried on unrecorded), nothing is set up to start one on (no profile with a
 * model yet: a UI onboards the user first), a prompt to a busy conversation cannot wait in its
 * queue (`cannot_queue`), a command went to a node that has ended (`node_ended`: it exists, and
 * nothing can be sent to it any more, apart from `not_found` for one that is not there), or a
 * command asked what the node's kind cannot do (`bad_request`: cancel an extension's node, message
 * a command) or a title a client gave a conversation that is not one a title may be. Deleting a
 * stored conversation that is live, or being reopened, is `conversation_live`: a live one can
 * still write, and a write after the delete would make its folder again. Renaming one that is
 * live, being reopened or being closed through the stored route is `conversation_live` too: its
 * keeper writes the index, and a second writer would race it. An upload the host cannot take now,
 * because this conversation or the host already has as many as it takes at once, is `busy`: nothing
 * was read, and the sender asks again shortly.
 */
type ConversationFailure =
  | 'not_found'
  | 'unknown_skill'
  | 'unknown_model'
  | 'storage_failed'
  | 'not_set_up'
  | 'cannot_queue'
  | 'node_ended'
  | 'conversation_live'
  | 'busy'
  | 'bad_request';

export class ConversationsError extends Error {
  override name = 'ConversationsError';
  readonly reason: ConversationFailure;

  constructor(params: { reason: ConversationFailure; message: string; cause?: unknown }) {
    const { reason, message, cause } = params;

    super(message, { cause });
    this.reason = reason;
  }
}
