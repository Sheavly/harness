import type { ProfileId } from '@sheavly/protocol/profile/profile.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { modelLine } from '../render/render.utils.js';
import { RESUMING_TITLE_MAX } from './client.constants.js';

/**
 * The most recently active of `conversations` whose workspace is exactly `workspace` (a real
 * path, as the store keeps it: a parent or a sub folder is another one) and that ran on `profile`.
 * Recent is the stored `updatedAt`; two with the same one are told apart by id, so the choice is
 * the same however the server orders its list. Undefined when none qualifies.
 */
export function latestConversationOf(params: {
  conversations: readonly StoredConversation[];
  workspace: string;
  profile: ProfileId;
}): StoredConversation | undefined {
  const { conversations, workspace, profile } = params;
  let latest: StoredConversation | undefined;

  for (const each of conversations) {
    if (each.workspace !== workspace || each.profile !== profile) continue;

    if (!latest || isLater({ candidate: each, than: latest })) latest = each;
  }

  return latest;
}

function isLater(params: { candidate: StoredConversation; than: StoredConversation }): boolean {
  const { candidate, than } = params;

  if (candidate.updatedAt !== than.updatedAt) return candidate.updatedAt > than.updatedAt;

  return candidate.id < than.id;
}

/**
 * The line that says which conversation `--resume` picked: its id and its title as one short
 * plain line (a title is free text from a prompt, so no escape sequence or line break reaches the
 * terminal). A conversation with no title is named by its id alone.
 */
export function resumingLine(params: { id: ConversationId; title: string }): string {
  const { id, title } = params;
  const shown = modelLine({ text: title, max: RESUMING_TITLE_MAX });

  return shown === '' ? `→ resuming conversation ${id}\n` : `→ resuming ${shown} (${id})\n`;
}
