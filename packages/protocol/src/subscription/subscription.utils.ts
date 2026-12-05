import { z } from 'zod';
import type { ConversationChannelName, CursorKind } from '../channel/channel.types.js';
import { conversationChannelTable } from '../channel/conversation-channels.validator.js';
import { MAX_TAIL, MAX_TAIL_BYTES, TAIL_PREFIX } from './subscription.constants.js';

/**
 * The schema of an entry of the conversation's own channel `name`, from `conversationChannelTable`:
 * a name added to `CONVERSATION_CHANNEL_NAMES` fails the type check there until its parts are
 * written, so a channel is never served without a schema for what it holds.
 */
export function conversationEntrySchema(name: ConversationChannelName) {
  return conversationChannelTable()[name].entry;
}

/**
 * The `type` literals a schema of frames or entries names, through its unions and objects: a member
 * whose `type` is not a literal (an extension's own entry type) names none.
 */
export function literalTypesOf(schema: z.core.$ZodType): string[] {
  if (schema instanceof z.ZodUnion) return schema.options.flatMap(literalTypesOf);

  if (schema instanceof z.ZodObject) {
    const type: unknown = schema.shape.type;

    return type instanceof z.ZodLiteral && typeof type.value === 'string' ? [type.value] : [];
  }

  return [];
}

/** The `n` of a `tail:<n>` position, or undefined for a position that is not a tail. */
export function tailCount(from: string): number | undefined {
  return from.startsWith(TAIL_PREFIX) ? Number(from.slice(TAIL_PREFIX.length)) : undefined;
}

/** The most a `tail` may ask for on a channel whose cursor counts `kind`. */
export function tailLimit(kind: CursorKind): number {
  return kind === 'sequence' ? MAX_TAIL : MAX_TAIL_BYTES;
}
