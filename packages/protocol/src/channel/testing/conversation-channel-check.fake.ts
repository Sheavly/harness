import { z } from 'zod';
import { CONVERSATION_CHANNEL_NAMES } from '../../node/node.constants.js';
import type { ConversationChannelName, ConversationChannelParts } from '../channel.types.js';

/** A part that may be missing, as a channel written by hand may lack it. */
type MaybeParts = Partial<ConversationChannelParts>;

/**
 * Test-only: what is missing from or wrong in the parts a conversation channel `name` has, as
 * sentences; none when it has them all. It reads only what the parts are: an `opened` and a
 * `closed` entry of its own channel and no other's, an entry schema that takes both, a snapshot
 * of its own channel (`type` `snapshot`, a cursor and a time) and a fold that is a function. It
 * does not run the fold, and says nothing of whether a client uses it or a host writes the entries.
 */
export function problemsWithChannelParts(params: {
  name: ConversationChannelName;
  parts: MaybeParts;
}): string[] {
  const { name, parts } = params;
  const other = CONVERSATION_CHANNEL_NAMES.find((member) => member !== name) ?? 'agent-1';
  // `catalogue` is the views channel's own field; the other channels' schemas drop it.
  const own = (type: string, cursor: string) => ({
    channel: name,
    cursor,
    at: 1,
    type,
    catalogue: { major: 1, minor: 0 },
  });
  const accepts = (schema: z.ZodType | undefined, value: unknown) =>
    schema?.safeParse(value).success === true;
  const problems: string[] = [];

  if (!accepts(parts.opened, own('opened', 's0'))) problems.push('its opened entry is refused');

  if (accepts(parts.opened, { ...own('opened', 's0'), channel: other })) {
    problems.push('its opened entry takes another channel’s');
  }

  if (!accepts(parts.closed, own('closed', 's9'))) problems.push('its closed entry is refused');

  if (accepts(parts.closed, { ...own('closed', 's9'), channel: other })) {
    problems.push('its closed entry takes another channel’s');
  }

  if (!accepts(parts.entry, own('opened', 's0')) || !accepts(parts.entry, own('closed', 's9'))) {
    problems.push('its entry schema does not take its opened and closed entries');
  }

  problems.push(...snapshotProblems({ name, snapshot: parts.snapshot }));

  if (typeof parts.fold !== 'function') problems.push('it has no fold');

  return problems;
}

function snapshotProblems(params: {
  name: ConversationChannelName;
  snapshot: z.ZodObject | undefined;
}): string[] {
  const { name, snapshot } = params;

  if (!snapshot) return ['it has no snapshot'];

  const channel: unknown = snapshot.shape.channel;
  const type: unknown = snapshot.shape.type;
  const problems: string[] = [];

  if (!(channel instanceof z.ZodLiteral) || channel.value !== name) {
    problems.push('its snapshot is not of its own channel');
  }

  if (!(type instanceof z.ZodLiteral) || type.value !== 'snapshot') {
    problems.push('its snapshot is not typed snapshot');
  }

  if (!('cursor' in snapshot.shape) || !('at' in snapshot.shape)) {
    problems.push('its snapshot has no cursor and time');
  }

  return problems;
}
