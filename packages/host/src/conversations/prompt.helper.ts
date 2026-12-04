import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SendPromptRequest } from '@sheavly/protocol/server/server.types';
import type { ConversationSkills, PreparedPrompt } from './conversations.types.js';
import { ConversationsError } from '../errors/conversations.errors.js';
import { partsText } from '@sheavly/protocol/message/message.utils';

/** Expands skills identically for a new prompt and in-flight user steering. */
async function preparePrompt(params: {
  prompt: SendPromptRequest;
  skills?: ConversationSkills | undefined;
  signal?: AbortSignal | undefined;
}): Promise<Extract<PreparedPrompt, { text: string }>> {
  const { prompt, skills, signal } = params;
  const prepared = skills
    ? await skills.prepare({ prompt, signal })
    : { text: 'text' in prompt ? prompt.text : partsText(prompt.parts) };

  if ('unknown' in prepared) {
    throw new ConversationsError({
      reason: 'unknown_skill',
      message: `No skill is called ${prepared.unknown.join(', ')}: refresh the skills list`,
    });
  }

  return prepared;
}

/**
 * Refuses a send while another prompt of the conversation is still preparing or running, so it
 * cannot take over that prompt's stop switch. Throws `session_running`, as the conversation does.
 */
export function refuseOverlappingSend(sessionId: SessionId): never {
  throw new SessionError({
    reason: 'session_running',
    sessionId,
    message: 'A prompt is still running in this conversation: wait for it to finish, or stop it',
  });
}

/**
 * Returns the function that releases `stop` from `switches` (unless a later prompt has taken the
 * conversation's place), and calls it when `signal` aborts, at once if it already has: an abort
 * that came before this call fires no event, and a caller that never reads the prompt's events
 * would otherwise leave the switch for good.
 */
export function releaseOnAbort<TKey>(params: {
  signal: AbortSignal;
  switches: Map<TKey, AbortController>;
  id: TKey;
  stop: AbortController;
}): () => void {
  const { signal, switches, id, stop } = params;
  const release = () => {
    if (switches.get(id) === stop) switches.delete(id);
  };

  if (signal.aborted) release();
  else signal.addEventListener('abort', release, { once: true });

  return release;
}

/** The prompt's events, forgetting its stop switch once it ends, however it ends. */
export async function* untilDone(params: {
  release: () => void;
  events: AsyncIterable<AgentEvent>;
}) {
  try {
    yield* params.events;
  } finally {
    params.release();
  }
}

/**
 * Prepares a prompt for sending, lets a wake run end so the prompt is the next one, then starts
 * it with `start`. The caller's stop switch is already registered, so a stop meanwhile aborts
 * `signal`; `onFailure` runs when any step throws (`start` included, which refuses a busy
 * conversation), because nothing iterates events to release the switch on that path.
 *
 * `ingest` stores the prompt's attachments and runs after the skills are known and the storage
 * is healthy, and before the conversation is touched: a prompt it rejects has made no history
 * entry and no run. A wake that is still running is settled after it, so a slow upload does not
 * hold the conversation's own work back.
 */
export async function prepareForSend(params: {
  prompt: SendPromptRequest;
  skills?: ConversationSkills | undefined;
  signal: AbortSignal;
  assertHealthy: () => void;
  ingest: () => Promise<StoredAttachment[]>;
  settleWake: () => Promise<void>;
  start: (params: {
    prepared: Extract<PreparedPrompt, { text: string }>;
    attachments: StoredAttachment[];
  }) => AsyncIterable<AgentEvent>;
  onFailure: () => void;
}): Promise<{
  prepared: Extract<PreparedPrompt, { text: string }>;
  attachments: StoredAttachment[];
  events: AsyncIterable<AgentEvent>;
}> {
  const { prompt, skills, signal, assertHealthy, ingest, settleWake, start, onFailure } = params;

  try {
    const prepared = await preparePrompt({ prompt, skills, signal });

    assertHealthy();

    const attachments = await ingest();

    // A run the conversation started for finished work ends first, so the user's line is the
    // next prompt rather than refused as `session_running`.
    await settleWake();

    return { prepared, attachments, events: start({ prepared, attachments }) };
  } catch (caughtError) {
    onFailure();
    throw caughtError;
  }
}
