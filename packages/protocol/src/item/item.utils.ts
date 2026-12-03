import type { ToolArtifact } from '../event/event.types.js';
import type { ToolMessage } from '../message/message.types.js';
import { HIGH_SURROGATES, LOW_SURROGATES } from './item.constants.js';

/**
 * What a tool item holds of a call that settled: the text the model reads, whether it failed, the
 * references of the files it returned (never their bytes) and the artifacts for a UI, each only
 * when there is one. The one place that says it, for the loop that makes an item and the
 * migration that rebuilds one from an earlier channel.
 */
export function toolItemResult(params: {
  message: ToolMessage;
  artifacts: readonly ToolArtifact[] | undefined;
  durationMs: number;
}) {
  const { message, artifacts, durationMs } = params;

  return {
    content: message.content,
    isError: message.isError,
    ...(message.attachments && { attachments: message.attachments }),
    ...(artifacts && { artifacts }),
    durationMs,
  };
}

/**
 * `text` cut to at most `max` UTF-16 code units, one unit earlier when the cut would fall inside a
 * surrogate pair, so the result never ends with half of one that `text` holds whole. What an item's
 * header is cut to (a name, a description) is cut this way, as is a message's text at its bound.
 */
export function cutAtCodePoint(params: { text: string; max: number }): string {
  const { text, max } = params;

  if (text.length <= max) return text;

  const before = text.charCodeAt(max - 1);
  const after = text.charCodeAt(max);
  const inPair =
    before >= HIGH_SURROGATES.first &&
    before <= HIGH_SURROGATES.last &&
    after >= LOW_SURROGATES.first &&
    after <= LOW_SURROGATES.last;

  return text.slice(0, inPair ? max - 1 : max);
}
