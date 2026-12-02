import { realpath } from 'node:fs/promises';
import { createClient } from '@sheavly/client/client/client.helper';
import type { ProfileId } from '@sheavly/protocol/profile/profile.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { BackendError } from '../errors/backend.errors.js';
import { oneLine } from '../render/render.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { Backend } from './client.types.js';
import { latestConversationOf, resumingLine } from './latest-conversation.utils.js';

/**
 * The conversation `--resume` opens: `resume` when it names one, or, for `'latest'`, the most
 * recently active conversation of the folder `workspace` really is (its real path, as the store
 * keeps it) on `profile`, else on the profile that folder runs on (its binding, or the default).
 * The store lists live conversations too, with an `updatedAt` it keeps current, so a conversation
 * that was left running is found like a closed one. Says which it picked through `write`, before
 * anything attaches. Throws `BackendError` with one line when the folder has none.
 */
export async function resolveResume(params: {
  backend: Backend;
  resume: ConversationId | 'latest' | undefined;
  workspace: string | undefined;
  profile: ProfileId | undefined;
  write: (text: string) => void;
}): Promise<ConversationId | undefined> {
  const { backend, resume, write } = params;

  if (resume !== 'latest') return resume;

  const named = params.workspace ?? process.cwd();
  const folder = await realpath(named);
  const profile = params.profile ?? (await profileOfFolder({ backend, workspace: named }));
  const latest = profile ? await latestOf({ backend, folder, profile }) : undefined;

  if (!latest) {
    throw new BackendError({
      // One line, whole: a folder name may hold a line break, and a path is never cut.
      message: `no conversation to resume in ${plainTerminalText(oneLine({ text: folder, max: Number.POSITIVE_INFINITY }))}`,
    });
  }

  write(resumingLine(latest));

  return latest.id;
}

/** The profile a folder runs on as setup judges it: its binding, else the default; none if unset. */
async function profileOfFolder(params: { backend: Backend; workspace: string }) {
  const bound = await createClient(params.backend).call('queryWorkspaceProfile', {
    body: { workspace: params.workspace },
  });

  return bound.profile;
}

async function latestOf(params: { backend: Backend; folder: string; profile: ProfileId }) {
  const { backend, folder, profile } = params;
  const { conversations } = await createClient(backend).call('queryStoredConversations', {
    body: { workspace: folder, profile },
  });

  return latestConversationOf({ conversations, workspace: folder, profile });
}
