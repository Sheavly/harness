import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { ProviderMessage, RunAttachments } from '@sheavly/core/attachment/attachment.types';
import { nativeTypesOf } from '@sheavly/core/attachment/attachment.utils';
import { presentMessages } from '@sheavly/core/attachment/present.helper';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { Message } from '@sheavly/protocol/message/message.types';
import { AttachmentPresentationError } from '../errors/loop.errors.js';

/**
 * `messages` as a provider takes them when none of them holds an attachment, which is nearly
 * every call, or `undefined` when one does. It reads no store and awaits nothing, so a call with
 * no files costs the loop nothing and takes no turn on the event loop. Nothing is rebuilt: the
 * same array comes back, and a message with an empty `attachments` list is the only thing that
 * would have needed a new object, so it is the one case that copies.
 */
export function messagesWithoutAttachments(
  messages: readonly Message[],
): ProviderMessage[] | undefined {
  const holds = messages.some(
    (message) => message.role !== 'assistant' && message.attachments !== undefined,
  );

  if (!holds) {
    // Safe: with no `attachments` field on any message, a stored message is already a provider's.
    return messages as ProviderMessage[];
  }

  const plain: ProviderMessage[] = [];

  for (const message of messages) {
    if (message.role === 'assistant') {
      plain.push(message);
      continue;
    }

    const { attachments, ...rest } = message;

    if (attachments?.length) return undefined;

    plain.push(rest);
  }

  return plain;
}

/**
 * The messages a model call sends, with every attachment resolved for `provider`: the one place in
 * the harness that turns references into bytes or file text, so that hooks and summaries, which
 * run before it, only ever see references (apart from an `aroundToolCall` hook, which sees a
 * tool's own files before they are stored). `provider.native` is read here, at the call, because a
 * provider that can switch model answers for the one this call goes to. A run with no
 * `attachments` has no store, so each reference reads as unavailable and nothing else changes.
 *
 * Returns `undefined` when the run was aborted meanwhile, so the caller ends the run as
 * interrupted instead of failing it with the abort reason.
 *
 * @throws AttachmentPresentationError for anything else that fails (a store or type that throws
 * what is not an `AttachmentError` is a bug): its message is fixed and the original is the
 * `cause`, since the original may name a host path and this error reaches the run's events.
 */
export async function presentForProvider(params: {
  messages: readonly Message[];
  provider: Provider;
  attachments: RunAttachments | undefined;
  signal: AbortSignal;
}): Promise<ProviderMessage[] | undefined> {
  const { messages, provider, attachments, signal } = params;

  try {
    return await presentMessages({
      types: attachments?.types ?? new AttachmentTypes([]),
      store: attachments?.store,
      native: nativeTypesOf(provider),
      messages,
      signal,
    });
  } catch (caughtError) {
    if (signal.aborted) return undefined;

    throw new AttachmentPresentationError({ cause: caughtError });
  }
}
