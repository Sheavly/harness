import { ConversationsError } from '../errors/cli.errors.js';
import {
  AMBIGUOUS_LISTED_MAX,
  ID_PREFIX_PATTERN,
  MESSAGE_TEXT_MAX,
  MIN_ID_PREFIX,
} from './conversations.constants.js';
import type { ListedConversation } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { shortId } from './short-id.utils.js';

/** A conversation as a message names it: its short id and its title, drawn as data. */
function describeConversation(conversation: ListedConversation): string {
  const title = escapeLine({ text: conversation.title, max: MESSAGE_TEXT_MAX });

  return `${shortId(conversation.id)} "${title}"`;
}

/** The candidates an ambiguity names: the first few, then how many more there are. */
function describeCandidates(matches: readonly ListedConversation[]): string {
  const named = matches.slice(0, AMBIGUOUS_LISTED_MAX).map(describeConversation);
  const more = matches.length - named.length;

  return more > 0 ? `${named.join(', ')} and ${String(more)} more` : named.join(', ');
}

/**
 * The listed conversation that `input` names: its whole id, or the start of it of at least
 * `MIN_ID_PREFIX` characters, without regard to case, matched against `conversations` (the
 * server's stored listing). Throws a `ConversationsError`, one line, when the start is too short,
 * matches none (a whole id that is not listed included) or matches several, naming them; the
 * user's words are written escaped.
 */
export function resolveConversation(params: {
  input: string;
  conversations: readonly ListedConversation[];
}): ListedConversation {
  const { input, conversations } = params;
  const wanted = input.trim().toLowerCase();
  const typed = escapeLine({ text: input, max: MESSAGE_TEXT_MAX });

  if (wanted.length < MIN_ID_PREFIX) {
    throw new ConversationsError(
      `"${typed}" is too short to name a conversation: give at least ${String(MIN_ID_PREFIX)} characters of its id (see \`sheavly conversations list\`)`,
    );
  }

  const matches = ID_PREFIX_PATTERN.test(wanted)
    ? conversations.filter(({ id }) => id.startsWith(wanted))
    : [];
  const [only] = matches;

  if (matches.length === 1 && only) return only;

  if (matches.length === 0) {
    throw new ConversationsError(`no conversation matches "${typed}"`);
  }

  throw new ConversationsError(
    `"${typed}" matches ${String(matches.length)} conversations: ${describeCandidates(matches)}. Give more of the id.`,
  );
}
