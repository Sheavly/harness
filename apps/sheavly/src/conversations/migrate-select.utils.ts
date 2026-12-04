import type { ListedConversation } from './conversations.types.js';
import { resolveConversation } from './resolve-id.utils.js';

/**
 * The conversations a `migrate` is to do, oldest first whatever order they were named in: all of
 * `stored` when no `inputs` are given, else the ones the ids name (each a whole id or a prefix, as
 * `resolveConversation` reads it; a conversation named twice is done once). A word that names none
 * or several throws before anything has been done.
 */
export function selectForMigration(params: {
  stored: readonly ListedConversation[];
  inputs: readonly string[];
}): ListedConversation[] {
  const { stored, inputs } = params;
  const oldestFirst = stored.toReversed();

  if (inputs.length === 0) return oldestFirst;

  const named = new Set(
    inputs.map((input) => resolveConversation({ input, conversations: stored }).id),
  );

  return oldestFirst.filter(({ id }) => named.has(id));
}
