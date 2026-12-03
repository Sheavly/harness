import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { FORBIDDEN_NAME_RANGES } from '@sheavly/protocol/attachment/attachment.constants';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { attachmentPlaceholder } from '@sheavly/protocol/attachment/attachment.utils';
import type { Provider } from '../provider/provider.types.js';
import { escapedLine } from '../text/text.utils.js';
import type { AttachmentType, TextAttachmentType } from './attachment.types.js';
import {
  ATTACHMENT_REF_LABEL,
  HIGH_SURROGATE_FIRST,
  HIGH_SURROGATE_LAST,
  IMAGE_MEDIA_TYPES,
  LAST_C1_CODE,
} from './attachment.constants.js';

/**
 * A file name as one safe line for the model: it can neither carry a tag, nor start a line of its
 * own, nor hold a format character a reader cannot see, and its brackets are swapped for
 * parentheses so it cannot close the placeholder it sits in and write fields of its own.
 */
export function safeName(name: string): string {
  // The ranges the protocol refuses in a name cover what draws nothing or only moves its
  // neighbours (format characters, blank glyphs, variation selectors); a name that was stored
  // before the protocol refused them still reads clean here. They go first, so the spaces around
  // them collapse. The reference label is swapped so a name cannot sit beside the real one and
  // read as a second reference.
  const visible = escapedLine(
    withoutRanges({ text: name.toWellFormed(), ranges: FORBIDDEN_NAME_RANGES }),
  );

  return visible
    .replaceAll('[', '(')
    .replaceAll(']', ')')
    .replaceAll(/attachment\s*=/gi, 'attachment:')
    .trim();
}

/** `text` without the code points that fall in any of `ranges` (inclusive). */
function withoutRanges(params: {
  text: string;
  ranges: readonly (readonly [number, number])[];
}): string {
  const { text, ranges } = params;
  let kept = '';

  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;

    if (!ranges.some(([first, last]) => code >= first && code <= last)) kept += character;
  }

  return kept;
}

/**
 * The line that names an attachment the store could not give: all that is certain is its
 * reference. A message's own type, name and facts may be forged, so none of them is repeated.
 */
export function unavailableLine(ref: string): string {
  // A reference that is not one (a message that was not parsed) is not printed at all.
  return attachmentRefSchema.safeParse(ref).success
    ? `[attachment unavailable] ${ATTACHMENT_REF_LABEL}${ref}`
    : '[attachment unavailable]';
}

/**
 * The placeholder line for an attachment as the model reads it. The name was typed by a person or
 * written by a tool, so it is made safe first.
 */
export function modelPlaceholder(attachment: StoredAttachment): string {
  const { name, ...rest } = attachment;
  const safe = name === undefined ? '' : safeName(name);

  return attachmentPlaceholder({ ...rest, ...(safe !== '' && { name: safe }) });
}

/**
 * A file's text without what a reader cannot see or that moves what it sees: the Unicode tag
 * characters (a model can read them as hidden ASCII), the bidirectional overrides and isolates,
 * and control characters other than tab and line breaks, which become a space. Zero-width joiners
 * stay, since some scripts need them, and a lone surrogate becomes U+FFFD, since a request that
 * holds one is refused by a provider on every call. It is for text a person did not write for the
 * model; the text is then made safe to put in a message with `neutralize`.
 */
export function visibleText(text: string): string {
  // The controls are left to the replacement below, which keeps tab and line breaks.
  const hidden = FORBIDDEN_NAME_RANGES.filter(([first]) => first > LAST_C1_CODE);

  return withoutRanges({ text: text.toWellFormed(), ranges: hidden }).replaceAll(
    /(?![\t\n\r])\p{Cc}/gu,
    ' ',
  );
}

/**
 * Whether `mediaType` is one the core's own image type takes, so an extension's type may not:
 * constants are not public API, this is how a package outside the core asks.
 */
export function isCoreMediaType(mediaType: string): boolean {
  return IMAGE_MEDIA_TYPES.some((type) => type === mediaType);
}

/**
 * The media types a provider takes as they are: what it lists in `native`, and none when it says
 * nothing, since an adapter that has not declared a type cannot send it (it refuses the request).
 * Every attachment is then text or a placeholder line. Read it before each model call, since a
 * provider that can switch model answers for the one its next call goes to.
 */
export function nativeTypesOf(provider: Pick<Provider, 'native'>): readonly string[] {
  return provider.native ?? [];
}

/** Whether `type` is one and has a text form. */
export function hasTextForm(type: AttachmentType | undefined): type is TextAttachmentType {
  return type?.toText !== undefined;
}

/**
 * The first `limit` characters of `text`, one fewer when the cut would leave half of a surrogate
 * pair at the end, so the model never reads a lone surrogate.
 */
export function cutText(params: { text: string; limit: number }): string {
  const { text, limit } = params;
  const end = Math.min(limit, text.length);
  const last = text.charCodeAt(end - 1);
  const splits = end < text.length && last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST;

  return text.slice(0, splits ? end - 1 : end);
}

/**
 * The line that names an attachment the model cannot read: its placeholder and its reference, so
 * a tool can still address it. The reference is a uuid from the store, never text a person wrote.
 */
export function namedLine(attachment: StoredAttachment): string {
  return `${modelPlaceholder(attachment)} ${ATTACHMENT_REF_LABEL}${attachment.attachment}`;
}

/** `content` with each of `lines` after it, one per line; blank ones are left out. */
export function contentWithLines(params: { content: string; lines: readonly string[] }): string {
  return [params.content, ...params.lines].filter((part) => part !== '').join('\n');
}
