import type { Attached, AttachedEvent } from '@sheavly/client/attach/attach.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { RemoteConversation } from '../client/conversation.service.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import {
  itemOfLiveFrame,
  itemsOfAttachedEntry,
  mainLineageOf,
} from '../transcript/transcript.utils.js';
import { TranscriptEndedError } from '../errors/transcript.errors.js';
import type { ChatSession } from './chat-session.service.js';
import { EarlierHistory } from './earlier-history.service.js';
import type { Quiet } from './chat.types.js';
import { closesAgentChannel } from './lost-run.utils.js';
import { earlierNotices } from './replay-notices.utils.js';

type Attachable = Pick<RemoteConversation, 'attachChannels' | 'reopenStored'> &
  Partial<Pick<RemoteConversation, 'loadEarlier'>>;

/**
 * Makes what the replay left out loadable with `/earlier`, and says so, for a conversation that
 * can load it (`loadEarlier`) and a history the replay did not hold whole. A replay that holds all
 * of it offers nothing, which also takes back what an earlier attach of this chat offered: its
 * cursors are of a replay that is gone.
 */
function offerEarlier(params: {
  conversation: Attachable;
  attached: Attached;
  session: ChatSession;
  notice: (text: string) => void;
  signal: AbortSignal;
}): void {
  const { conversation, attached, session, notice, signal } = params;
  // Bound: the method reads the conversation's own client.
  const load = conversation.loadEarlier?.bind(conversation);

  if (attached.earlier.size === 0 || !load) {
    session.earlier.offer(undefined);

    return;
  }

  session.earlier.offer(
    new EarlierHistory({
      earlier: attached.earlier,
      load: (earlier) => load({ earlier, tree: attached.tree, signal }),
    }),
  );
  notice('/earlier loads the entries before these, a page at a time');
}

/**
 * Reads the conversation from its start. A conversation that closed between the check that it was
 * live and this read is `not_found`: it is reopened once and read again, and a second refusal is
 * the caller's.
 */
async function attachOrReopen(params: {
  conversation: Attachable;
  signal: AbortSignal;
}): Promise<Attached> {
  const { conversation, signal } = params;

  try {
    return await conversation.attachChannels(signal);
  } catch (caughtError) {
    if (!(caughtError instanceof RefusedError && caughtError.code === 'not_found')) {
      throw caughtError;
    }
  }

  await conversation.reopenStored();

  return conversation.attachChannels(signal);
}

/**
 * Has `session` draw what one event of the attached conversation shows. A replayed prompt's
 * notice of files its model did not see was told when that prompt ran, to whoever sent it; it is
 * not repeated for a history, so a replayed item goes without it.
 */
function hearEvent(params: {
  session: ChatSession;
  event: AttachedEvent;
  replayed?: boolean;
}): void {
  const { session, event, replayed = false } = params;

  if (event.kind === 'live') session.hear(itemOfLiveFrame(event.frame));

  if (event.kind === 'entry') {
    for (const item of itemsOfAttachedEntry(event)) {
      session.hear(replayed ? withoutNotices(item) : item);
    }
  }
}

/** `item` as it is, but a `prompt_started` with no attachment notices. */
function withoutNotices(item: ChatItem): ChatItem {
  if (item.type !== 'prompt_started') return item;

  return {
    type: 'prompt_started',
    text: item.text,
    messageId: item.messageId,
    queued: item.queued,
  };
}

/** Whether the end of `channel` ends the feed: the tree's, or that of the `current` main agent. */
function endsFeed(params: { channel: string; current: string | undefined }): boolean {
  return params.channel === TREE_CHANNEL_NAME || params.channel === params.current;
}

/**
 * Has `session` hear what follows the replay until the feed it depends on ends or `signal`
 * aborts. That is the end of the tree channel or of the current main agent's channel (the newest
 * of the lineage, which a prompt goes to), as the transcript feed stops when either ends; the
 * end is a lost feed, as is a stream lost for good. The end of an earlier main agent's channel
 * is expected (a reopen closed it, and its end is held until after the replay) and is skipped.
 */
async function hearLive(params: {
  attached: Attached;
  session: ChatSession;
  signal: AbortSignal;
}): Promise<void> {
  const { attached, session, signal } = params;
  const current = mainLineageOf(attached.tree).at(-1);

  try {
    for await (const event of attached.live) {
      if (event.kind !== 'end') {
        hearEvent({ session, event });
      } else if (endsFeed({ channel: event.frame.channel, current })) {
        break;
      }
    }
  } catch (caughtError) {
    if (!signal.aborted) session.lostFeed(caughtError);

    return;
  }

  if (!signal.aborted) session.lostFeed(new TranscriptEndedError());
}

/**
 * Has `session` draw what the conversation showed before this chat came (and while it was away),
 * then follow it live, as the chat follows its own conversation: a conversation that is live is
 * read from its start with `attachChannels` and the same items the live feed tells go through
 * `ChatSession.hear`, so the replay is the same rows the chat would have drawn had it been there.
 * What `earlierNotices` says is told to `notice` first.
 *
 * `quiet` brackets the replay, which is drawn in one go with no wait, so that what must not
 * happen for the past does not. It never touches approvals, the queue or the usage: they are the
 * caller's, read as they stand; `afterReplay` is how it starts them once the replay is drawn.
 *
 * A run still open when its main agent's channel closes was cut off (the server died mid-turn, and
 * the reopen closed the channel as lost, with no `done`), so it ends failed at that place in the
 * replay; a run whose channel is still open stays going and the live frames continue it.
 *
 * Resolves once the replay is drawn; send the first prompt after it. Rejects with what
 * `attachChannels` or `afterReplay` throws.
 */
export async function followAttached(params: {
  conversation: Attachable;
  session: ChatSession;
  notice: (text: string) => void;
  quiet?: Quiet;
  /** Runs once the replay is drawn and `quiet` has ended, before the live frames are heard. */
  afterReplay?: () => Promise<void>;
  signal: AbortSignal;
}): Promise<void> {
  const { conversation, session, notice, quiet, afterReplay, signal } = params;
  const attached = await attachOrReopen({ conversation, signal });

  for (const line of earlierNotices({
    notShown: attached.truncated ? attached.notShown : undefined,
    earlierMainAgents: attached.earlierMainAgents,
  })) {
    notice(line);
  }

  offerEarlier({ conversation, attached, session, notice, signal });

  quiet?.begin();

  try {
    for (const entry of attached.replay) {
      hearEvent({ session, event: { kind: 'entry', ...entry }, replayed: true });
      if (closesAgentChannel(entry.entry)) session.endLostRun();
    }
  } finally {
    quiet?.end();
  }

  // After the replay is drawn and the bell listens, so a pending approval is asked below the
  // history and rings; before the live frames, so none is missed (the watcher reads its own feed).
  await afterReplay?.();

  void hearLive({ attached, session, signal });
}
