import { describeAttachments } from '@sheavly/protocol/attachment/attachment.utils';
import { BLANK_PATTERN, DEFAULT_IGNORABLE_PATTERN } from '@sheavly/protocol/node/node.constants';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { partsText } from '@sheavly/protocol/message/message.utils';
import { MAX_CONVERSATION_TITLE_CHARS } from '@sheavly/protocol/server/server.constants';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { TitleSource } from './conversations.types.js';
import {
  DEFAULT_CONVERSATION_TITLE,
  TITLE_DROPPED_CHARACTERS,
  TITLE_ESCAPE_SEQUENCE_SOURCE,
  TITLE_LINE_BREAKS,
  TITLE_LINE_CHARS,
  TITLE_SCAN_CHARS,
  TITLE_WHITE_SPACE,
} from './conversations.constants.js';

const ESCAPE_SEQUENCES = new RegExp(TITLE_ESCAPE_SEQUENCE_SOURCE, 'gu');
const DEFAULT_IGNORABLES = new RegExp(DEFAULT_IGNORABLE_PATTERN.source, 'gu');

/** One line of a prompt as plain text: no escape sequence, no control or format character. */
function cleanedLine(line: string): string {
  const cleaned = line
    .replace(ESCAPE_SEQUENCES, '')
    .replace(TITLE_DROPPED_CHARACTERS, '')
    .replace(DEFAULT_IGNORABLES, '')
    .replace(TITLE_WHITE_SPACE, ' ')
    .trim();

  return BLANK_PATTERN.test(cleaned) ? '' : cleaned;
}

/**
 * Cuts `line` to the cap at the last space within it, so no word is split; a first word longer
 * than the cap is cut at the cap. Counted in code points, so a surrogate pair is never halved.
 */
function cutAtWord(line: string): string {
  const points = Array.from(line);

  if (points.length <= MAX_CONVERSATION_TITLE_CHARS) return line;

  // One past the cap: a space there ends a word that fits exactly.
  const head = points.slice(0, MAX_CONVERSATION_TITLE_CHARS + 1);
  const space = head.lastIndexOf(' ');

  return space > 0
    ? head.slice(0, space).join('')
    : points.slice(0, MAX_CONVERSATION_TITLE_CHARS).join('');
}

/**
 * The title a conversation takes from what its user typed: the first line with something in it,
 * with escape sequences, control and format characters removed, white space collapsed, and cut to
 * `MAX_CONVERSATION_TITLE_CHARS` at a word boundary. Undefined when nothing is left (an empty
 * prompt, one of only control characters). The result is one line of plain text the protocol
 * accepts as a node title, though a title is never a safe identity: look-alike letters stay.
 */
export function conversationTitleOf(typed: string): string | undefined {
  // Cut before cleaning, never after: a unit cut in half (a lone surrogate) is dropped by the
  // cleaner, so the bounds never leave one in a title.
  for (const raw of typed.slice(0, TITLE_SCAN_CHARS).split(TITLE_LINE_BREAKS)) {
    const line = cleanedLine(raw.slice(0, TITLE_LINE_CHARS));

    if (line !== '') return cutAtWord(line);
  }

  return undefined;
}

/** Whether an automatic title may replace a title from `source`: one a user chose is never. */
export function canRetitle(source: TitleSource): boolean {
  return source === 'default' || source === 'prompt';
}

/**
 * Where `stored`'s title came from: what the index says, or for an entry stored without it, the
 * default title means none yet and any other title came from a prompt.
 */
export function titleSourceOf(stored: StoredConversation): TitleSource {
  if (stored.titleSource !== undefined) return stored.titleSource;

  return stored.title === DEFAULT_CONVERSATION_TITLE ? 'default' : 'prompt';
}

/**
 * What the user typed in the first user message of `messages`: its `parts` as typed when it ran
 * skills (never the expanded content the model read), else its text; a message with no text but
 * files reads as the files' descriptions, so a conversation that began with a pasted screenshot is
 * titled by it. Undefined with no user message.
 */
export function firstTypedText(messages: readonly HistoryMessage[]): string | undefined {
  for (const message of messages) {
    if (message.role !== 'user') continue;

    const typed = message.parts ? partsText(message.parts) : message.content;

    return typed.trim() === '' && message.attachments
      ? describeAttachments(message.attachments)
      : typed;
  }

  return undefined;
}
