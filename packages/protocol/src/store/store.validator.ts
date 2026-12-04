import { z } from 'zod';
import { modelEffortSchema, modelIdSchema } from '../model/model.validator.js';
import { profileIdSchema } from '../profile/profile.validator.js';
import { conversationIdSchema } from '../server/server.validator.js';
import { timestampSchema } from '../time/time.validator.js';

/**
 * Where a stored conversation stands. `open`: it was live when the index was last written.
 * `closed`: it ended on purpose. `interrupted`: it was `open` when its process died, and was
 * brought back from what had been written.
 */
const storedStatusSchema = z.enum(['open', 'closed', 'interrupted']);

/**
 * Where a conversation's title came from: `default` (none yet), `prompt` (made from a prompt) or
 * `user` (a client chose it, and nothing replaces it).
 */
const titleSourceSchema = z.enum(['default', 'prompt', 'user']);

/**
 * A stored conversation, as the store lists it: enough for a UI to show past chats and pick one
 * to reopen. Its entries are read separately, so listing stays cheap however long they are.
 */
export const storedConversationSchema = z.object({
  id: conversationIdSchema,
  title: z.string(),
  /** Where the title came from; absent in an entry stored before it was kept. */
  titleSource: titleSourceSchema.exactOptional(),
  /** The model it ran on last, by its id; a name is a label and could be shared or renamed. */
  modelId: modelIdSchema,
  /** Restoring uses this, never the profile's newer selection. */
  effort: modelEffortSchema,
  /** The folder it works in, as a real path, fixed when it started. */
  workspace: z.string(),
  /** The profile whose models and keys it runs on, fixed when it started. */
  profile: profileIdSchema,
  status: storedStatusSchema,
  /** When it started. */
  startedAt: timestampSchema,
  /** When its last entry was written. */
  updatedAt: timestampSchema,
});

/**
 * `QUERY /stored-conversations`: which kept conversations to list. Nothing: every one, of every
 * workspace and profile. `search`: those whose title has it, ignoring case, as a history's search
 * box narrows while the user types. `workspace` (a path) and `profile` keep only that folder's
 * or that profile's.
 */
export const storedConversationsQuerySchema = z.object({
  search: z.string().min(1).exactOptional(),
  workspace: z.string().min(1).exactOptional(),
  profile: profileIdSchema.exactOptional(),
});

/**
 * `POST /stored-conversations/{id}/migrate`: what the migration of a conversation stored before
 * the channel layout came to. `migrated`: its channels were created; `has_channels`: it already
 * had them; `nothing_to_migrate`: it has no stream entry to build them from; `failed`: it could
 * not be built, and `reason` is the host's closed code for why (never a message, a path or any
 * text the conversation holds). A failed migration leaves the conversation with no channels, so
 * the next one tries again.
 */
export const migrateStoredResponseSchema = z.object({
  outcome: z.enum(['migrated', 'has_channels', 'nothing_to_migrate', 'failed']),
  reason: z.string().min(1).exactOptional(),
});

/**
 * `GET /stored-conversations/{id}/migrate`: whether a migration of the conversation runs now.
 * While it plans (a first pass over its stream) there is no `total`; while it writes, `total` is
 * the number of channels it creates and `done` the number already written, whole.
 */
export const migrationStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('idle') }),
  z.object({
    state: z.literal('running'),
    phase: z.enum(['planning', 'writing']),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().exactOptional(),
  }),
]);

/** `QUERY /stored-conversations`: the kept conversations, oldest first, live or not. */
export const storedConversationsResponseSchema = z.object({
  conversations: z.array(storedConversationSchema),
});
